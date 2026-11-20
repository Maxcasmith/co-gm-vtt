import { useEffect, useMemo, useState } from "react";
import type { Character, Spell } from "shared";
import { focusAttackLines, orbLegend, orbSpellNames, orbForSpell, crystalDcPenalty, ladderFocusFor, ladderKind, ladderSpellNames, FEAT_SPELL_GRANTS, spellSlotTable, spellSlotsLeft, damageTypeChoice, isAlwaysPrepared, enemySkillSlots, enemySkillSpell, featureSpellFor, hasEnemySkill, resourceCurrent, resourceMax } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { API, ActionCostDot } from "./helpers.tsx";
import { BACKGROUND_FEAT } from "../character-creation/srd.ts";
import { castBlocked, castSpell, upcastOptionsFor, isPrepared, componentBlockReason, defaultSpellChoices, ritualBlock, spellActionCost } from "./spellCasting.ts";
import type { CastContext, SpellChoices } from "./spellCasting.ts";
import { SpellOptions, hasEntryPick } from "./SpellOptions.tsx";
import { FindFamiliarModal } from "./FindFamiliarModal.tsx";
import { SpellCastModal } from "./SpellCastModal.tsx";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";
import { SpellDamage, SpellLevelLine, SpellStats } from "../character-creation/SpellDetailParts.tsx";
import { baseLevel, spellDamageLines, spellDamageTiers } from "../character-creation/spellDamage.ts";

/** The damage block shows bookmarks for this spell: it has dice, and they change with the slot. */
const hasDamageBookmarks = (spell: Spell) => spellDamageTiers(spell).length > 0 && spellDamageLines(spell, baseLevel(spell)).length > 0;

const NO_SESSION_TIP = "Spells can only be cast while a session is running.";

const LEVEL_HEADINGS: Record<number, string> = {
  0: "Cantrips",
  1: "First Level",
  2: "Second Level",
  3: "Third Level",
  4: "Fourth Level",
  5: "Fifth Level",
  6: "Sixth Level",
  7: "Seventh Level",
  8: "Eighth Level",
  9: "Ninth Level",
};

