import { ABILITY_NAMES } from "shared";
import type { Character, Spell } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { damageTypeOptionsFor, commandOptionsFor, skillOptionsFor, abilityOptionsFor, modeOptionsFor, ordinalLevel, upcastOptionsFor } from "./spellCasting.ts";
import type { SpellChoices } from "./spellCasting.ts";

// Per-cast pickers (slot level, damage type, Command's word, skill, ability) — shared by the sheet's spell detail
// and the combat hotbar's pre-cast modal. Only the choices the spell's rules give are offered (Command is one of its five words).
export function SpellOptions({
  character,
  spell,
  choices,
  onChange,
}: {
  character: Character;
  spell: Spell;
  choices: SpellChoices;
  onChange: (next: SpellChoices) => void;
}) {
  const damageTypes = damageTypeOptionsFor(spell);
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
      {damageTypes && (
        <div className="sheet-spell-damage-types">
          {damageTypes.map((type) => (
            <Button
              key={type}
              variant="ghost"
              className={`sheet-damage-type-btn sheet-damage-type-btn--${type.toLowerCase()}${choices.damageType === type ? " sheet-damage-type-btn--active" : ""}`}
              onClick={() => onChange({ ...choices, damageType: type })}
            >
              {type}
            </Button>
          ))}
        </div>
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
