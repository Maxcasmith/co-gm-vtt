import { useState, type DragEvent, type HTMLAttributes, type ReactNode } from 'react';
import type { Armor, Item, InventoryItem, Weapon } from 'shared';
import type { WeaponMastery } from 'shared';
import { WEAPON_MASTERIES, WEAPON_PROPERTIES, hasOriginFeat, isArmor, isProficientWithItem, isWeapon, weaponPropertyLabels } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import ItemIcon from '../ItemIcon.tsx';
import { useCharacter } from './CharacterContext.tsx';
import { CHARACTER_CREATION_SHOP } from './characterCreationShop.ts';

const CATEGORY_LABELS: Record<string, string> = {
  weapon: 'Weapons',
  armor: 'Armor',
  ammunition: 'Ammunition',
  consumable: 'Consumables',
  gear: 'Gear & Foci',
};
const CATEGORY_ORDER = ['weapon', 'armor', 'ammunition', 'consumable', 'gear'];
const categoryOf = (item: Item) =>
  item.spellcastingFocus ? 'gear' : item.type && item.type in CATEGORY_LABELS ? item.type : 'consumable';

// Same rule the attack roll uses (socketHandlers/combat.ts): ranged is Dex, finesse takes the higher, the rest Str.
const attackAbility = (w: Weapon) =>
  w.range > 10 ? { label: 'DEX', hint: 'Ranged: attacks and damage use Dexterity' }
  : w.isFinesse ? { label: 'STR or DEX', hint: 'Finesse: attacks and damage use Strength or Dexterity, whichever is higher' }
  : { label: 'STR', hint: 'Melee: attacks and damage use Strength' };

const armorClass = (a: Armor) =>
  a.isShield ? { label: `+${a.acBonus} AC`, hint: `Held in your off hand, adds ${a.acBonus} to your Armor Class` }
  : a.armorType === 'light' ? { label: `AC ${a.acBonus} + DEX`, hint: `Your Armor Class is ${a.acBonus} plus your full Dexterity modifier` }
  : a.armorType === 'medium' ? { label: `AC ${a.acBonus} + DEX (max 2)`, hint: `Your Armor Class is ${a.acBonus} plus your Dexterity modifier, counting at most +2` }
  : { label: `AC ${a.acBonus}`, hint: `Your Armor Class is a flat ${a.acBonus}; Dexterity doesn't add to it` };

// Weapon properties shown as a letter badge beside the name instead of a tag.
const BADGE_PROPERTIES = ['finesse', 'light', 'versatile', 'reach'];

// 2024 PHB Armor Training: untrained armor gives Disadvantage on Str/Dex D20 Tests and blocks spellcasting; an untrained Shield gives no AC.
const untrainedArmor = (a: Armor) => a.isShield
  ? "Without Shield training you don't gain its AC bonus."
  : "Without this training you have Disadvantage on any D20 Test using Strength or Dexterity, and can't cast spells.";

/** What being proficient with this item does for you — the (P) badge's tooltip. */
const proficiencyHint = (item: Item) => isWeapon(item)
  ? `Proficient: you add your Proficiency Bonus to attack rolls with it. Anyone can wield a weapon, but without proficiency the bonus is left off.`
  : `Proficient: you're trained to ${isArmor(item) && item.isShield ? 'use' : 'wear'} it. ${isArmor(item) ? untrainedArmor(item) : ''}`;