export function SpellsTab({
  character,
  combatActive,
  isMyTurn,
  actionAvailable,
  bonusActionAvailable,
  reactionAvailable,
  sessionActive,
}: {
  character: Character;
  /** No casting outside a running session (same as the inventory's Use / Read). */
  sessionActive: boolean;
  combatActive: boolean;
  isMyTurn: boolean;
  actionAvailable: boolean;
  bonusActionAvailable: boolean;
  reactionAvailable: boolean;
}) {
  const [allSpells, setAllSpells] = useState<Spell[]>([]);
  // The list is what can be cast (prepared, always prepared, cantrips, a held orb/crystal/rod's). A Wizard's spellbook
  // spells that aren't prepared sit apart under "Learned Spells" — Wizards are the only class that learns spells.
  const byName = useMemo(() => new Map(allSpells.map(s => [s.name, s])), [allSpells]);
  const lookup = (n: string) => byName.get(n);
  const unpreparedBook = (character.spellbook ?? []).filter(n => !character.spells?.includes(n));
  const learnedNames = [...new Set([...(character.spells ?? []), ...orbSpellNames(character), ...ladderSpellNames(character), ...unpreparedBook])];
  const learnedKey = learnedNames.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spells = useMemo(() => allSpells.filter(s => learnedNames.includes(s.name)), [allSpells, learnedKey]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Spell | null>(null);
  const [choices, setChoices] = useState<SpellChoices>({});
  /** The spell whose damage type or entry (Guidance's skill) is being picked in the cast modal (handleCast). */
  const [castPick, setCastPick] = useState<{ spell: Spell; ritual: boolean } | null>(null);
  // Find Familiar asks for a name/description (FindFamiliarModal) before it casts.
  const [familiarSpell, setFamiliarSpell] = useState<Spell | null>(null);
  const [familiarRitual, setFamiliarRitual] = useState(false);

  // Magic Initiate can grant spells from a different class entirely. A character can have up to
  // two independent sources: their Background's fixed feat, and (Human only) their own
  // "Versatile" pick — same dual-source shape as character-creation/SpellsTab.tsx.
  const bgFeatName = BACKGROUND_FEAT[character.background];
  const featSourceNames = [...new Set([bgFeatName, character.species === 'Human' ? character.speciesOriginFeat : undefined])]
    .filter((name): name is string => !!name && name in FEAT_SPELL_GRANTS);
  const featSources = featSourceNames.map(name => ({ name, grant: FEAT_SPELL_GRANTS[name]! }));
  function featSpellSource(spell: Spell): string | undefined {
    return featSources.find(fs => spell.classes.includes(fs.grant.forClass) && !spell.classes.includes(character.class))?.name;
  }
  // Recorded at learn time going forward; older saves without spellSources fall back to the
  // structural heuristic (only correct when the feat's class differs from the character's own).
  function sourceOf(spell: Spell): string {
    if (orbForSpell(character, spell.name)) return `Orb · ${orbLegend(orbForSpell(character, spell.name)!)} / 1000 Legend · ${spell.name === "Message" ? "at will" : "once per day; refreshes at dawn"}`;
    const focus = ladderFocusFor(character, spell.name);
    if (focus) return `${ladderKind(focus) === "rod" ? "Rod" : "Crystal"} · ${orbLegend(focus)} / 1000 Legend · ${spell.level === 0 ? "at will" : `once per Long Rest, no slot, no upcasting${focus.focusSpent?.includes(spell.name) ? " · spent" : ""}`}`;
    return character.spellSources?.[spell.name] ?? featSpellSource(spell) ?? character.class;
  }

  const castCtx: CastContext = {
    character,
    combatActive,
    isMyTurn,
    resources: { action: Number(actionAvailable), bonusAction: Number(bonusActionAvailable), reaction: Number(reactionAvailable) },
  };
  const slotTable = spellSlotTable(character);
  const highestSlot = Math.max(slotTable.slots.findLastIndex((n) => n > 0) + 1, slotTable.pact?.level ?? 0);
  const slotsLeft = spellSlotsLeft(character);

  function handleCast(spell: Spell, ritual = false) {
    // A damage-type pick (Chromatic Orb, a Mimic wand) or an entry pick (Guidance's skill) is asked in the cast modal, not inline.
    if ((!ritual && damageTypeChoice(character, spell)) || hasEntryPick(spell)) {
      setCastPick({ spell, ritual });
      return;
    }
    if (spell.name === "Find Familiar") {
      setFamiliarRitual(ritual);
      setFamiliarSpell(spell);
      return;
    }
    castSpell(castCtx, spell, { ...choices, ritual });
  }

  useEffect(() => {
    setChoices(selected ? defaultSpellChoices(character, selected) : {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.name]);

  useEffect(() => {
    // Not class-filtered: feat and lineage spells (Tiefling's Thaumaturgy) can come from any class list,
    // and a Cleric's grid prepares from the whole Cleric list.
    fetch(`${API}/api/spells`)
      .then((r) => r.json())
      .then((all: Spell[]) => setAllSpells(all))
      .catch(() => { });
  }, []);

  const castable = useMemo(() => spells.filter(s => !unpreparedBook.includes(s.name)), [spells, unpreparedBook.join(",")]);
  const learnedOnly = useMemo(() => spells.filter(s => unpreparedBook.includes(s.name) && s.name.toLowerCase().includes(search.trim().toLowerCase())), [spells, unpreparedBook.join(","), search]);
  const filtered = useMemo(() => {
    if (!search.trim()) return castable;
    const q = search.toLowerCase();
    return castable.filter((s) => s.name.toLowerCase().includes(q));
  }, [castable, search]);

  const byLevel = useMemo(() => {
    const map = new Map<number, Spell[]>();
    for (const s of filtered) {
      const bucket = map.get(s.level) ?? [];
      bucket.push(s);
      map.set(s.level, bucket);
    }
    return map;
  }, [filtered]);

  function spellCard(spell: Spell) {
    const source = sourceOf(spell);
    return (
      <div
        key={spell.name}
        className={`sheet-inv-card sheet-inv-card--spell${selected?.name === spell.name ? " sheet-inv-card--spell-active" : ""}`}
        onClick={() =>
          setSelected((s) => (s?.name === spell.name ? null : spell))
        }
      >
        <div className="sheet-inv-card-header">
          <span className="sheet-inv-name">{spell.name}</span>
          <div className="sheet-inv-card-header-right">
            <ActionCostDot
              cost={spellActionCost(spell)}
            />
            {spell.isRitual && (
              <span className="sheet-spell-ritual">R</span>
            )}
            <PrepBadge character={character} spell={spell} lookup={lookup} />
          </div>
        </div>
        <p className="sheet-inv-desc">
          {spell.school} · {spell.castingTime}
        </p>
        <p className="sheet-inv-desc">
          {spell.range} · {spell.duration}
        </p>
        {source && source !== character.class && (
          <p className="sheet-inv-desc sheet-spell-source">{source}</p>
        )}
      </div>
    );
  }

  return (
    <>
      <p className="sheet-feature-group-title">Prepared Spells</p>
      {focusAttackLines(character).map((line) => (
        <p key={line.label} className="sheet-inv-desc">{line.label} equipped: −1 to spell attack rolls (one penalty, however many are held). Spell save DCs unchanged.</p>
      ))}
      {crystalDcPenalty(character) > 0 && (
        <p className="sheet-inv-desc">Crystal equipped: −1 to spell save DCs. Spell attack rolls unchanged.</p>
      )}
      <input
        className="sheet-spells-search"
        placeholder="Search spells…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {selected && (
        <div className="sheet-spell-detail">
          <div className="spells-detail">
            <div className="spells-detail-header">
              <div className="spells-detail-title">
                <span className="spells-detail-name">
                  {selected.name} <PrepBadge character={character} spell={selected} lookup={lookup} />
                </span>
                <SpellLevelLine spell={selected} />
              </div>
              <Button
                variant="ghost"
                className="sheet-spell-detail-close"
                onClick={() => setSelected(null)}
              >
                ×
              </Button>
            </div>
            <div className="spells-detail-col">
              <SpellStats spell={selected} />
              {/* A cantrip reads at the character's level, no bookmarks. A leveled spell's bookmarks are the slots it can spend now, and
                  the one picked is the slot it's cast with (lowest by default). */}
              <SpellDamage key={selected.name} spell={selected}
                {...(selected.level === 0 ? { startLevel: character.level ?? 1, fixed: true }
                  : { maxLevel: highestSlot, levels: upcastOptionsFor(character, selected), level: choices.slotLevel ?? selected.level, onLevel: l => setChoices(c => ({ ...c, slotLevel: l })) })} />
              <SpellOptions
                character={character}
                spell={selected}
                choices={choices}
                onChange={setChoices}
                // Slot buttons only for an upcast the bookmarks can't show (At Higher Levels text with no dice that scale).
                slotLevels={!!selected.atHigherLevels && !hasDamageBookmarks(selected)}
                damageTypes={false}
                entries={false}
              />
            </div>
            <div className="spells-detail-col">
              <p className="spells-detail-text">{selected.text}</p>
              {selected.atHigherLevels && (
                <p className="spells-detail-higher">
                  <em>At Higher Levels.</em> {selected.atHigherLevels}
                </p>
              )}
            </div>
          </div>
          {/* Cast buttons sit under both columns, sized like the inventory's Details / Use row. */}
          {(() => {
            const disabled = !sessionActive || castBlocked(castCtx, selected);
            const componentReason = componentBlockReason(castCtx, selected);
            const ritual = ritualBlock(castCtx, selected);
            const ritualOff = !sessionActive || !!ritual?.blocked;
            return (
              <>
                <div className="sheet-inv-detail-actions">
                  <Tooltip as={Button} text={sessionActive ? undefined : NO_SESSION_TIP}
                    variant="ghost"
                    className={`sheet-spell-cast-btn${disabled ? " sheet-spell-cast-btn--disabled" : ""}`}
                    disabled={disabled}
                    onClick={() => handleCast(selected)}
                  >
                    Cast
                  </Tooltip>
                  {ritual && (
                    <Tooltip as={Button} text={sessionActive ? "Ritual Casting: no spell slot, but it takes 10 minutes longer" : NO_SESSION_TIP}
                      variant="ghost"
                      className={`sheet-spell-cast-btn${ritualOff ? " sheet-spell-cast-btn--disabled" : ""}`}
                      disabled={ritualOff}
                      onClick={() => handleCast(selected, true)}
                    >
                      Cast as Ritual
                    </Tooltip>
                  )}
                  <Button variant="ghost" className="sheet-spell-cast-btn sheet-spell-close-btn" onClick={() => setSelected(null)}>
                    Close
                  </Button>
                </div>
                {ritual?.reason && <p className="sheet-empty-hint">{ritual.reason}</p>}
                {componentReason && <p className="sheet-empty-hint">{componentReason}</p>}
                {!isPrepared(character, selected.name) && !featureSpellFor(selected.name) && <p className="sheet-empty-hint">Not prepared. You can change your prepared spells when you finish a Long Rest.</p>}
              </>
            );
          })()}
          {castPick && (
            <SpellCastModal
              title={castPick.spell.name}
              onCancel={() => setCastPick(null)}
              onConfirm={() => {
                setCastPick(null);
                castSpell(castCtx, castPick.spell, { ...choices, ritual: castPick.ritual });
              }}
            >
              <SpellOptions character={character} spell={castPick.spell} choices={choices} onChange={setChoices}
                slotLevels={false} damageTypes={!castPick.ritual} />
            </SpellCastModal>
          )}
          {familiarSpell && (
            <FindFamiliarModal
              character={character}
              onClose={() => setFamiliarSpell(null)}
              onSummon={(familiar) => {
                setFamiliarSpell(null);
                castSpell(castCtx, familiarSpell, { familiar, ritual: familiarRitual });
              }}
            />
          )}
        </div>
      )}

      {byLevel.size === 0 && (
        <div className="sheet-empty">
          <p className="sheet-empty-title">No results</p>
          <p className="sheet-empty-hint">No spells match "{search}"</p>
        </div>
      )}
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => {
        const group = byLevel.get(level) ?? [];
        // Font of Magic can create a slot past the table's maximum: show what's really there.
        const maxSlots = level > 0 ? Math.max(slotTable.slots[level - 1] ?? 0, slotsLeft.slots[level - 1] ?? 0) : 0;
        const pactHere = slotTable.pact?.level === level ? slotTable.pact : undefined;
        // A slot level with nothing prepared at it still shows its pips — it's what upcasts spend.
        if (!group.length && (search.trim() || (!maxSlots && !pactHere))) return null;
        return (
          <div key={level} className="sheet-inv-section">
            <p className="sheet-inv-section-title">
              {LEVEL_HEADINGS[level]}
              {maxSlots > 0 && <SlotPips max={maxSlots} left={slotsLeft.slots[level - 1] ?? 0} />}
              {pactHere && <SlotPips max={pactHere.count} left={slotsLeft.pact} label="Pact" />}
            </p>
            {group.length > 0 && <div className="sheet-inventory">{group.map(spellCard)}</div>}
          </div>
        );
      })}
      {hasEnemySkill(character) && !search.trim() && (
        <div className="sheet-inv-section">
          <p className="sheet-inv-section-title">
            Hunter&apos;s Echoes
            <SlotPips max={resourceMax(character, "favoredEnemy")} left={resourceCurrent(character, "favoredEnemy")} label="Favored Enemy" color="favoredEnemy" />
          </p>
          <p className="sheet-inv-desc">{(character.enemySkills ?? []).length}/{enemySkillSlots(character)} Echoes held. Moves you learned by Studying a foe in combat, cast through Favored Enemy for an Action and a use.</p>
          {(character.enemySkills ?? []).length > 0 && (
            <div className="sheet-inventory">
              {(character.enemySkills ?? []).map(e => spellCard(enemySkillSpell(e)))}
            </div>
          )}
        </div>
      )}
      {learnedOnly.length > 0 && (
        <div className="sheet-inv-section">
          <p className="sheet-inv-section-title">Learned Spells</p>
          <p className="sheet-inv-desc">In your spellbook but not prepared. You can change your prepared spells when you finish a Long Rest.</p>
          <div className="sheet-inventory">{learnedOnly.map(spellCard)}</div>
        </div>
      )}
    </>
  );
}

