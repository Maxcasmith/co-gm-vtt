import { useState } from "react";
import type { AbilityKey, Character, CharacterClassLevel, HouseRules, PickSection, Picks } from "shared";
import { ABILITIES_ID, CLASSES, CLASS_PROGRESSION, HIT_DICE, MULTICLASS_PREREQS, RESOURCE_DEFS, applyLevelUp, classLabel, columnChanges, hasOriginFeat, invocationPicks, levelGains, levelUpComplete, levelUpHitPoints, meetsMulticlassPrereq, playable, proficiencyBonusForLevel, resourceMax } from "shared";
import { useAppMeta } from "../AppMetaContext.tsx";
import ClassTreeModal from "../character-creation/ClassTreeModal.tsx";
import TileGrid from "../character-creation/TileGrid.tsx";
import { Button } from "../components/Button/Button.tsx";
import { ClassIcon } from "../components/ClassIcon/ClassIcon.tsx";
import { DieBadge } from "../components/DieBadge/DieBadge.tsx";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";
import { signed } from "./sheetNumbers.ts";
import { slotSummary } from "./spellCasting.ts";

// The level-up journey's first and last pages (LevelUpScreen.tsx): the overview of what the class level gives, and the
// Confirm page's review. Both read the same summary — the class line, HP, and what improves.

