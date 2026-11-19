import { useEffect, useMemo, useState } from "react";
import type { Character, Item, Weapon, Armor, Consumable, Spell } from "shared";
import { isWeapon, isArmor, isConsumable, isAmmunition, isContainer, itemWeight, consumableHealDice, rankLabel, isOrb, ladderKind, tradableItems, scrollSpellName, hasClassLevel, learnBlocker, learnCostGp, learnHours, potionSummary, poisonCoating, coatable, formatClockTime, isSpecialAmmo, ammoSplashFt } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { Select } from "../components/Select/Select.tsx";
import { dispatch } from "../events.ts";
import ItemIcon from "../ItemIcon.tsx";
import { DocumentReader } from "../documents/DocumentReader.tsx";
import { API } from "./helpers.tsx";
import { castSpell, scrollBlocked } from "./spellCasting.ts";
import type { CastContext } from "./spellCasting.ts";
import { MagicItemDetail } from "../crafting/MagicItemDetail.tsx";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";

const WEAPON_NAMES =
  /sword|dagger|axe|mace|staff|bow|spear|lance|rapier|club|flail|hammer|trident|whip|blade|wand/i;
const ARMOUR_NAMES = /armou?r|shield|helmet|gauntlet|boot|plate|chain|mail/i;
const CONSUMABLE_NAMES = /potion|scroll|ration|herb|tincture|elixir|berry/i;

const SECTIONS = [
  {
    label: "Files",
    test: (i: Item | Weapon | Armor | Consumable) => !!i.document,
  },
  {
    label: "Weapons",
    test: (i: Item | Weapon | Armor | Consumable) =>
      isWeapon(i) || !!i.wandCore || WEAPON_NAMES.test(i.name),
  },
  {
    label: "Armour",
    test: (i: Item | Weapon | Armor | Consumable) => ARMOUR_NAMES.test(i.name),
  },
  {
    label: "Consumables",
    test: (i: Item | Weapon | Armor | Consumable) =>
      isConsumable(i) || CONSUMABLE_NAMES.test(i.name),
  },
  {
    label: "Ammunition",
    test: (i: Item | Weapon | Armor | Consumable) => isAmmunition(i),
  },
  { label: "Other", test: () => true },
] as const;

type EquipSlotName =
  | "head"
  | "body"
  | "gloves"
  | "boots"
  | "mainHand"
  | "offHand"
  | "shieldArm";
type DragItem = {
  id: string;
  /** "item" drags only between containers — no equip slot takes it. */
  kind: "weapon" | "armor" | "focus" | "item";
  slot?: "head" | "body" | "gloves" | "boots";
  isShield?: boolean;
  /** Set when dragged out of a container, so the top-level list becomes a drop target. */
  fromContainerId?: string;
};

function slotAccepts(slotName: EquipSlotName, drag: DragItem | null): boolean {
  if (!drag || drag.fromContainerId) return false;
  if (slotName === "mainHand") return drag.kind === "weapon" || drag.kind === "focus";
  if (slotName === "offHand")
    return drag.kind === "weapon" || drag.kind === "focus" || (drag.kind === "armor" && !!drag.isShield);
  if (slotName === "shieldArm") return drag.kind === "armor" && !!drag.isShield;
  return drag.kind === "armor" && drag.slot === slotName;
}

function EquipSlot({
  name,
  title,
  label,
  className,
  item,
  dragItem,
  onDrop,
}: {
  name: EquipSlotName;
  title?: string;
  label?: string;
  className?: string;
  item?: { name: string; iconPath?: string; iconName?: string };
  dragItem: DragItem | null;
  onDrop: (name: EquipSlotName) => void;
}) {
  const compatible = slotAccepts(name, dragItem);
  const slot = (
    <Tooltip as="div" text={title}
      className={`sheet-equip-slot${className ? ` ${className}` : ""}${item ? " sheet-equip-slot--filled" : ""}${compatible ? " sheet-equip-slot--target" : ""}`}
      onDragOver={(e) => {
        if (compatible) e.preventDefault();
      }}
      onDrop={() => {
        if (compatible) onDrop(name);
      }}
    >
      {item && (
        <ItemIcon className="sheet-equip-slot-icon" name={item.iconName ?? item.name} iconPath={item.iconPath} />
      )}
    </Tooltip>
  );
  if (!label) return slot;
  return (
    <div className="sheet-equip-slot-row">
      {slot}
      <span className="sheet-equip-slot-label">{label}</span>
    </div>
  );
}