function ItemStats({ item }: { item: Item }) {
  if (isWeapon(item)) {
    const ability = attackAbility(item);
    const martial = item.properties.includes('martial');
    return (
      <div className="shop-item-stats">
        <span className="shop-stat shop-stat--damage" title={`On a hit: ${item.damage === '1d1' ? '1' : item.damage} ${item.damageType} damage, plus your ${ability.label} modifier`}>{item.damage === '1d1' ? '1' : item.damage} {item.damageType}</span>
        <span className="shop-stat shop-stat--ability" title={ability.hint}>{ability.label}</span>
        <span className="shop-stat" title={`You add your Proficiency Bonus to attacks only if you're proficient with ${martial ? 'Martial' : 'Simple'} weapons`}>{martial ? 'Martial' : 'Simple'}</span>
        {weaponPropertyLabels(item).filter(p => !BADGE_PROPERTIES.includes(p.property)).map(p => <span key={p.property} className="shop-stat shop-stat--tag" title={WEAPON_PROPERTIES[p.property]}>{p.label}</span>)}
        {item.mastery && <span className="shop-stat shop-stat--tag" title={`${WEAPON_MASTERIES[item.mastery as WeaponMastery] ?? ''} Only if you picked this weapon for Weapon Mastery.`}>Mastery: {item.mastery}</span>}
      </div>
    );
  }
  if (isArmor(item)) {
    const ac = armorClass(item);
    return (
      <div className="shop-item-stats">
        <span className="shop-stat shop-stat--damage" title={ac.hint}>{ac.label}</span>
        <span className="shop-stat" title={`Needs ${item.isShield ? 'Shield' : `${item.armorType} armor`} training. ${untrainedArmor(item)}`}>{item.isShield ? 'Shield' : `${item.armorType.charAt(0).toUpperCase()}${item.armorType.slice(1)} armor`}</span>
      </div>
    );
  }
  return <p className="shop-item-desc">{item.description}</p>;
}

