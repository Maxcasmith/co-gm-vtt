import { useState } from "react";
import type { AbilityKey, Character } from "shared";
import { CLASS_PROGRESSION, RESOURCE_DEFS, levelGains, proficiencyBonusForLevel, resourceMax, spellSlotTable, subclassesFor } from "shared";
import { useAppMeta } from "../AppMetaContext.tsx";
import { Button } from "../components/Button/Button.tsx";
import { ClassIcon } from "../components/ClassIcon/ClassIcon.tsx";
import { signed } from "../characterSheet/sheetNumbers.ts";
import { ordinalLevel } from "../characterSheet/spellCasting.ts";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";
import "./ClassTreeModal.css";

const LEVELS = Array.from({ length: 20 }, (_, i) => i + 1);
const ABILITIES: AbilityKey[] = ["str", "dex", "con", "int", "wis", "cha"];

/** A bare character of `cls` at `level` — enough for the resource formulas, with every score at 10. */
const stub = (cls: string, level: number, boost?: AbilityKey): Character => ({
  class: cls, level, classes: [{ class: cls, level }], proficiencyBonus: proficiencyBonusForLevel(level),
  stats: Object.fromEntries(ABILITIES.map(a => [a, a === boost ? 20 : 10])),
} as unknown as Character);

const REST = { short: "Short Rest", long: "Long Rest" } as const;

/**
 * The whole road ahead for a class: every level 1–20 with its features and table numbers on the left, and each subclass
 * (enabled sources only — homebrew included once its source is on) with the features it adds on the right.
 */
