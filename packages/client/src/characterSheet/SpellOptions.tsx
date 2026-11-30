import { ABILITY_NAMES, damageTypeChoice } from "shared";
import { DamageTypeTiles, PickTile } from "./DamageTypeTiles.tsx";
import type { Character, Spell } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { Input } from "../components/Input/Input.tsx";
import { commandOptionsFor, skillOptionsFor, abilityOptionsFor, modeOptionsFor, ordinalLevel, upcastOptionsFor } from "./spellCasting.ts";
import type { SpellChoices } from "./spellCasting.ts";

// Per-cast pickers (slot level, damage type — DamageTypeTiles, Command's word, skill, ability — PickTile tiles) — shared by the sheet's spell detail
// and the combat hotbar's pre-cast modal. Only the choices the spell's rules give are offered (Command is one of its five words).
export function SpellOptions({
  character,
  spell,
  choices,
  onChange,
  damageTypes: showDamageTypes = true,
  entries: showEntries = true,
  slotLevels: showSlotLevels = true,
}: {
  character: Character;
  spell: Spell;
  choices: SpellChoices;
  onChange: (next: SpellChoices) => void;
  /** The sheet asks for the damage type in a modal on Cast instead (SpellsTab). */
  damageTypes?: boolean;
  /** Entry picks (Guidance's skill, Command's word, a mode, an ability) — the sheet asks these in the Cast modal too. */
  entries?: boolean;
  /** Slot-level buttons — the sheet keeps these inline, so its Cast modal leaves them out. */
  slotLevels?: boolean;
}) {
  const damageChoice = showDamageTypes ? damageTypeChoice(character, spell) : undefined;
  const commands = commandOptionsFor(spell);
  const skills = skillOptionsFor(spell);
  const abilities = abilityOptionsFor(spell);
  const modes = modeOptionsFor(spell);
  const slotLevels = showSlotLevels ? upcastOptionsFor(character, spell) : [];
  return (
    <>
      {slotLevels.length > 1 && (
        <div className="sheet-spell-damage-types">
          {slotLevels.map((level) => (
            <Button
              key={level}
              variant="ghost"
              className={`sheet-damage-type-btn${choices.slotLevel === level ? " sheet-damage-type-btn--active" : ""}`}
              onClick={() => onChange({ ...choices, slotLevel: level })}
            >
              {ordinalLevel(level)}-level slot
            </Button>
          ))}
        </div>
      )}
      {damageChoice && (
        <DamageTypeTiles choice={damageChoice} value={choices.damageType} onChange={(damageType) => onChange({ ...choices, damageType })} />
      )}
      {showEntries && commands && <EntryTiles label="Command" options={commands} value={choices.command} onPick={(command) => onChange({ ...choices, command })} />}
      {showEntries && modes && <EntryTiles label={spell.combat?.cures ? "Condition to end" : spell.combat?.summonScales || spell.combat?.maskTypePick ? "Creature type" : spell.combat?.grantsBreath ? "Damage type" : "Mode"} options={modes} value={choices.mode} onPick={(mode) => onChange({ ...choices, mode })} />}
      {showEntries && abilities && (
        <EntryTiles label="Ability" options={abilities} value={choices.ability} labelOf={(a) => ABILITY_NAMES[a]}
          onPick={(ability) => onChange({ ...choices, ability })} />
      )}
      {showEntries && skills && <EntryTiles label="Skill" options={skills} value={choices.skill} onPick={(skill) => onChange({ ...choices, skill })} />}
      {showEntries && spell.combat?.asks && (
        <Input label={spell.combat.asks} value={choices.question ?? ""} onChange={(e) => onChange({ ...choices, question: e.target.value })} />
      )}
    </>
  );
}

/** The spell asks for an entry at cast time (Guidance's skill, Command's word, a mode, an ability). */
export function hasEntryPick(spell: Spell): boolean {
  return !!(spell.combat?.asks || commandOptionsFor(spell) || skillOptionsFor(spell) || abilityOptionsFor(spell) || modeOptionsFor(spell));
}

/** One entry pick as a grid of tiles, like the damage-type pick: the chosen one outlined. */
function EntryTiles<T extends string>({ label, options, value, labelOf, onPick }: {
  label: string; options: readonly T[]; value: T | undefined; labelOf?: (o: T) => string; onPick: (o: T) => void;
}) {
  return (
    <div className="damage-tiles">
      <span className="spell-entry-label">{label}</span>
      <div className="damage-tiles-grid">
        {options.map((o) => (
          <PickTile key={o} name={o} label={labelOf?.(o) ?? o} picked={value === o} onPick={() => onPick(o)} />
        ))}
      </div>
    </div>
  );
}
