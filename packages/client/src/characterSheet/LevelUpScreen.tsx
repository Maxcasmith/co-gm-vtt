import { useEffect, useMemo, useState } from "react";
import type { AbilityKey, Character, CharacterClassLevel, HouseRules, Spell, LevelUpContext, PickSection, Picks } from "shared";
import { ABILITY_NAMES, statMod, ABILITIES_ID, applyLevelUp, classLabel, levelUpComplete, levelUpSections } from "shared";
import { useAppMeta } from "../AppMetaContext.tsx";
import ChoicePicker from "../character-creation/ChoicePicker.tsx";
import SpellBrowser from "../character-creation/SpellBrowser.tsx";
import { ClassIcon } from "../components/ClassIcon/ClassIcon.tsx";
import { Button } from "../components/Button/Button.tsx";
import { API } from "./helpers.tsx";
import { ABILITY_LABEL, LevelUpOverview, LevelUpReview, OPTIONAL_SUFFIX } from "./LevelUpSummary.tsx";
import { signed } from "./sheetNumbers.ts";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";

interface Props {
  character: Character;
  classes: CharacterClassLevel[];
  fromLevel: number;
  toLevel: number;
  currentMaxHp: number;
  conMod: number;
  levelUpHpMode: HouseRules["levelUpHp"];
  /** House rule: multiclass into any class without its ability score requirement. */
  freeMulticlass: boolean;
  /** Sends the level-up to the server (character:levelUp) — resolves with its refusal, or null once applied. */
  onConfirm: (className: string, picks: Picks) => Promise<string | null>;
  onClose: () => void;
}

/**
 * One page of the journey: a pick section plus the follow-ups its pick unlocks (a replacement), or — for an `ownPage`
 * follow-up (a feat's ability increase and picks) — a page of its own right after its parent's, keyed by `after`.
 */
interface ChoicePage { title: string; sections: PickSection[]; after?: string }

function choicePages(sections: PickSection[]): ChoicePage[] {
  const pages: ChoicePage[] = [];
  for (const s of sections) {
    const home = s.parent && (s.ownPage
      ? pages.find(p => p.after === s.parent)
      : pages.find(p => p.sections.some(x => x.id === s.parent)));
    if (home) home.sections.push(s);
    else pages.push({ title: s.title, sections: [s], ...(s.ownPage && s.parent ? { after: s.parent } : {}) });
  }
  return pages;
}

/** Lists longer than this (Weapon Mastery, spells) tile as a grid; shorter ones (Fighting Style) stay a list. */
const GRID_MIN = 12;

/** Drops picks whose section no longer exists or whose option is no longer offered (a changed feat, subclass, ...). */
function prune(sections: PickSection[], picks: Picks): Picks {
  return Object.fromEntries(sections.flatMap(s => {
    const kept = (picks[s.id] ?? []).filter(v => s.kind === ABILITIES_ID || s.options.some(o => o.name === v));
    return kept.length ? [[s.id, kept]] : [];
  }));
}

