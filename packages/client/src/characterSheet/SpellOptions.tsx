import { ABILITY_NAMES, damageTypeChoice } from "shared";
import { DamageTypeTiles } from "./DamageTypeTiles.tsx";
import type { Character, Spell } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { commandOptionsFor, skillOptionsFor, abilityOptionsFor, modeOptionsFor, ordinalLevel, upcastOptionsFor } from "./spellCasting.ts";
import type { SpellChoices } from "./spellCasting.ts";

// Per-cast pickers (slot level, damage type — DamageTypeTiles, Command's word, skill, ability) — shared by the sheet's spell detail
// and the combat hotbar's pre-cast modal. Only the choices the spell's rules give are offered (Command is one of its five words).
export function SpellOptions({
  character,
  spell,
  choices,
  onChange,
  damageTypes: showDamageTypes = true,
}: {
  character: Character;
  spell: Spell;
  choices: SpellChoices;
  onChange: (next: SpellChoices) => void;
  /** The sheet asks for the damage type in a modal on Cast instead (SpellsTab). */
  damageTypes?: boolean;
}) {
  const damageChoice = showDamageTypes ? damageTypeChoice(character, spell) : undefined;
  const commands = commandOptionsFor(spell);
  const skills = skillOptionsFor(spell);
  const abilities = abilityOptionsFor(spell);
  const modes = modeOptionsFor(spell);
  const slotLevels = upcastOptionsFor(character, spell);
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
      {commands && (
        <div className="sheet-spell-damage-types">
          {commands.map((word) => (
            <Button
              key={word}
              variant="ghost"
              className={`sheet-damage-type-btn${choices.command === word ? " sheet-damage-type-btn--active" : ""}`}
              onClick={() => onChange({ ...choices, command: word })}
            >
              {word}
            </Button>
          ))}
        </div>
      )}
      {modes && (
        <div className="sheet-spell-damage-types">
          {modes.map((m) => (
            <Button
              key={m}
              variant="ghost"
              className={`sheet-damage-type-btn${choices.mode === m ? " sheet-damage-type-btn--active" : ""}`}
              onClick={() => onChange({ ...choices, mode: m })}
            >
              {m}
            </Button>
          ))}
        </div>
      )}
      {abilities && (
        <div className="sheet-spell-damage-types">
          {abilities.map((a) => (
            <Button
              key={a}
              variant="ghost"
              className={`sheet-damage-type-btn${choices.ability === a ? " sheet-damage-type-btn--active" : ""}`}
              onClick={() => onChange({ ...choices, ability: a })}
            >
              {ABILITY_NAMES[a]}
            </Button>
          ))}
        </div>
      )}
      {skills && (
        <div className="sheet-spell-damage-types">
          {skills.map((s) => (
            <Button
              key={s}
              variant="ghost"
              className={`sheet-damage-type-btn${choices.skill === s ? " sheet-damage-type-btn--active" : ""}`}
              onClick={() => onChange({ ...choices, skill: s })}
            >
              {s}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