export default function ClassTreeModal({ cls, onClose }: { cls: string; onClose: () => void }) {
  const { enabledSources } = useAppMeta();
  const subclasses = subclassesFor(cls, enabledSources);
  const [picked, setPicked] = useState(subclasses[0]?.name);
  const subclass = subclasses.find(s => s.name === picked);
  const prog = CLASS_PROGRESSION[cls];
  // Levels where a subclass adds features — marked on the class side so the two columns line up in the reader's head.
  const subclassLevels = new Set(subclasses.flatMap(s => Object.entries(s.levels)
    .filter(([, level]) => level.features.length > 0 || (level.spells?.length ?? 0) > 0).map(([lvl]) => Number(lvl))));

  // Spell slots a single-class character of this class has at `lvl` (empty for non-casters).
  const slotsAt = (lvl: number) => (lvl > 0 ? spellSlotTable({ class: cls, level: lvl, classes: [{ class: cls, level: lvl }] }) : { slots: [], pact: undefined });
  // The slots a level has, as a small table: one column per spell level held (and Pact Magic's), slot counts beneath.
  const slotTable = (lvl: number) => {
    const t = slotsAt(lvl);
    const cols = [
      ...t.slots.flatMap((n, i) => (n > 0 ? [{ head: ordinalLevel(i + 1), count: n }] : [])),
      ...(t.pact ? [{ head: `Pact ${ordinalLevel(t.pact.level)}`, count: t.pact.count }] : []),
    ];
    if (!cols.length) return null;
    return (
      <table className="class-tree-slots">
        <thead><tr><th scope="row">Slot level</th>{cols.map(c => <th key={c.head} scope="col">{c.head}</th>)}</tr></thead>
        <tbody><tr><th scope="row">Slots</th>{cols.map(c => <td key={c.head}>{c.count}</td>)}</tr></tbody>
      </table>
    );
  };
  // What casting gains at `lvl` over the level before — the only news at a caster's featureless levels (Wizard 7, 9…).
  const slotNews = (lvl: number) => {
    const [now, before] = [slotsAt(lvl), slotsAt(lvl - 1)];
    const news = now.slots.flatMap((n, i) => {
      const was = before.slots[i] ?? 0;
      if (n > 0 && was === 0) return [`Level ${i + 1} spells unlock — ${n} ${ordinalLevel(i + 1)}-level slot${n === 1 ? "" : "s"}.`];
      if (n > was) return [`+${n - was} ${ordinalLevel(i + 1)}-level slot${n - was === 1 ? "" : "s"}.`];
      return [];
    });
    if (now.pact && before.pact && now.pact.level > before.pact.level) news.push(`Pact slots rise to ${ordinalLevel(now.pact.level)} level.`);
    if (now.pact && (before.pact?.count ?? 0) < now.pact.count) news.push(`+${now.pact.count - (before.pact?.count ?? 0)} Pact Magic slot.`);
    return news;
  };

  // Limited-use pools (Rage, Wild Shape, Sorcery Points…) a level has, with the ability whose modifier sizes one (Bardic Inspiration).
  const poolsAt = (lvl: number) => Object.values(RESOURCE_DEFS).flatMap(def => {
    const max = resourceMax(stub(cls, lvl), def.key);
    if (max <= 0) return [];
    const ability = ABILITIES.find(a => resourceMax(stub(cls, lvl, a), def.key) !== max);
    const regain = [def.regain.short !== undefined && REST.short, def.regain.long !== undefined && REST.long].filter(Boolean).join(" or ");
    return [{ key: def.key, label: def.label, max, ability, regain, before: lvl > 1 ? resourceMax(stub(cls, lvl - 1), def.key) : 0 }];
  });
  // Picks known so far for each of the class's option choices (Metamagic: 2, then 4, then 6) — skipping ones a table column already counts.
  const columnLabels = new Set((prog?.columns ?? []).map(c => c.label));
  // One-off picks (Primal Order, Elemental Fury) aren't a count that grows, so only keys picked more than once are listed.
  const growing = new Set(LEVELS.flatMap(l => levelGains(cls, l).choices.flatMap(c => (c.kind === "option" ? [c.key] : [])))
    .filter(key => LEVELS.reduce((n, l) => n + levelGains(cls, l).choices.reduce((m, c) => m + (c.kind === "option" && c.key === key ? c.count : 0), 0), 0) > 1));
  const knownAt = (lvl: number) => {
    const totals = new Map<string, { label: string; count: number; gained: number }>();
    LEVELS.filter(l => l <= lvl).forEach(l => levelGains(cls, l).choices.forEach(c => {
      if (c.kind !== "option" || columnLabels.has(c.label) || !growing.has(c.key)) return;
      const cur = totals.get(c.key) ?? { label: c.label, count: 0, gained: 0 };
      totals.set(c.key, { ...cur, count: cur.count + c.count, gained: l === lvl ? c.count : cur.gained });
    }));
    return [...totals.values()];
  };

  // Table numbers for a level: Proficiency Bonus, the class's own columns (Rage Damage…), cantrips/prepared/invocations.
  const stats = (lvl: number) => [
    { label: "Proficiency", value: signed(proficiencyBonusForLevel(lvl)) },
    ...(prog?.columns ?? []).map(c => ({ label: c.label, value: String(c.values[lvl - 1]) })),
    ...(prog?.cantrips ? [{ label: "Cantrips", value: String(prog.cantrips[lvl - 1]) }] : []),
    ...(prog?.prepared ? [{ label: "Prepared", value: String(prog.prepared[lvl - 1]) }] : []),
    ...(prog?.invocations ? [{ label: "Invocations", value: String(prog.invocations[lvl - 1]) }] : []),
  ];

  return (
    // --above-sheet: it also opens over the level-up screen.
    <div className="modal-overlay modal-overlay--above-sheet" onClick={onClose}>
      <dialog className="modal class-tree" open onClick={e => e.stopPropagation()} aria-label={`${cls} progression`}>
        <header className="class-tree-head">
          <ClassIcon cls={cls} className="class-tree-icon" />
          <div>
            <h2 className="modal-title">{cls}</h2>
            <p className="class-tree-sub">Levels 1–20{subclasses.length > 0 && ` · ${subclasses.length} subclass${subclasses.length === 1 ? "" : "es"}`}</p>
          </div>
        </header>

        <div className="class-tree-cols">
          <section className="class-tree-col">
            <h3 className="class-tree-col-title">Class Progression</h3>
            <ol className="class-tree-levels">
              {LEVELS.map(lvl => {
                const features = levelGains(cls, lvl).features;
                const news = slotNews(lvl);
                const pools = poolsAt(lvl);
                const known = knownAt(lvl);
                return (
                  <li key={lvl} className="class-tree-level">
                    <div className="class-tree-level-head">
                      <span className="class-tree-level-num">{lvl}</span>
                      <span className="class-tree-stats">
                        {stats(lvl).map(s => <span key={s.label} className="class-tree-stat">{s.label} <strong>{s.value}</strong></span>)}
                      </span>
                    </div>
                    {(pools.length > 0 || known.length > 0) && (
                      <div className="class-tree-pools">
                        {pools.map(r => (
                          <Tooltip key={r.key} as="span" className={`class-tree-pool${r.max !== r.before ? " class-tree-pool--new" : ""}`}
                            text={`${r.label}
${r.ability ? `Equal to your ${r.ability.toUpperCase()} modifier (minimum 1).` : `${r.max} use${r.max === 1 ? "" : "s"}.`} ${r.regain ? `Regained on a ${r.regain}.` : ""}`.trim()}>
                            {r.label} <strong>{r.ability ? `${r.ability.toUpperCase()} mod` : r.max}</strong>
                          </Tooltip>
                        ))}
                        {known.map(k => (
                          <Tooltip key={k.label} as="span" className={`class-tree-pool${k.gained > 0 ? " class-tree-pool--new" : ""}`} text={`${k.label} known
${k.count} so far${k.gained > 0 ? ` (+${k.gained} this level).` : "."}`}>
                            {k.label} known <strong>{k.count}</strong>
                          </Tooltip>
                        ))}
                      </div>
                    )}
                    {features.map(f => (
                      <div key={f.name} className="class-tree-feature">
                        <p className="class-tree-feature-name">{f.name}</p>
                        <p className="class-tree-feature-desc">{f.description}</p>
                      </div>
                    ))}
                    {slotTable(lvl)}
                    {news.map(n => <p key={n} className="class-tree-slot-news">{n}</p>)}
                    {lvl > 3 && subclassLevels.has(lvl) && <p className="class-tree-sub-marker">+ subclass feature</p>}
                    {features.length === 0 && news.length === 0 && pools.length === 0 && known.length === 0 && !subclassLevels.has(lvl) && <p className="class-tree-empty">No new features — the numbers above grow.</p>}
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="class-tree-col">
            <h3 className="class-tree-col-title">Subclasses</h3>
            {subclasses.length === 0 ? (
              <p className="class-tree-empty">No subclasses available for {cls} yet.</p>
            ) : <>
              <div className="class-tree-tabs" role="tablist">
                {subclasses.map(s => (
                  <button key={s.name} type="button" role="tab" aria-selected={s.name === picked}
                    className={`class-tree-tab${s.name === picked ? " class-tree-tab--on" : ""}`} onClick={() => setPicked(s.name)}>
                    {s.name}
                  </button>
                ))}
              </div>
              {subclass && <>
                <p className="class-tree-sub-desc">{subclass.description}</p>
                <ol className="class-tree-levels">
                  {/* Only levels where the subclass adds something — its table keeps empty placeholder levels. */}
                  {Object.entries(subclass.levels).filter(([, level]) => level.features.length > 0 || (level.spells?.length ?? 0) > 0).map(([lvl, level]) => (
                    <li key={lvl} className="class-tree-level">
                      <div className="class-tree-level-head">
                        <span className="class-tree-level-num">{lvl}</span>
                        {level.spells?.length ? <span className="class-tree-stats"><span className="class-tree-stat">Always prepared <strong>{level.spells.join(", ")}</strong></span></span> : null}
                        {/* The opt-in's slots (Hunter's Enemy Skill): a pool like the class column's, equal to the Proficiency Bonus. */}
                        {(level.choices ?? []).some(c => c.kind === "option" && c.key === "Enemy Skill" && c.source && enabledSources.has(c.source)) && (
                          <span className="class-tree-stats"><span className="class-tree-stat">Enemy Skill slots <strong>{proficiencyBonusForLevel(Number(lvl))}</strong></span></span>
                        )}
                      </div>
                      {level.features.map(f => (
                        <div key={f.name} className="class-tree-feature">
                          <p className="class-tree-feature-name">{f.name}</p>
                          <p className="class-tree-feature-desc">{f.description}</p>
                        </div>
                      ))}
                      {/* An opt-in from a content source that's on (Hunter's homebrew Enemy Skill): the "Enable" option's text. */}
                      {(level.choices ?? []).flatMap(c => (c.kind === "option" && c.source && enabledSources.has(c.source) ? [c] : [])).map(c => (
                        <div key={c.key} className="class-tree-feature class-tree-feature--optional">
                          <p className="class-tree-feature-name">{c.key} <span className="class-tree-optional-tag">Optional · {c.source === "homebrew" ? "Homebrew" : c.source}</span></p>
                          <p className="class-tree-feature-desc">{c.options[0]?.description}</p>
                        </div>
                      ))}
                    </li>
                  ))}
                </ol>
              </>}
            </>}
          </section>
        </div>

        <div className="modal-actions class-tree-actions">
          <Button onClick={onClose}>Close</Button>
        </div>
      </dialog>
    </div>
  );
}