export const ABILITY_LABEL: Record<AbilityKey, string> = { str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA" };
export const OPTIONAL_SUFFIX = / \(optional\)$/;

const HP_MODE_LABEL: Record<HouseRules["levelUpHp"], string> = {
  roll: "Roll",
  average: "Take Average",
  max: "Take Maximum",
  min: "Take Minimum",
};

export interface SummaryProps {
  character: Character;
  /** The character's classes before this level. */
  classes: CharacterClassLevel[];
  selectedClass: string;
  fromLevel: number;
  toLevel: number;
  currentMaxHp: number;
  conMod: number;
  levelUpHpMode: HouseRules["levelUpHp"];
  /** applyLevelUp's result for the picks so far. */
  changes: ReturnType<typeof applyLevelUp>;
}

/** What a section's picks read as on the review page ("STR +2", "Battle Master"). */
function pickedText(section: PickSection, picked: string[]): string {
  if (section.kind !== ABILITIES_ID) return picked.join(", ");
  const counts = picked.reduce<Record<string, number>>((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {});
  return Object.entries(counts).map(([k, n]) => `${ABILITY_LABEL[k as AbilityKey]} +${n}`).join(", ");
}

/** The class line, HP and "Improving" rows both pages show. */
function summarise(p: SummaryProps) {
  const { character, classes, selectedClass, changes } = p;
  const classLevelFrom = classes.find(c => c.class === selectedClass)?.level ?? 0;
  const classLevelTo = classLevelFrom + 1;
  const after: Character = { ...character, ...changes, level: p.toLevel, proficiencyBonus: proficiencyBonusForLevel(p.toLevel) };
  const before: Character = { ...character, classes, level: p.fromLevel };
  // The server rolls the HP on Confirm (same shared rule) — this is only the preview. `after` carries a feature's HP (Draconic Resilience).
  const hitDie = HIT_DICE[selectedClass] ?? 8;
  const isHidden = p.levelUpHpMode === "roll";
  const { die: dieResult, gain: hpGain } = levelUpHitPoints(isHidden ? "average" : p.levelUpHpMode, hitDie, character, undefined, after);
  const minHpGain = levelUpHitPoints("min", hitDie, character, undefined, after).gain;
  const maxHpGain = levelUpHitPoints("max", hitDie, character, undefined, after).gain;

  // "Improving": table columns, spell/invocation counts, resource pools, and slots that change.
  const newInvocations = invocationPicks(selectedClass, classLevelFrom, classLevelTo);
  const slotsBefore = slotSummary({ ...before, spellSlotsUsed: [], pactSlotsUsed: 0 });
  const slotsAfter = slotSummary({ ...after, spellSlotsUsed: [], pactSlotsUsed: 0 });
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
    ...(slotsBefore !== slotsAfter ? [{ label: "Spell Slots", from: slotsBefore || "None", to: slotsAfter }] : []),
  ];
  return {
    classLevelTo, isNewClass: classLevelFrom === 0, hitDie, isHidden, dieResult, hpGain, minHpGain, maxHpGain, improved,
    gains: levelGains(selectedClass, classLevelTo, changes.classes?.find(c => c.class === selectedClass)?.subclass, changes.featureChoices),
  };
}

type Summary = ReturnType<typeof summarise>;

function ResultCard({ p, s }: { p: SummaryProps; s: Summary }) {
  return (
    <div className="level-up-card level-up-result">
      <ClassIcon cls={p.selectedClass} className="level-up-result-icon" />
      <div className="level-up-result-text">
        <span className="level-up-result-label">After this level</span>
        <span className="level-up-result-name">
          {classLabel({ ...p.character, classes: p.changes.classes })}
          {s.isNewClass && <Tooltip as="span" className="level-up-result-tag" text="Your first level in this class — multiclassing">Multiclass</Tooltip>}
        </span>
        <span className="level-up-result-from">from {classLabel({ ...p.character, classes: p.classes })}</span>
      </div>
    </div>
  );
}

function HpCard({ p, s }: { p: SummaryProps; s: Summary }) {
  const hasTough = hasOriginFeat(p.character, "Tough");
  const isDwarf = p.character.species === "Dwarf";
  const { hitDie, isHidden, dieResult, hpGain, minHpGain, maxHpGain } = s;
  return (
    <div className="level-up-card level-up-result">
      <DieBadge className="level-up-hp-die" sides={hitDie} value={isHidden ? `d${hitDie}` : dieResult}
        tooltip={isHidden ? `Hit Die: d${hitDie}\nRolled when you confirm.` : `Hit Die: d${hitDie}\n${HP_MODE_LABEL[p.levelUpHpMode]} gives ${dieResult}.`} />
      <Tooltip as="span" className="level-up-hp-big" text={`HP gained this level\nHit Die ${isHidden ? `d${hitDie}` : dieResult} ${signed(p.conMod)} CON${hasTough ? " +2 Tough" : ""}${isDwarf ? " +1 Dwarven Toughness" : ""} (at least 1).`}>
        +{isHidden ? `${minHpGain}–${maxHpGain}` : hpGain}
      </Tooltip>
      <div className="level-up-result-text">
        <span className="level-up-result-label">{isHidden ? "Rolled on Confirm" : HP_MODE_LABEL[p.levelUpHpMode]}</span>
        <span className="level-up-chips">
          <Tooltip as="span" className="level-up-chip" text={"Constitution modifier\nAdded to the HP of every level."}>{signed(p.conMod)} CON</Tooltip>
          {hasTough && <Tooltip as="span" className="level-up-chip" text={"Tough (Origin feat)\n+2 HP for every level."}>+2 Tough</Tooltip>}
          {isDwarf && <Tooltip as="span" className="level-up-chip" text={"Dwarven Toughness (Dwarf)\n+1 HP for every level."}>+1 Dwarven Toughness</Tooltip>}
        </span>
        <Tooltip as="span" className="level-up-result-from" text="Your hit point maximum now → after this level">
          Max HP {p.currentMaxHp} → <strong>{isHidden ? `${p.currentMaxHp + minHpGain}–${p.currentMaxHp + maxHpGain}` : p.currentMaxHp + hpGain}</strong>
        </Tooltip>
      </div>
    </div>
  );
}

function Improving({ s }: { s: Summary }) {
  if (s.improved.length === 0) return null;
  return (
    <div className="level-up-section level-up-section--plain">
      <p className="level-up-section-title">Improving</p>
      <div className="level-up-card level-up-stat-list">
        {s.improved.map(row => (
          <div key={row.label} className="level-up-stat-row">
            <Tooltip as="span" className="level-up-stat-label" text={`${row.label}\n${row.from} now, ${row.to} after this level.`}>{row.label}</Tooltip>
            <span className="level-up-stat-value">
              <span className="level-up-stat-muted">{row.from}</span>
              <span className="level-up-asi-arrow">→</span>
              <strong>{row.to}</strong>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Page 1: pick the class (icon tiles), then what that class level gives. */
export function LevelUpOverview({ freeMulticlass, onClassChange, ...p }: SummaryProps & {
  /** House rule: multiclass into any class without its ability score requirement. */
  freeMulticlass: boolean;
  onClassChange: (cls: string) => void;
}) {
  const playableClasses = playable(useAppMeta().enabledSources).classes;
  const [treeOpen, setTreeOpen] = useState(false);
  const { character, classes, selectedClass } = p;
  const s = summarise(p);
  const eligible = (cls: string) => classes.some(c => c.class === cls) || freeMulticlass || meetsMulticlassPrereq(cls, character.stats);
  return <>
    <div className="level-up-section level-up-section--plain">
      <p className="level-up-section-title">Class</p>
      <TileGrid
        // A non-SRD class stays listed only for a character who already has levels in it.
        items={CLASSES.filter(cls => playableClasses.includes(cls) || classes.some(c => c.class === cls)).map(cls => {
          const level = classes.find(c => c.class === cls)?.level;
          const req = MULTICLASS_PREREQS[cls];
          return {
            id: cls,
            name: cls,
            icon: <ClassIcon cls={cls} />,
            dimmed: !eligible(cls),
            meta: (
              <span className="spells-tile-tags">
                <span className="spells-tag">
                  {level ? `Level ${level} → ${level + 1}`
                    : eligible(cls) ? "Multiclass"
                    : `Needs 13 ${req?.stats.map(a => ABILITY_LABEL[a]).join(req.mode === "any" ? " or " : " and ")}`}
                </span>
              </span>
            ),
          };
        })}
        selectedId={selectedClass}
        onSelect={cls => { if (eligible(cls)) onClassChange(cls); }}
      />
      <ResultCard p={p} s={s} />
      <Button className="level-up-tree-btn" onClick={() => setTreeOpen(true)}>View {selectedClass} levels 1–20 &amp; subclasses</Button>
      {treeOpen && <ClassTreeModal cls={selectedClass} onClose={() => setTreeOpen(false)} />}
    </div>

    <div className="level-up-section level-up-section--plain">
      <p className="level-up-section-title">Hit Points</p>
      <HpCard p={p} s={s} />
    </div>

    {(s.gains.features.length > 0 || s.gains.spells.length > 0) && (
      <div className="level-up-section level-up-section--plain">
        <p className="level-up-section-title">New at {selectedClass} {s.classLevelTo}</p>
        <div className="level-up-features">
          {s.gains.features.map(f => (
            <div key={`${f.source}:${f.name}`} className="level-up-card level-up-feature-card">
              <span className="level-up-feature-name">
                {f.name}
                {f.source !== selectedClass && <Tooltip as="span" className="level-up-result-tag" text={`Comes from ${f.source}`}>{f.source}</Tooltip>}
              </span>
              <p className="level-up-feature-desc">{f.description}</p>
            </div>
          ))}
          {s.gains.spells.length > 0 && (
            <div className="level-up-card level-up-feature-card">
              <Tooltip as="span" className="level-up-feature-name" text={"Always prepared\nThese don't count against the spells you can prepare."}>Always Prepared</Tooltip>
              <span className="level-up-chips">{s.gains.spells.map(sp => <span key={sp.name} className="level-up-chip">{sp.name}</span>)}</span>
            </div>
          )}
        </div>
      </div>
    )}

    <Improving s={s} />
  </>;
}

/** Last page: the new class line, HP, every pick by page (unfinished ones link back), and what improves. */
export function LevelUpReview({ pages, picks, onGoTo, ...p }: SummaryProps & {
  pages: { sections: PickSection[] }[];
  picks: Picks;
  /** Jumps to a journey page (1 = the first choice page). */
  onGoTo: (page: number) => void;
}) {
  const s = summarise(p);
  return <>
    <div className="level-up-section level-up-section--plain">
      <p className="level-up-section-title">Your New Level</p>
      <ResultCard p={p} s={s} />
    </div>
    <div className="level-up-section level-up-section--plain">
      <p className="level-up-section-title">Hit Points</p>
      <HpCard p={p} s={s} />
    </div>
    {pages.length > 0 && (
      <div className="level-up-section level-up-section--plain">
        <p className="level-up-section-title">Your Choices</p>
        <div className="level-up-card level-up-stat-list">
          {pages.flatMap((page, i) => page.sections.map(sec => {
            const picked = picks[sec.id] ?? [];
            const done = levelUpComplete([sec], picks);
            return (
              <div key={sec.id} className={`level-up-stat-row${done ? "" : " level-up-stat-row--todo"}`}>
                <span className="level-up-stat-label">{sec.title.replace(OPTIONAL_SUFFIX, "")}</span>
                <span className="level-up-stat-value">
                  {picked.length ? <strong>{pickedText(sec, picked)}</strong> : sec.optional ? <span className="level-up-stat-muted">Skipped</span> : null}
                  {!done && <Button variant="ghost" className="sheet-rest-btn" onClick={() => onGoTo(i + 1)}>Finish this</Button>}
                </span>
              </div>
            );
          }))}
        </div>
      </div>
    )}
    <Improving s={s} />
  </>;
}