/** "Prepared" or "Always Prepared" on a levelled spell the character can cast — the name shows on hover. Cantrips and unprepared spells get none. */
/** `tip`: which edge the tooltip lines up with — "start" opens rightward (badge near a left edge), "end" leftward (near a right edge). */
function PrepBadge({ character, spell, lookup }: { character: Character; spell: Spell; lookup: (n: string) => Spell | undefined }) {
  if (spell.level === 0 || !character.spells?.includes(spell.name)) return null;
  const always = isAlwaysPrepared(character, spell.name, lookup);
  const label = always ? "Always Prepared\nNever uses a prepared slot, and can't be swapped out." : "Prepared";
  return <Tooltip className={`sheet-spell-prep${always ? " sheet-spell-prep--always" : ""}`} text={label} aria-label={label}>{always ? "★" : "✓"}</Tooltip>;
}

/** `color`: a resource's pip colour (data-pip-color, as the combat HUD's PipCounter) in place of the spell-slot blue. */
function SlotPips({ max, left, label, color }: { max: number; left: number; label?: string; color?: string }) {
  return (
    <span className="sheet-spell-slots">
      {label && <span className="sheet-spell-slots-label">{label}</span>}
      {Array.from({ length: max }, (_, i) => (
        <span key={i} data-pip-color={color} className={`sheet-spell-slot${i < left ? " sheet-spell-slot--filled" : ""}`} />
      ))}
    </span>
  );
}
