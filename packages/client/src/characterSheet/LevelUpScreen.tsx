import { useEffect, useMemo, useState } from "react";
import type { AbilityKey, Character, CharacterClassLevel, HouseRules, Spell } from "shared";
import { hasOriginFeat, hpBonusPerLevel, RESOURCE_DEFS, resourceMax } from "shared";
import { useAppMeta } from "../AppMetaContext.tsx";
import { CLASSES, playable, HIT_DICE, meetsMulticlassPrereq } from "../character-creation/srd.ts";
import { CLASS_PROGRESSION, classLabel, columnChanges, invocationPicks, levelGains } from "../character-creation/classProgression.ts";
import ChoicePicker from "../character-creation/ChoicePicker.tsx";
import { Button } from "../components/Button/Button.tsx";
import { API } from "./helpers.tsx";
import { slotSummary } from "./spellCasting.ts";
import { ABILITIES_ID, applyLevelUp, levelUpComplete, levelUpSections } from "./levelUp.ts";
import type { LevelUpContext, Picks, PickSection } from "./levelUp.ts";

interface Props {
  character: Character;
  classes: CharacterClassLevel[];
  fromLevel: number;
  toLevel: number;
  currentMaxHp: number;
  conMod: number;
  levelUpHpMode: HouseRules["levelUpHp"];
  onConfirm: (hpGain: number, changes: ReturnType<typeof applyLevelUp>) => void;
  onClose: () => void;
}

// ponytail: HP roll happens client-side, so a player could in principle edit local state to
// reroll before hitting Confirm — server-side authoritative roll if that's ever abused.
function rollHitDie(hitDie: number): number {
  return Math.floor(Math.random() * hitDie) + 1;
}

function hpDieResult(mode: HouseRules["levelUpHp"], hitDie: number): number {
  switch (mode) {
    case "average": return Math.floor(hitDie / 2) + 1;
    case "max": return hitDie;
    case "min": return 1;
    default: return rollHitDie(hitDie);
  }
}

const HP_MODE_LABEL: Record<HouseRules["levelUpHp"], string> = {
  roll: "Roll",
  average: "Take Average",
  max: "Take Maximum",
  min: "Take Minimum",
};