/** One item card — shop stock and inventory share it; `children` is the right-hand price/actions column. */
function ShopItemCard({ item, proficient, children, className, ...rest }: { item: Item; proficient: boolean; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const showProf = proficient && (isWeapon(item) || isArmor(item));
  return (
    <div {...rest} className={`shop-item ${className ?? ''}`} title={item.description}>
      <ItemIcon className="shop-item-icon" name={item.name} iconPath={item.iconPath} />
      <div className="shop-item-info">
        <p className="shop-item-name">
          {item.name}
          {showProf && <span className="shop-item-badge" title={proficiencyHint(item)}>P</span>}
          {isWeapon(item) && weaponPropertyLabels(item).filter(p => BADGE_PROPERTIES.includes(p.property)).map(p => (
            <span key={p.property} className={`shop-item-badge shop-item-badge--${p.property}`} title={`${p.label.charAt(0).toUpperCase()}${p.label.slice(1)}: ${WEAPON_PROPERTIES[p.property]}`}>{p.label.charAt(0).toUpperCase()}</span>
          ))}
        </p>
        <ItemStats item={item} />
      </div>
      <div className="shop-item-right">{children}</div>
    </div>
  );
}

export default function ShopTab() {
  const c = useCharacter();
  const [category, setCategory] = useState('all');
  const [nameFilter, setNameFilter] = useState('');
  const [proficientOnly, setProficientOnly] = useState(true);
  // Dragging a shop card onto the inventory column buys it, same as its Buy button.
  const [dragging, setDragging] = useState<Item | null>(null);
  const [dropOver, setDropOver] = useState(false);
  const query = nameFilter.trim().toLowerCase();
  // The draft names its class `characterClass`; level 1, no pact weapon bound yet.
  const trainee = { class: c.characterClass, classOrder: c.classOrder };
  const groups = CATEGORY_ORDER
    .map(key => ({
      key,
      label: CATEGORY_LABELS[key],
      items: CHARACTER_CREATION_SHOP.items.filter(i =>
        categoryOf(i) === key && i.name.toLowerCase().includes(query) && (!proficientOnly || isProficientWithItem(trainee, i))),
    }))
    .filter(g => g.items.length > 0 && (category === 'all' || category === g.key));
  // Origin feat Crafter: 20% discount on nonmagical items — everything in this shop qualifies
  // (starting gear only, no magic items sold here).
  const hasCrafterDiscount = hasOriginFeat(c, 'Crafter');
  // Creation gold is whole gp, so a sub-gp item (a Club's 1 sp) costs 1 gp here.
  const priceFor = (cost: number) => Math.ceil(hasCrafterDiscount ? cost * 0.8 : cost);

  function buy(itemId: string) {
    const item = CHARACTER_CREATION_SHOP.items.find(i => i.id === itemId);
    const price = item ? priceFor(item.cost ?? 0) : 0;
    if (!item || c.gold < price) return;

    const qty = item.quantity;
    const existing = c.inventory.find(i => i.id === item.id);
    const next: InventoryItem[] = existing
      ? c.inventory.map(i => i.id === item.id ? { ...i, quantity: i.quantity + qty } : i)
      : [...c.inventory, { ...item, quantity: qty }];

    c.set('inventory', next);
    c.set('gold', c.gold - price);
  }

  function sell(itemId: string) {
    const shopItem = CHARACTER_CREATION_SHOP.items.find(i => i.id === itemId);
    const invItem  = c.inventory.find(i => i.id === itemId);
    if (!shopItem || !invItem) return;

    const qty = shopItem.quantity;
    const refund = CHARACTER_CREATION_SHOP.sellPriceFor(shopItem);
    const next: InventoryItem[] = invItem.quantity > qty
      ? c.inventory.map(i => i.id === itemId ? { ...i, quantity: i.quantity - qty } : i)
      : c.inventory.filter(i => i.id !== itemId);

    c.set('inventory', next);
    c.set('gold', c.gold + refund);
  }

  return (
    <div className="shop-layout">
      <div
        className={`shop-col shop-dropzone${dragging ? ' shop-dropzone--active' : ''}${dropOver ? ' shop-dropzone--over' : ''}`}
        onDragOver={e => { if (dragging) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropOver(true); } }}
        onDragLeave={(e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOver(false); }}
        onDrop={e => { e.preventDefault(); if (dragging) buy(dragging.id); setDragging(null); setDropOver(false); }}
      >
        {dragging && (
          <div className="shop-dropzone-hint" aria-hidden>
            <span className="shop-dropzone-hint-title">Drop to buy</span>
            <span className="shop-dropzone-hint-item">{dragging.name} · {priceFor(dragging.cost ?? 0)} gp</span>
          </div>
        )}
        <p className="shop-col-title">Your Inventory</p>
        <p className="shop-gold">{c.gold} gp remaining</p>
        <div className="shop-scroll">
          {c.inventory.length === 0
            ? <p className="shop-inv-empty">Nothing yet — buy something!</p>
            : c.inventory.map(item => (
              <ShopItemCard key={item.id} item={item} proficient={isProficientWithItem(trainee, item)}>
                {item.quantity > 1 && <span className="shop-inv-item-qty">×{item.quantity}</span>}
                <Button variant="ghost" className="shop-sell-btn" onClick={() => sell(item.id)}>Sell</Button>
              </ShopItemCard>
            ))
          }
        </div>
      </div>

      <div className="shop-col">
        <div className="shop-col-header">
          <input
            className="shop-filter-input"
            type="text"
            placeholder="Search…"
            value={nameFilter}
            onChange={e => setNameFilter(e.target.value)}
          />
          <Button
            variant="outline"
            size="sm"
            className="shop-filter-toggle"
            aria-pressed={proficientOnly}
            leftIcon={<span aria-hidden>✓</span>}
            onClick={() => setProficientOnly(v => !v)}
          >Proficient Only</Button>
          <select className="shop-filter-select" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="all">All</option>
            {CATEGORY_ORDER.map(key => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}
          </select>
        </div>
        <div className="shop-scroll">
          {groups.map(group => (
            <div key={group.key} className="shop-category-group">
              <p className="shop-category-title">{group.label}</p>
              {group.items.map(item => (
                <ShopItemCard
                  key={item.id}
                  item={item}
                  proficient={isProficientWithItem(trainee, item)}
                  className="shop-item--draggable"
                  draggable={c.gold >= priceFor(item.cost ?? 0)}
                  onDragStart={e => { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', item.name); setDragging(item); }}
                  onDragEnd={() => { setDragging(null); setDropOver(false); }}
                >
                  <span className="shop-item-cost">
                    {hasCrafterDiscount && priceFor(item.cost ?? 0) !== Math.ceil(item.cost ?? 0) && (
                      <span className="shop-item-cost-original">{item.cost} gp</span>
                    )}
                    {priceFor(item.cost ?? 0)} gp
                  </span>
                  <Button
                    variant="ghost"
                    className="shop-buy-btn"
                    disabled={c.gold < priceFor(item.cost ?? 0)}
                    onClick={() => buy(item.id)}
                  >Buy</Button>
                </ShopItemCard>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