function asWeapon(item: Item | Weapon | Armor | Consumable): Weapon {
  if (isWeapon(item)) return item;
  return {
    ...item,
    type: "weapon" as const,
    damage: "1d8",
    damageType: "slashing",
    attackBonus: 0,
    range: 5,
    properties: [],
    isFinesse: false,
  };
}

function asConsumable(item: Item | Weapon | Armor | Consumable): Consumable {
  if (isConsumable(item)) return item;
  return {
    ...item,
    type: "consumable" as const,
    effect: "",
    actionCost: "bonusAction",
  };
}

function targetSlotFor(item: Item): EquipSlotName {
  if (isArmor(item)) return item.isShield ? "offHand" : (item.slot ?? "body");
  return "mainHand";
}

function dragItemFor(item: Item, fromContainerId?: string): DragItem {
  const base = fromContainerId ? { id: item.id, fromContainerId } : { id: item.id };
  if (isArmor(item)) return { ...base, kind: "armor", slot: item.slot, isShield: item.isShield };
  if (isWeapon(item)) return { ...base, kind: "weapon" };
  return { ...base, kind: item.spellcastingFocus ? "focus" : "item" };
}

export function InventoryTab({
  character,
  sessionActive,
  onBattleMap,
  onOpenDetail,
  canTrade,
  castCtx,
}: {
  character: Character;
  sessionActive: boolean;
  /** In a dungeon or a fight: a healing item is aimed at yourself or an ally within 5 ft instead of drunk on the spot. */
  onBattleMap: boolean;
  /** Opens a weapon's, cored wand's or laddered focus's own page (WeaponDetail, WandDetail, FocusDetail), which the sheet swaps in for itself. */
  onOpenDetail: (itemId: string) => void;
  /** Someone in your group is here to trade with and no fight is on — unequipped items get a Trade button. */
  canTrade: boolean;
  /** The turn and action economy a Spell Scroll is read with (spellCasting.ts scrollBlocked). */
  castCtx: CastContext;
}) {
  const [search, setSearch] = useState("");
  const [dragItem, setDragItem] = useState<DragItem | null>(null);
  const [selected, setSelected] = useState<
    Item | Weapon | Armor | Consumable | null
  >(null);
  const [reading, setReading] = useState<Item | null>(null);
  // The catalogue, fetched once a scroll is carried: a scroll names its spell and nothing else (shared rules/spellScrolls.ts).
  const [spells, setSpells] = useState<Spell[]>([]);
  const carriesScroll = (character.inventory ?? []).some((i) => i.scrollSpell || /scroll/i.test(i.name) || i.design?.parts.some((p) => p.kind === "castSpell"));
  useEffect(() => {
    if (!carriesScroll || spells.length) return;
    fetch(`${API}/api/spells`).then((r) => r.json()).then((all: Spell[]) => setSpells(all)).catch(() => { });
  }, [carriesScroll, spells.length]);
  const spellNamed = (name: string) => spells.find((sp) => sp.name.toLowerCase() === name.toLowerCase());
  const items = useMemo(() => {
    const all = character.inventory ?? [];
    if (!search.trim()) return all;
    const q = search.toLowerCase();
    // Containers always show (their contents are filtered instead) so there's somewhere to drop.
    return all
      .map((item) => (isContainer(item) ? { ...item, contents: item.contents.filter((c) => c.name.toLowerCase().includes(q)) } : item))
      .filter((item) => isContainer(item) || item.name.toLowerCase().includes(q));
  }, [character.inventory, search]);
  const containers = items.filter(isContainer);

  function handleConsumableClick(item: Consumable) {
    if (!sessionActive) return;
    dispatch("vtt:sheet:closed", {});
    if (onBattleMap && consumableHealDice(item)) {
      dispatch("vtt:targeting:start", { kind: "item", item, casterId: character.id, actionType: item.actionCost, includeSelf: true });
      return;
    }
    dispatch("vtt:consumable:used", { item, characterId: character.id });
    // Server resolves the rest — action cost, heal/lockpick/trap effect (resolvePlayerItemUse).
  }

  /** The held weapon that fires this ammunition, if any. */
  function launcherFor(ammo: Item): Weapon | undefined {
    const held = [character.equipment?.mainHand, character.equipment?.offHand].map((id) => character.inventory?.find((i) => i.id === id));
    return held.find((w): w is Weapon => !!w && isWeapon(w) && isAmmunition(ammo) && w.ammoSlug === ammo.usableBySlug);
  }

  /** Fire a special head (shared types/ammoHeads.ts): an attack with the held launcher, this stack picked. */
  function handleFire(ammo: Item, weapon: Weapon) {
    dispatch("vtt:sheet:closed", {});
    dispatch("vtt:targeting:start", { kind: "weapon", weapon, actionType: "action", ammoId: ammo.id, splashFt: ammoSplashFt(isAmmunition(ammo) ? ammo.head : undefined) });
  }

  /** Read a Spell Scroll: in a fight (or a spell that works out of one) it's cast like the Spells tab's, paid by the scroll;
   * anything else out of a fight is said in chat, and the DM's `use` casts it off the scroll (api socketHandlers/inventory.ts). */
  function handleReadScroll(item: Item, spell: Spell) {
    if (!castCtx.combatActive && !spell.combat?.explorationCastable) {
      dispatch("vtt:sheet:closed", {});
      dispatch("vtt:chat:message-sent", { text: `I read the ${item.name}.`, senderName: character.name, timestamp: Date.now() });
      return;
    }
    castSpell(castCtx, spell, { scrollId: item.id });
  }

  function handleEquipDrop(slot: EquipSlotName) {
    if (!dragItem) return;
    dispatch("vtt:equipment:update", {
      characterId: character.id,
      slot,
      itemId: dragItem.id,
    });
    setDragItem(null);
  }

  function handleContainerDrop(toContainerId: string | null) {
    if (!dragItem || dragItem.id === toContainerId) return;
    dispatch("vtt:inventory:move", { characterId: character.id, itemId: dragItem.id, toContainerId });
    setDragItem(null);
  }

  function handleToggleEquip(item: Item) {
    if (!sessionActive) return;
    const entries = Object.entries(character.equipment ?? {}) as [
      EquipSlotName,
      string | undefined,
    ][];
    const currentSlot = entries.find(([, id]) => id === item.id)?.[0];
    if (currentSlot) {
      dispatch("vtt:equipment:update", {
        characterId: character.id,
        slot: currentSlot,
        itemId: null,
      });
    } else {
      dispatch("vtt:equipment:update", {
        characterId: character.id,
        slot: targetSlotFor(item),
        itemId: item.id,
      });
    }
  }

  const equippedIds = new Set(
    Object.values(character.equipment ?? {}).filter((id): id is string => !!id),
  );
  function equippedItem(slot: EquipSlotName): Item | Weapon | Armor | Consumable | undefined {
    const itemId = character.equipment?.[slot];
    if (!itemId) return undefined;
    return character.inventory?.find((i) => i.id === itemId);
  }

  // Assign each item to its first matching section
  const grouped = new Map<string, Array<Item | Weapon | Armor | Consumable>>();
  for (const item of items) {
    if (isContainer(item)) continue;
    const section = SECTIONS.find((s) => s.test(item))!;
    const bucket = grouped.get(section.label) ?? [];
    bucket.push(item);
    grouped.set(section.label, bucket);
  }

  function renderCard(item: Item | Weapon | Armor | Consumable, containerId?: string) {
    const section = SECTIONS.find((s) => s.test(item))!;
    const isWeaponCard = section.label === "Weapons";
    const isArmourCard = section.label === "Armour";
    const isConsumableCard = section.label === "Consumables";
    const equipped = equippedIds.has(item.id);
    return (
      <div
        key={item.id}
        className={`sheet-inv-card${isWeaponCard ? " sheet-inv-card--weapon" : ""}${isArmourCard ? " sheet-inv-card--armor" : ""}${isConsumableCard ? " sheet-inv-card--consumable" : ""}${selected?.id === item.id ? " sheet-inv-card--spell-active" : ""}`}
        onClick={() => setSelected((s) => (s?.id === item.id ? null : item))}
        draggable={sessionActive}
        onDragStart={sessionActive ? () => setDragItem(dragItemFor(item, containerId)) : undefined}
        onDragEnd={sessionActive ? () => setDragItem(null) : undefined}
      >
        {equipped && (
          <Tooltip as="span" text="Equipped" className="sheet-inv-badge">
            <svg viewBox="0 0 16 16">
              <path d="M8 1 L14 3 V8 C14 12 11 14.5 8 15 C5 14.5 2 12 2 8 V3 Z" />
            </svg>
          </Tooltip>
        )}
        <div className="sheet-inv-card-header">
          <ItemIcon
            className="sheet-inv-icon"
            name={item.iconName ?? item.name}
            iconPath={item.iconPath}
          />
          <span className="sheet-inv-name">{item.name}</span>
          {rankLabel(item) && <span className="sheet-inv-rank">{rankLabel(item)}</span>}
          <div className="sheet-inv-card-header-right">
            {item.quantity > 1 && (
              <span className="sheet-inv-qty">×{item.quantity}</span>
            )}
          </div>
        </div>
        {item.description && (
          <p className="sheet-inv-desc">{item.description}</p>
        )}
        {item.coating && <p className="sheet-inv-desc">Coated with {item.coating.name} until {formatClockTime(item.coating.expiresAtSecs)}</p>}
      </div>
    );
  }

  return (
    <>
      {reading?.document && <DocumentReader document={reading.document} onClose={() => setReading(null)} />}
      {character.gold != null && (
        <div className="sheet-inv-currency-block">
          <div className="sheet-inv-block sheet-inv-plat">
            <span className="sheet-inv-label">Platinum</span>
            <span className="sheet-inv-value">
              {character.platinum || 0} pp
            </span>
          </div>
          <div className="sheet-inv-block sheet-inv-gold">
            <span className="sheet-inv-label">Gold</span>
            <span className="sheet-inv-value">{character.gold || 0} gp</span>
          </div>
          <div className="sheet-inv-block sheet-inv-elec">
            <span className="sheet-inv-label">Electrum</span>
            <span className="sheet-inv-value">
              {character.electrum || 0} ep
            </span>
          </div>
          <div className="sheet-inv-block sheet-inv-silver">
            <span className="sheet-inv-label">Silver</span>
            <span className="sheet-inv-value">{character.silver || 0} sp</span>
          </div>
          <div className="sheet-inv-block sheet-inv-bronze">
            <span className="sheet-inv-label">Bronze</span>
            <span className="sheet-inv-value">{character.bronze || 0} bp</span>
          </div>
        </div>
      )}
      {/* Lasting effects working on them now — potions, and spells like Fly (api runtime/potions.ts) — each with what it does and when it ends. */}
      {(character.activePotions ?? []).length > 0 && (
        <section aria-label="Lasting effects">
          <p className="shop-category-title">Lasting effects</p>
          {(character.activePotions ?? []).map(p => <p key={p.id} className="sheet-inv-desc">{potionSummary([p])}</p>)}
        </section>
      )}
      {(character.inventory ?? []).length > 0 && (
        <input
          className="sheet-spells-search"
          placeholder="Search items…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <div className="sheet-equipment">
        <div className="sheet-equipment-col">
          <p className="sheet-inv-section-title">Equipment</p>
          <div className="sheet-equipment-body">
            <div className="sheet-equipment-list">
              <EquipSlot
                name="head"
                label="Head"
                item={equippedItem("head")}
                dragItem={dragItem}
                onDrop={handleEquipDrop}
              />
              <EquipSlot
                name="body"
                label="Body"
                item={equippedItem("body")}
                dragItem={dragItem}
                onDrop={handleEquipDrop}
              />
              <EquipSlot
                name="gloves"
                label="Gloves"
                item={equippedItem("gloves")}
                dragItem={dragItem}
                onDrop={handleEquipDrop}
              />
              <EquipSlot
                name="boots"
                label="Boots"
                item={equippedItem("boots")}
                dragItem={dragItem}
                onDrop={handleEquipDrop}
              />
            </div>
            <div className="sheet-equipment-list">
              <EquipSlot
                name="mainHand"
                label="Main Hand"
                item={equippedItem("mainHand")}
                dragItem={dragItem}
                onDrop={handleEquipDrop}
              />
              <EquipSlot
                name="offHand"
                label="Off Hand"
                item={equippedItem("offHand")}
                dragItem={dragItem}
                onDrop={handleEquipDrop}
              />
              {/* A Strapped (Free Handed) shield — the server straps any such shield here, whichever slot it's dropped on. */}
              {equippedItem("shieldArm") && (
                <EquipSlot
                  name="shieldArm"
                  label="Shield Arm"
                  item={equippedItem("shieldArm")}
                  dragItem={dragItem}
                  onDrop={handleEquipDrop}
                />
              )}
            </div>
          </div>
        </div>
        <div className="sheet-equipment-col">
          <p className="sheet-inv-section-title">Accessories</p>
          <div className="sheet-accessories-grid">
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className="sheet-accessory-slot" />
            ))}
          </div>
        </div>
      </div>
      {selected &&
        (() => {
          const section = SECTIONS.find((s) => s.test(selected))!;
          const weapon =
            section.label === "Weapons" && !selected.wandCore &&
            (!selected.spellcastingFocus || isWeapon(selected)) ? asWeapon(selected) : null;
          const armor =
            section.label === "Armour" && isArmor(selected) ? selected : null;
          const consumable =
            section.label === "Consumables" ? asConsumable(selected) : null;
          const equipped = equippedIds.has(selected.id);
          // Stowed in a container: nothing but a drag back out works on it (see Container).
          const stowed = !(character.inventory ?? []).some((i) => i.id === selected.id);
          const equippable = !stowed && (weapon || armor || selected.spellcastingFocus);
          const scrollOf = scrollSpellName(selected, spellNamed);
          const scroll = scrollOf ? spellNamed(scrollOf) : undefined;
          // Out of a fight a spell with no effect out here goes to the DM (handleReadScroll), so only a fight can block it.
          const readBlocked = !sessionActive || !scroll || ((castCtx.combatActive || !!scroll.combat?.explorationCastable) && scrollBlocked(castCtx, scroll));
          // A Wizard can copy it into their spellbook instead (shared rules/spellScrolls.ts); the server checks the same again.
          const learnable = !!scroll && hasClassLevel(character, "Wizard");
          const learnReason = learnable && !stowed ? learnBlocker(character, scroll, castCtx.combatActive) : null;
          return (
            <div className="sheet-spell-detail">
              <div className="sheet-spell-detail-header">
                <div className="sheet-spell-detail-heading">
                  <ItemIcon
                    className="sheet-inv-icon sheet-spell-detail-icon"
                    name={selected.iconName ?? selected.name}
                    iconPath={selected.iconPath}
                  />
                  <div>
                    <span className="sheet-spell-detail-name">
                      {selected.name}
                    </span>
                    {rankLabel(selected) && (
                      <span className="sheet-spell-detail-sub sheet-inv-rank-line">Rank {rankLabel(selected)}</span>
                    )}
                    {weapon && (
                      <span className="sheet-spell-detail-sub">
                        {weapon.damage} {weapon.damageType}
                        {weapon.properties.length
                          ? ` · ${weapon.properties.join(", ")}`
                          : ""}
                      </span>
                    )}
                    {armor && (
                      <span className="sheet-spell-detail-sub">
                        {armor.isShield ? "Shield" : `${armor.armorType} armor`}{" "}
                        · AC +{armor.acBonus}
                      </span>
                    )}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  className="sheet-spell-detail-close"
                  onClick={() => setSelected(null)}
                >
                  ×
                </Button>
              </div>
              {selected.description && (
                <p className="sheet-spell-detail-text">
                  {selected.description}
                </p>
              )}
              <MagicItemDetail item={selected} character={character} castCtx={castCtx} sessionActive={sessionActive} spellNamed={spellNamed} />
              <div className="sheet-inv-detail-actions">
                {equippable && (
                  <Button
                    variant="ghost"
                    className={`sheet-spell-cast-btn${!sessionActive ? " sheet-spell-cast-btn--disabled" : ""}`}
                    disabled={!sessionActive}
                    onClick={() => handleToggleEquip(weapon ?? armor ?? selected)}
                  >
                    {equipped ? "Unequip" : "Equip"}
                  </Button>
                )}
                {(isWeapon(selected) || isArmor(selected) || selected.wandCore || isOrb(selected) || ladderKind(selected)) && (
                  <Button
                    variant="ghost"
                    className="sheet-spell-cast-btn sheet-inv-details-btn"
                    onClick={() => onOpenDetail(selected.id)}
                  >
                    Details
                  </Button>
                )}
                {selected.document && (
                  <Button
                    variant="ghost"
                    className="sheet-spell-cast-btn"
                    onClick={() => setReading(selected)}
                  >
                    Read
                  </Button>
                )}
                {scrollOf && !stowed && (
                  <Button
                    variant="ghost"
                    className={`sheet-spell-cast-btn${readBlocked ? " sheet-spell-cast-btn--disabled" : ""}`}
                    disabled={readBlocked}
                    onClick={() => scroll && handleReadScroll(selected, scroll)}
                  >
                    Read
                  </Button>
                )}
                {learnable && !stowed && (
                  <Button
                    variant="ghost"
                    className={`sheet-spell-cast-btn${learnReason ? " sheet-spell-cast-btn--disabled" : ""}`}
                    disabled={!!learnReason}
                    onClick={() => {
                      if (!window.confirm(`Copy ${scroll.name} into your spellbook? It costs ${learnCostGp(scroll)} gp now and uses up the scroll; then ${learnHours(scroll)} hours of study, a little each rest.`)) return;
                      dispatch("vtt:scroll:learn", { characterId: character.id, itemId: selected.id });
                    }}
                  >
                    Learn
                  </Button>
                )}
                {consumable && !stowed && !scrollOf && (
                  <Button
                    variant="ghost"
                    className={`sheet-spell-cast-btn${!sessionActive ? " sheet-spell-cast-btn--disabled" : ""}`}
                    disabled={!sessionActive}
                    onClick={() => handleConsumableClick(consumable)}
                  >
                    Use
                  </Button>
                )}
                {isSpecialAmmo(selected) && !stowed && (() => {
                  const launcher = launcherFor(selected);
                  const why = !castCtx.combatActive ? "Only in a fight" : !launcher ? "Equip a weapon that fires it" : !castCtx.isMyTurn ? "Not your turn" : null;
                  return (
                    <Tooltip as={Button} text={why ?? `Fire with your ${launcher?.name}`}
                      variant="ghost"
                      className={`sheet-spell-cast-btn${why ? " sheet-spell-cast-btn--disabled" : ""}`}
                      disabled={!!why}
                      onClick={() => launcher && handleFire(selected, launcher)}
                    >
                      Fire
                    </Tooltip>
                  );
                })()}
                {/* A poison can go on a weapon or up to three pieces of ammunition instead (shared rules/poisonCoating.ts). */}
                {consumable && !stowed && sessionActive && poisonCoating(consumable.design, 0) && (
                  <Select label="Coat" value="" onChange={e => e.target.value && dispatch("vtt:potion:coat", { characterId: character.id, poisonId: consumable.id, targetId: e.target.value })}>
                    <option value="">A weapon or ammunition…</option>
                    {(character.inventory ?? []).filter(coatable).map(i => <option key={i.id} value={i.id}>{i.name}{isAmmunition(i) ? ` (×${i.quantity})` : ""}</option>)}
                  </Select>
                )}
                {canTrade && sessionActive && tradableItems(character).some((i) => i.id === selected.id) && (
                  <Button
                    variant="ghost"
                    className="sheet-spell-cast-btn"
                    onClick={() => { dispatch("vtt:sheet:closed", {}); dispatch("vtt:trade:pick", { itemId: selected.id }); }}
                  >
                    Trade
                  </Button>
                )}
              </div>
              {learnReason && <p className="sheet-spell-detail-sub">Learn: {learnReason}</p>}
            </div>
          );
        })()}

      {items.length === 0 ? (
        <div className="sheet-empty">
          {(character.inventory ?? []).length === 0 ? (
            <>
              <p className="sheet-empty-title">No items yet</p>
              <p className="sheet-empty-hint">
                Items will appear here as you acquire them
              </p>
            </>
          ) : (
            <p className="sheet-empty-hint">No items match "{search}"</p>
          )}
        </div>
      ) : (
        <>
          {containers.map((container) => {
            const used = container.contents.reduce((sum, c) => sum + itemWeight(c), 0);
            const target = !!dragItem && dragItem.id !== container.id && dragItem.fromContainerId !== container.id;
            return (
              <details
                key={container.id}
                open
                className={`sheet-inv-container${target ? " sheet-inv-container--target" : ""}`}
                onDragOver={(e) => {
                  if (target) e.preventDefault();
                }}
                onDrop={() => {
                  if (target) handleContainerDrop(container.id);
                }}
              >
                <summary className="sheet-inv-section-title">
                  <span
                    onClick={(e) => {
                      e.preventDefault();
                      setSelected((s) => (s?.id === container.id ? null : container));
                    }}
                  >
                    {container.name}
                  </span>
                  <span className="sheet-inv-qty">
                    {used} / {container.maxWeight} lb
                  </span>
                </summary>
                {container.contents.length === 0 ? (
                  <p className="sheet-empty-hint">Empty — drag items here</p>
                ) : (
                  <div className="sheet-inventory">
                    {container.contents.map((item) => renderCard(item, container.id))}
                  </div>
                )}
              </details>
            );
          })}
          <div
            className={dragItem?.fromContainerId ? "sheet-inv-root--target" : undefined}
            onDragOver={(e) => {
              if (dragItem?.fromContainerId) e.preventDefault();
            }}
            onDrop={() => {
              if (dragItem?.fromContainerId) handleContainerDrop(null);
            }}
          >
            {SECTIONS.map((section) => {
              const bucket = grouped.get(section.label);
              if (!bucket?.length) return null;
              return (
                <div key={section.label} className="sheet-inv-section">
                  <p className="sheet-inv-section-title">{section.label}</p>
                  <div className="sheet-inventory">
                    {bucket.map((item) => renderCard(item))}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