const ABILITY_LABEL: Record<AbilityKey, string> = { str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA" };

/** Drops picks whose section no longer exists or whose option is no longer offered (a changed feat, subclass, ...). */
function prune(sections: PickSection[], picks: Picks): Picks {
  return Object.fromEntries(sections.flatMap(s => {
    const kept = (picks[s.id] ?? []).filter(v => s.kind === ABILITIES_ID || s.options.some(o => o.name === v));
    return kept.length ? [[s.id, kept]] : [];
  }));
}

// Swapped in over the sheet the same way CharacterSheetOverlay swaps in StoryboardOverlay. Shows
// what the chosen class level gives (new features, improved numbers, slots, resources) and asks
// for every pick it requires; Confirm stays off until they're all made.
export function LevelUpScreen({
  character,
  classes,
  fromLevel,
  toLevel,
  currentMaxHp,
  conMod,
  levelUpHpMode,
  onConfirm,
  onClose,
}: Props) {
  const { srdOnly } = useAppMeta();
  const playableClasses = playable(srdOnly).classes;
  const [selectedClass, setSelectedClass] = useState(classes[0]?.class ?? character.class);
  const [dieResult, setDieResult] = useState(() => hpDieResult(levelUpHpMode, HIT_DICE[selectedClass] ?? 8));
  const [picks, setPicks] = useState<Picks>({});
  const [allSpells, setAllSpells] = useState<Spell[]>([]);

  useEffect(() => {
    fetch(`${API}/api/spells`)
      .then(r => r.json())
      .then((data: Spell[]) => setAllSpells(data))
      .catch(() => setAllSpells([]));
  }, []);

  function handleClassChange(cls: string) {
    setSelectedClass(cls);
    setDieResult(hpDieResult(levelUpHpMode, HIT_DICE[cls] ?? 8));
    setPicks({});
  }

  const ctx: LevelUpContext = useMemo(
    () => ({ character, classes, className: selectedClass, allSpells, srdOnly }),
    [character, classes, selectedClass, allSpells, srdOnly],
  );
  const sections = useMemo(() => levelUpSections(ctx, picks), [ctx, picks]);
  const complete = levelUpComplete(sections, picks);

  function toggle(section: PickSection, name: string) {
    const current = picks[section.id] ?? [];
    const next = section.count === 1
      ? (current[0] === name && section.optional ? [] : [name])
      : current.includes(name) ? current.filter(n => n !== name) : current.length < section.count ? [...current, name] : current;
    const nextPicks = { ...picks, [section.id]: next };
    setPicks(prune(levelUpSections(ctx, nextPicks), nextPicks));
  }

  const hitDie = HIT_DICE[selectedClass] ?? 8;
  const levelHpBonus = hpBonusPerLevel(character);
  const hpGain = Math.max(1, dieResult + conMod + levelHpBonus);
  const minHpGain = Math.max(1, 1 + conMod + levelHpBonus);
  const maxHpGain = Math.max(1, hitDie + conMod + levelHpBonus);
  const isHidden = levelUpHpMode === "roll";
  const hasTough = hasOriginFeat(character, "Tough");
  const isDwarf = character.species === "Dwarf";

  const classLevelFrom = classes.find(c => c.class === selectedClass)?.level ?? 0;
  const classLevelTo = classLevelFrom + 1;
  const isNewClass = classLevelFrom === 0;
  const changes = applyLevelUp(ctx, picks);
  const after: Character = { ...character, ...changes, level: toLevel, proficiencyBonus: Math.ceil(toLevel / 4) + 1 };
  const before: Character = { ...character, classes, level: fromLevel };
  const gains = levelGains(selectedClass, classLevelTo, changes.classes?.find(c => c.class === selectedClass)?.subclass, changes.featureChoices);

  // "Improving": table columns, spell/invocation counts, resource pools, and slots that change.
  const newInvocations = invocationPicks(selectedClass, classLevelFrom, classLevelTo);
  const improved = [
    ...columnChanges(selectedClass, classLevelFrom, classLevelTo),
    ...(["cantrips", "prepared"] as const).flatMap(col => {
      const values = CLASS_PROGRESSION[selectedClass]?.[col];
      const [a, b] = [values?.[classLevelFrom - 1], values?.[classLevelTo - 1]];
      return classLevelFrom > 0 && a !== b ? [{ label: col === "cantrips" ? "Cantrips" : "Prepared Spells", from: String(a), to: String(b) }] : [];
    }),
    ...(newInvocations > 0 && classLevelFrom > 0
      ? [{ label: "Invocations", from: String(before.invocations?.length ?? 0), to: String((before.invocations?.length ?? 0) + newInvocations) }]
      : []),
    ...Object.values(RESOURCE_DEFS).flatMap(def => {
      const [a, b] = [resourceMax(before, def.key), resourceMax(after, def.key)];
      return a !== b ? [{ label: def.label, from: a ? String(a) : "—", to: String(b) }] : [];
    }),
  ];
  const slotsBefore = slotSummary({ ...before, spellSlotsUsed: [], pactSlotsUsed: 0 });
  const slotsAfter = slotSummary({ ...after, spellSlotsUsed: [], pactSlotsUsed: 0 });

  return (
    <div className="sheet-scrim">
      <div className="sheet-panel level-up-panel">
        <div className="sheet-topbar">
          <div className="sheet-identity">
            <p className="sheet-name">Level Up</p>
            <p className="sheet-subtitle">
              {character.name} · {classLabel({ ...character, classes })} · Level {fromLevel} → {toLevel}
            </p>
          </div>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">
            ×
          </Button>
        </div>

        <div className="sheet-content level-up-content">
          <div className="level-up-section">
            <p className="level-up-section-title">Class</p>
            <select
              className="settings-select"
              value={selectedClass}
              onChange={e => handleClassChange(e.target.value)}
            >
              {/* A non-SRD class stays listed only for a character who already has levels in it. */}
              {CLASSES.filter(cls => playableClasses.includes(cls) || classes.some(c => c.class === cls)).map(cls => {
                const already = classes.some(c => c.class === cls);
                const eligible = already || meetsMulticlassPrereq(cls, character.stats);
                return (
                  <option key={cls} value={cls} disabled={!eligible}>
                    {cls}
                    {!already && !eligible && " (prereq not met)"}
                  </option>
                );
              })}
            </select>
            <p className="level-up-hp-total">
              {classLabel({ ...character, classes: changes.classes })}
              {isNewClass && " (multiclassing)"}
            </p>
          </div>

          <div className="level-up-section">
            <p className="level-up-section-title">Hit Points</p>
            {isHidden ? (
              <>
                <p className="level-up-hp-gain">
                  +{minHpGain}–{maxHpGain} HP <span className="level-up-hp-detail">
                    (Roll: d{hitDie}
                    {conMod >= 0 ? ` +${conMod}` : ` ${conMod}`} CON
                    {hasTough && " +2 Tough"}
                    {isDwarf && " +1 Dwarven Toughness"})
                  </span>
                </p>
                <p className="level-up-hp-total">
                  {currentMaxHp} → {currentMaxHp + minHpGain}–{currentMaxHp + maxHpGain} max HP
                </p>
              </>
            ) : (
              <>
                <p className="level-up-hp-gain">
                  +{hpGain} HP <span className="level-up-hp-detail">
                    ({HP_MODE_LABEL[levelUpHpMode]}: d{hitDie} → {dieResult}
                    {conMod >= 0 ? ` +${conMod}` : ` ${conMod}`} CON
                    {hasTough && " +2 Tough"}
                    {isDwarf && " +1 Dwarven Toughness"})
                  </span>
                </p>
                <p className="level-up-hp-total">
                  {currentMaxHp} → {currentMaxHp + hpGain} max HP
                </p>
              </>
            )}
          </div>

          {(gains.features.length > 0 || gains.spells.length > 0) && (
            <div className="level-up-section">
              <p className="level-up-section-title">New at {selectedClass} {classLevelTo}</p>
              {gains.features.map(f => (
                <p key={`${f.source}:${f.name}`} className="level-up-feature">
                  <strong>{f.name}</strong>
                  {f.source !== selectedClass && <span className="level-up-hp-detail"> ({f.source})</span>}. {f.description}
                </p>
              ))}
              {gains.spells.length > 0 && (
                <p className="level-up-feature">
                  <strong>Always prepared:</strong> {gains.spells.map(s => s.name).join(", ")}
                </p>
              )}
            </div>
          )}

          {(improved.length > 0 || slotsBefore !== slotsAfter) && (
            <div className="level-up-section">
              <p className="level-up-section-title">Improving</p>
              {improved.map(i => (
                <p key={i.label} className="level-up-hp-total">
                  {i.label}: {i.from} → <strong>{i.to}</strong>
                </p>
              ))}
              {slotsBefore !== slotsAfter && (
                <p className="level-up-hp-total">Spell Slots: {slotsBefore || "None"} → <strong>{slotsAfter}</strong></p>
              )}
            </div>
          )}

          {sections.map(section => (
            <div key={section.id} className="level-up-section">
              {section.kind === ABILITIES_ID ? (
                <AbilityIncrease
                  section={section}
                  stats={character.stats}
                  picked={picks[section.id] ?? []}
                  onChange={next => setPicks(prev => ({ ...prev, [section.id]: next }))}
                />
              ) : section.options.length === 0 ? (
                <>
                  <p className="level-up-section-title">{section.title}</p>
                  <p className="level-up-hp-total">Nothing left to choose here.</p>
                </>
              ) : (
                <ChoicePicker
                  title={section.title}
                  options={section.options}
                  selected={picks[section.id] ?? []}
                  {...(section.count > 1 ? { max: section.count } : {})}
                  onToggle={name => toggle(section, name)}
                />
              )}
            </div>
          ))}
        </div>

        <div className="level-up-actions">
          <Button variant="ghost" className="sheet-rest-btn" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="ghost"
            className={`sheet-levelup-btn${complete ? " sheet-levelup-btn--ready" : ""}`}
            disabled={!complete}
            title={complete ? undefined : "Make every choice above first"}
            onClick={() => onConfirm(hpGain, changes)}
          >
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}

/** +1 steppers per offered ability: ASI takes two (the same one twice is +2), a half-feat one. Scores cap at the feat's limit. */
function AbilityIncrease({ section, stats, picked, onChange }: {
  section: PickSection;
  stats: Character["stats"];
  picked: string[];
  onChange: (next: string[]) => void;
}) {
  const left = section.count - picked.length;
  return (
    <>
      <p className="level-up-section-title">{section.title}</p>
      <div className="level-up-abilities">
        {section.options.map(o => {
          const key = o.name as AbilityKey;
          const bump = picked.filter(p => p === key).length;
          return (
            <div key={key} className="level-up-ability">
              <span className="level-up-ability-name">{ABILITY_LABEL[key]}</span>
              <span className="level-up-ability-score">{stats[key]}{bump > 0 && ` → ${stats[key] + bump}`}</span>
              <Button variant="ghost" className="sheet-rest-btn" disabled={bump === 0} onClick={() => onChange(picked.filter((_, i) => i !== picked.indexOf(key)))}>−</Button>
              <Button variant="ghost" className="sheet-rest-btn" disabled={left === 0 || stats[key] + bump >= (section.cap ?? 20)} onClick={() => onChange([...picked, key])}>+</Button>
            </div>
          );
        })}
      </div>
    </>
  );
}
