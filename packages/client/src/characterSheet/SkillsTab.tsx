import { useEffect, useState } from "react";
import type { AbilityDef, Character, Condition, Spell } from "shared";
import { ABILITY_DEFS, RESOURCE_DEFS, abilityAvailable, abilityChoices, abilityUsesLeft, curableConditions, ownsAbility, resourceCurrent, resourceMax, spellListAllows } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { Input } from "../components/Input/Input.tsx";
import { Select } from "../components/Select/Select.tsx";
import { API } from "./helpers.tsx";
import { WildShapeControls } from "./WildShapeControls.tsx";
import { dispatch } from "../events.ts";

type PartyMember = Pick<Character, "id" | "name">;

/** "3/4 Second Wind" — the pool a use spends from, or undefined for one with none. */
function usesLabel(character: Character, ability: AbilityDef): string | undefined {
  const pool = ability.resourceKey ?? ability.spellListChoice?.pool;
  if (!pool) return undefined;
  return `${resourceCurrent(character, pool)}/${resourceMax(character, pool)} ${RESOURCE_DEFS[pool]?.label ?? ""}`.trim();
}

/** One usable feature: its picks (a slot, an item, a spell, who, how much) and the Use button. */
function SkillRow({ character, ability, party, spells, disabled }: {
  character: Character; ability: AbilityDef; party: PartyMember[]; spells: Spell[]; disabled: boolean;
}) {
  const list = ability.spellListChoice;
  const picks = list ? spells.filter(s => spellListAllows(list, s, character)).map(s => s.name) : abilityChoices(character, ability);
  const choices = picks ?? [];
  const targets = ability.target === "ally" ? party.filter(p => ability.includeSelf || p.id !== character.id) : [];
  const cures = ability.cureCost !== undefined ? curableConditions(character) : [];
  const pool = ability.amountChoice && ability.resourceKey ? resourceCurrent(character, ability.resourceKey) : 0;
  const [chosenItem, setChosenItem] = useState("");
  const [targetId, setTargetId] = useState("");
  const [amount, setAmount] = useState(1);
  const [cure, setCure] = useState<Condition | "">("");
  const item = chosenItem || choices[0] || "";
  const target = targetId || targets[0]?.id || "";
  const blocked = disabled || abilityUsesLeft(character, ability) <= 0 || (!!picks && choices.length === 0) || (ability.target === "ally" && !target);
  const uses = usesLabel(character, ability);
  const use = () => dispatch("vtt:character:ability:use", {
    characterId: character.id,
    abilityKey: ability.key,
    ...(ability.target === "ally" ? { targetId: target } : {}),
    ...(choices.length ? { chosenItem: item } : {}),
    ...(ability.amountChoice ? (cure ? { cureCondition: cure } : { chosenAmount: amount }) : {}),
  });
  return (
    <div className="sheet-feature">
      <div className="sheet-feature-name">
        {ability.label}
        {uses && <span className="sheet-feature-uses">{uses}</span>}
      </div>
      <div className="sheet-feature-desc">
        {choices.length > 0 && (
          <Select label={list ? "Spell" : "Pick"} value={item} onChange={e => setChosenItem(e.target.value)}>
            {choices.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
        {targets.length > 0 && (
          <Select label="On" value={target} onChange={e => setTargetId(e.target.value)}>
            {targets.map(p => <option key={p.id} value={p.id}>{p.id === character.id ? `${p.name} (you)` : p.name}</option>)}
          </Select>
        )}
        {cures.length > 0 && (
          <Select label="Use" value={cure} onChange={e => setCure(e.target.value as Condition | "")}>
            <option value="">Heal</option>
            {cures.map(c => <option key={c} value={c}>Cure {c} ({ability.cureCost} points)</option>)}
          </Select>
        )}
        {ability.amountChoice && !cure && (
          <Input label={ability.amountDie ? `Dice (d${ability.amountDie})` : "Hit Points"} type="number" min={1} max={Math.max(1, pool)} value={amount}
            onChange={e => setAmount(Math.max(1, Math.min(pool, Number(e.target.value) || 1)))} />
        )}
        <Button variant="ghost" className={`sheet-spell-cast-btn${blocked ? " sheet-spell-cast-btn--disabled" : ""}`} disabled={blocked} onClick={use}>
          Use {ability.label}
        </Button>
      </div>
    </div>
  );
}

/**
 * Class and species features that work out of a fight (AbilityDef.outOfCombat) — Second Wind, Lay on Hands, Font of
 * Magic, Bardic Inspiration, ... — used from here with character:ability:use. In a fight they're the combat dock's.
 */
export function SkillsTab({ character, combatActive }: { character: Character; combatActive: boolean }) {
  const usable = Object.values(ABILITY_DEFS).filter(a => a.outOfCombat && abilityAvailable(character, a));
  const needsParty = usable.some(a => a.target === "ally");
  const needsSpells = usable.some(a => a.spellListChoice);
  const [party, setParty] = useState<PartyMember[]>([]);
  const [spells, setSpells] = useState<Spell[]>([]);
  useEffect(() => {
    if (!needsParty) return;
    fetch(`${API}/api/campaigns/${character.campaignId}/party`).then(r => r.json() as Promise<PartyMember[]>).then(setParty).catch(() => {});
  }, [character.campaignId, needsParty]);
  useEffect(() => {
    if (!needsSpells) return;
    fetch(`${API}/api/spells`).then(r => r.json() as Promise<Spell[]>).then(setSpells).catch(() => {});
  }, [needsSpells]);
  const wildShapeDef = ABILITY_DEFS["wildShape"]!; // a fixed key in the table
  const wildShape = ownsAbility(character, wildShapeDef);

  if (!usable.length && !wildShape) return <div className="sheet-feature-desc">No features to use out of a fight.</div>;
  return (
    <div className="sheet-feature-group">
      {combatActive && <div className="sheet-feature-desc">In a fight, use these from the combat dock.</div>}
      {wildShape && !combatActive && (
        <div className="sheet-feature">
          <div className="sheet-feature-name">
            Wild Shape<span className="sheet-feature-uses">{usesLabel(character, wildShapeDef)}</span>
          </div>
          <WildShapeControls character={character} />
        </div>
      )}
      {usable.map(a => <SkillRow key={a.key} character={character} ability={a} party={party} spells={spells} disabled={combatActive} />)}
    </div>
  );
}