// Swapped in over the sheet the same way CharacterSheetOverlay swaps in StoryboardOverlay. A journey of pages: what the
// chosen class level gives (new features, improved numbers, slots, resources), then one page per pick it asks for (built
// from levelUpSections, so it fits every class and level), then a review with Confirm.
export function LevelUpScreen({
  character,
  classes,
  fromLevel,
  toLevel,
  currentMaxHp,
  conMod,
  levelUpHpMode,
  freeMulticlass,
  onConfirm,
  onClose,
}: Props) {
  const { enabledSources } = useAppMeta();
  const [selectedClass, setSelectedClass] = useState(classes[0]?.class ?? character.class);
  const [picks, setPicks] = useState<Picks>({});
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [allSpells, setAllSpells] = useState<Spell[]>([]);
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0); // furthest page visited — the rail can jump back to any of them

  const [spellsFailed, setSpellsFailed] = useState(false);
  // Spell pools are built from this list: until it arrives they'd read as empty, so the pages wait on it (and it retries if the API was busy).
  useEffect(() => {
    let alive = true;
    const load = (triesLeft: number) => fetch(`${API}/api/spells`)
      .then(r => r.json())
      .then((data: Spell[]) => { if (!Array.isArray(data)) throw new Error("bad spell list"); if (alive) setAllSpells(data); })
      .catch(() => { if (!alive) return; if (triesLeft > 0) setTimeout(() => void load(triesLeft - 1), 1500); else setSpellsFailed(true); });
    void load(3);
    return () => { alive = false; };
  }, []);

  function handleClassChange(cls: string) {
    setSelectedClass(cls);
    setPicks({});
    setRefusal(null);
    setStep(0);
    setReached(0);
  }

  const ctx: LevelUpContext = useMemo(
    () => ({ character, classes, className: selectedClass, allSpells, enabledSources }),
    [character, classes, selectedClass, allSpells, enabledSources],
  );
  const sections = useMemo(() => levelUpSections(ctx, picks), [ctx, picks]);
  // A section whose every option is a spell (class spells, Magic Initiate, a cantrip swap) picks through SpellBrowser.
  const spellByName = useMemo(() => new Map(allSpells.map(s => [s.name, s])), [allSpells]);
  const spellsOf = (section: PickSection): Spell[] | null =>
    section.options.length > 0 && section.options.every(o => spellByName.has(o.name)) ? section.options.map(o => spellByName.get(o.name)!) : null;
  // A page's sections as rendered: spell sections learned under one spellSource share a browser (cantrips with spells, as in creation).
  function pageBlocks(secs: PickSection[]): PickSection[][] {
    const blocks: PickSection[][] = [];
    for (const s of secs) {
      const mate = s.spellSource && spellsOf(s) ? blocks.find(b => b[0]!.spellSource === s.spellSource && spellsOf(b[0]!)) : undefined;
      if (mate) mate.push(s);
      else blocks.push([s]);
    }
    return blocks;
  }
  const blockTitle = (b: PickSection[]) => b.length < 2 ? b[0]!.title : b[0]!.spellSource === selectedClass ? "Spells" : `${b[0]!.spellSource} Spells`;
  /** Learns a spell into the first of the block's sections that offers it and has room; unlearns it from whichever holds it. */
  function toggleSpell(block: PickSection[], spell: Spell) {
    const owner = block.find(s => picks[s.id]?.includes(spell.name)) ?? block.find(s => roomFor(s, spell));
    if (owner) toggle(owner, spell.name);
  }
  const roomFor = (s: PickSection, spell: Spell) =>
    s.options.some(o => o.name === spell.name) && (picks[s.id]?.length ?? 0) < s.count; // full pools dim and ignore clicks, as in creation
  const complete = levelUpComplete(sections, picks);
  const pages = choicePages(sections);
  const last = pages.length + 1; // 0 is the overview, last the review
  const at = Math.min(step, last); // a changed pick (subclass) can shorten the journey
  const page = pages[at - 1];
  const pageDone = !page || levelUpComplete(page.sections, picks);
  const canSkip = !!page && page.sections.every(s => s.optional && !picks[s.id]?.length);
  const stepTitles = ["Overview", ...pages.map(p => blockTitle(pageBlocks(p.sections)[0]!).replace(OPTIONAL_SUFFIX, "")), "Confirm"];
  function go(to: number) {
    setStep(to);
    setReached(r => Math.max(r, to));
  }

  function toggle(section: PickSection, name: string) {
    const current = picks[section.id] ?? [];
    const next = section.count === 1
      ? (current[0] === name ? [] : [name]) // clicking the pick again clears it
      : current.includes(name) ? current.filter(n => n !== name) : current.length < section.count ? [...current, name] : current;
    const nextPicks = { ...picks, [section.id]: next };
    setPicks(prune(levelUpSections(ctx, nextPicks), nextPicks));
  }

  async function confirm() {
    setSubmitting(true);
    setRefusal(await onConfirm(selectedClass, picks));
    setSubmitting(false);
  }
  const changes = applyLevelUp(ctx, picks);
  const summary = { character, classes, selectedClass, fromLevel, toLevel, currentMaxHp, conMod, levelUpHpMode, changes };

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

        <ol className="level-up-rail">
          {/* Fixed-width steps with a flexing bar between each pair: the bars take the spare room evenly (space-between). */}
          {stepTitles.map((title, i) => [
            i > 0 && <li key={`bar:${i}`} className={`level-up-rail-bar${i <= at ? " level-up-rail-bar--filled" : ""}`} aria-hidden="true" />,
            <li key={`${i}:${title}`} className="level-up-rail-step">
              <Tooltip as="button"
                type="button"
                text={i > reached && !(i === at + 1 && pageDone) ? `${title}\nFinish the pages before this one first.` : title}
                className={`level-up-step${i === at ? " level-up-step--current" : i <= reached ? " level-up-step--done" : ""}`}
                disabled={i > reached && !(i === at + 1 && pageDone)}
                onClick={() => go(i)}
              >
                <span className="level-up-step-num">{i + 1}</span>
                <span className="level-up-step-title">{title}</span>
              </Tooltip>
            </li>,
          ])}
        </ol>

        <div className="sheet-content level-up-content">
          {at === 0 && <LevelUpOverview {...summary} freeMulticlass={freeMulticlass} onClassChange={handleClassChange} />}

          {page && pageBlocks(page.sections).map(([section, ...rest]) => section && (
            <div key={section.id} className="level-up-section">
              {section.kind === ABILITIES_ID ? (
                <AbilityIncrease
                  section={section}
                  stats={character.stats}
                  picked={picks[section.id] ?? []}
                  onChange={next => setPicks(prev => ({ ...prev, [section.id]: next }))}
                />
              ) : allSpells.length === 0 ? (
                <p className="level-up-hp-total">{spellsFailed ? "Couldn't load the spell list. Close and reopen Level Up." : "Loading spells…"}</p>
              ) : section.options.length === 0 ? (
                <>
                  <p className="level-up-section-title">{section.title}</p>
                  <p className="level-up-hp-total">Nothing left to choose here.</p>
                </>
              ) : spellsOf(section) ? (() => {
                const block = [section, ...rest];
                const spells = [...new Map(block.flatMap(b => spellsOf(b)!).map(sp => [sp.name, sp])).values()];
                return (
                <div className="spells-tab">
                  <SpellBrowser
                    title={blockTitle(block)}
                    spells={spells}
                    picked={block.flatMap(b => picks[b.id] ?? [])}
                    onToggle={spell => toggleSpell(block, spell)}
                    isDimmed={spell => !block.some(b => roomFor(b, spell))}
                    counts={block.map(b => {
                      const n = picks[b.id]?.length ?? 0;
                      const cantrips = spellsOf(b)!.every(sp => sp.level === 0);
                      return (
                        <span key={b.id} className={`spells-count${n >= b.count ? " spells-count--full" : ""}`}>
                          {n}/{b.count} {cantrips ? "cantrips" : "spells"}
                        </span>
                      );
                    })}
                  />
                </div>
                );
              })() : (
                <ChoicePicker
                  title={section.title}
                  options={section.options}
                  selected={picks[section.id] ?? []}
                  {...(section.count > 1 ? { max: section.count } : {})}
                  onToggle={name => toggle(section, name)}
                  grid={section.options.length > GRID_MIN}
                  {...(section.id === "subclass" ? { tileIcon: <ClassIcon cls={selectedClass} /> } : {})}
                />
              )}
            </div>
          ))}

          {at === last && <LevelUpReview {...summary} pages={pages} picks={picks} onGoTo={go} />}
        </div>

        <div className="level-up-actions">
          {refusal && <p className="modal-error">{refusal}</p>}
          <Button variant="ghost" className="sheet-rest-btn" onClick={() => (at === 0 ? onClose() : go(at - 1))}>
            {at === 0 ? "Cancel" : "Back"}
          </Button>
          {at < last ? (
            <Tooltip as={Button} text={pageDone ? undefined : "Make this page's choices first"}
              variant="ghost"
              className={`sheet-levelup-btn${pageDone ? " sheet-levelup-btn--ready" : ""}`}
              disabled={!pageDone}
              onClick={() => go(at + 1)}
            >
              {canSkip ? "Skip" : "Next"}
            </Tooltip>
          ) : (
          <Tooltip as={Button} text={complete ? undefined : "Finish every page first"}
            variant="ghost"
            className={`sheet-levelup-btn${complete ? " sheet-levelup-btn--ready" : ""}`}
            disabled={!complete || submitting}
            onClick={() => void confirm()}
          >
            {submitting ? "Levelling up…" : "Confirm"}
          </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Every score listed, with +1 steppers on the ones this feat raises: ASI takes two (the same one twice is +2), a half-feat
 * one. Scores cap at the feat's limit.
 */
function AbilityIncrease({ section, stats, picked, onChange }: {
  section: PickSection;
  stats: Character["stats"];
  picked: string[];
  onChange: (next: string[]) => void;
}) {
  const left = section.count - picked.length;
  const cap = section.cap ?? 20;
  const offered = new Set(section.options.map(o => o.name));
  // One pip per point up to the cap (20, or 30 for an Epic Boon): blue for the score, gold for this level's increase.
  const pips = (score: number, bump: number) => (
    <Tooltip as="span" className="level-up-asi-pips" aria-hidden="true"
      text={bump ? `${score} → ${score + bump} (${signed(statMod(score + bump))})` : `${score} (${signed(statMod(score))}) of ${cap}`}>
      {Array.from({ length: Math.max(20, cap) }, (_, i) => (
        <span key={i} className={`level-up-asi-pip${i < score ? " level-up-asi-pip--on" : i < score + bump ? " level-up-asi-pip--new" : ""}`} />
      ))}
    </Tooltip>
  );
  return (
    <>
      <div className="level-up-asi-header">
        <p className="level-up-section-title">{section.title}</p>
        <Tooltip as="span" className={`level-up-asi-left${left === 0 ? " level-up-asi-left--done" : ""}`} text={left === 0 ? undefined : "Spend every point to continue"}>
          {left === 0 ? "All points spent" : `${left} point${left === 1 ? "" : "s"} left`}
        </Tooltip>
      </div>
      <div className="level-up-asi-list">
        {(Object.keys(ABILITY_LABEL) as AbilityKey[]).map(key => {
          const bump = picked.filter(p => p === key).length;
          const score = stats[key];
          const atCap = score + bump >= cap;
          if (!offered.has(key)) {
            return (
              <div key={key} className="level-up-asi-row level-up-asi-row--off">
                <span className="level-up-asi-name">{ABILITY_NAMES[key]}<span className="level-up-asi-abbr">{ABILITY_LABEL[key]}</span></span>
                <span className="level-up-asi-score">{score}<span className="level-up-asi-mod">{signed(statMod(score))}</span></span>
                {pips(score, 0)}
                <span className="level-up-asi-note">Not raised by this feat</span>
              </div>
            );
          }
          return (
            <div key={key} className={`level-up-asi-row${bump > 0 ? " level-up-asi-row--raised" : ""}`}>
              <span className="level-up-asi-name">{ABILITY_NAMES[key]}<span className="level-up-asi-abbr">{ABILITY_LABEL[key]}</span></span>
              <span className="level-up-asi-score">
                {score}<span className="level-up-asi-mod">{signed(statMod(score))}</span>
                {bump > 0 && <>
                  <span className="level-up-asi-arrow">→</span>
                  <strong>{score + bump}</strong><span className="level-up-asi-mod">{signed(statMod(score + bump))}</span>
                </>}
              </span>
              {pips(score, bump)}
              <span className="level-up-asi-stepper">
                <button type="button" className="level-up-asi-btn" aria-label={`Lower ${ABILITY_NAMES[key]}`} disabled={bump === 0}
                  onClick={() => onChange(picked.filter((_, i) => i !== picked.indexOf(key)))}>−</button>
                <span className="level-up-asi-bump">{bump > 0 ? `+${bump}` : "0"}</span>
                <Tooltip as="button" type="button" className="level-up-asi-btn" aria-label={`Raise ${ABILITY_NAMES[key]}`}
                  text={atCap ? `Can't go above ${cap}` : undefined}
                  disabled={left === 0 || atCap}
                  onClick={() => onChange([...picked, key])}>+</Tooltip>
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
