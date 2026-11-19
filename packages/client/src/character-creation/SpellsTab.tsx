import { useEffect, useState, useMemo } from 'react';
import { CLASS_FEATURES, PACT_OF_THE_TOME, actionCostFromCastingTime, offSheetSpells, spellEnabled } from "shared";
import { useAppMeta } from '../AppMetaContext.tsx';
import type { Spell } from 'shared';
import { useCharacter } from './CharacterContext.tsx';
import HelpBlock, { HelpText } from './HelpBlock.tsx';
import { CLASS_SPELL_ADVICE, LINEAGE_SPELL_ADVICE, MAGIC_INITIATE_ADVICE } from './classLore.ts';
import TileGrid from './TileGrid.tsx';
import { baseLevel, spellDamageLines, spellDamageTiers } from './spellDamage.ts';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import { AVG_TIP, RANGE_PILL_TIP, RITUAL_TIP, VALUE_TIPS, VALUE_TITLES, castTimeTip, componentsTip, durationTip, levelTip, rangeTip, schoolTip } from './spellGlossary.ts';
import { DamageTypeIcon } from '../characterSheet/DamageTypeIcon.tsx';
import { CLASS_SPELL_ALLOWANCE, FEAT_SPELL_GRANTS, BACKGROUND_FEAT, speciesSpellGrant } from './srd.ts';

const API = `http://${window.location.hostname}:3001`;

const LEVEL_LABELS: Record<number, string> = {
  0: 'Cantrip', 1: '1st', 2: '2nd', 3: '3rd', 4: '4th',
  5: '5th', 6: '6th', 7: '7th', 8: '8th', 9: '9th',
};

/** Casting-time kinds, in key order. Anything that isn't an action, bonus action or reaction (1 Min., 1 Hour…) is "timed". */
const CAST_KINDS = [
  { key: 'action', label: 'Action' },
  { key: 'bonusAction', label: 'Bonus' },
  { key: 'reaction', label: 'Reaction' },
  { key: 'timed', label: 'Timed' },
] as const;

const castKind = (spell: Spell): string => actionCostFromCastingTime(spell.castingTime) ?? 'timed';

type SpellSourceInputs = Pick<ReturnType<typeof useCharacter>, 'characterClass' | 'background' | 'species' | 'subspecies' | 'speciesOriginFeat' | 'invocations' | 'learnedSpells'>;

/** learnedSpells minus every pick whose source the character no longer has — an old class, a
 * background's or Versatile's old Magic Initiate, a lineage, an invocation. Call it with the new
 * choice applied whenever any of those changes (same pattern as SkillPicker's pruneSkills). */
export function pruneSpells(c: SpellSourceInputs): Record<string, string> {
  const valid = new Set<string | undefined>([
    c.characterClass,
    c.background ? BACKGROUND_FEAT[c.background] : undefined,
    c.species === 'Human' ? c.speciesOriginFeat : undefined,
    speciesSpellGrant(c.species, c.subspecies)?.label,
    ...c.invocations,
  ]);
  return Object.fromEntries(Object.entries(c.learnedSpells).filter(([, src]) => valid.has(src)));
}

export default function SpellsTab() {
  const c = useCharacter();
  const { enabledSources } = useAppMeta();

  const isSpellcaster = c.characterClass
    ? (CLASS_FEATURES[c.characterClass] ?? []).some(f => f.name === 'Spellcasting' || f.name === 'Pact Magic')
    : false;

  const allowance = CLASS_SPELL_ALLOWANCE[c.characterClass] ?? null;

  // Every character's Background grants a fixed Origin feat; a Human additionally gets one of
  // their own choice (Versatile). Either or both can be a Magic Initiate variant, and each is
  // tracked as an independent pool (own cantrip/spell cap, own label) so they never merge.
  const bgFeatName = c.background ? BACKGROUND_FEAT[c.background] : undefined;
  const featSourceNames = [...new Set([bgFeatName, c.species === 'Human' ? c.speciesOriginFeat : undefined])]
    .filter((name): name is string => !!name && name in FEAT_SPELL_GRANTS);
  const featSources = featSourceNames.map(name => ({ name, grant: FEAT_SPELL_GRANTS[name]! }));

  // Species/lineage cantrips (High Elf, Tiefling, ...) — a third independent pool, labelled by
  // lineage. Fixed-spell lineages only accept their own defaults; High Elf takes any Wizard cantrip.
  const lineage = speciesSpellGrant(c.species, c.subspecies);
  function lineageEligible(spell: Spell): boolean {
    if (!lineage || spell.level !== 0) return false;
    return lineage.forClass ? spell.classes.includes(lineage.forClass) : lineage.cantrips.includes(spell.name);
  }

  // Pact of the Tome — a fourth pool: any class's cantrips, and level 1 spells with the Ritual tag.
  const tome = c.invocations.includes(PACT_OF_THE_TOME.label);
  function tomeEligible(spell: Spell): boolean {
    return tome && (spell.level === 0 || (spell.level === 1 && spell.isRitual));
  }

  // A spell only reachable through a feat's class or a lineage (not also on the character's own
  // class list) can never draw from the class pool. Used for the "foreign spell" badge in the
  // browser; the actual pool a *learned* spell drew from is its recorded source.
  function featOnlySource(spell: Spell): string | undefined {
    if (spell.classes.includes(c.characterClass)) return undefined;
    return featSources.find(fs => spell.classes.includes(fs.grant.forClass))?.name ?? (lineageEligible(spell) ? lineage!.label : undefined)
      ?? (tomeEligible(spell) ? PACT_OF_THE_TOME.label : undefined);
  }

  // Thaumaturge (Divine Order) and Magician (Primal Order) each know one cantrip beyond the
  // class's normal allowance — see ClassFeaturesTab/effectiveWeaponProfs' sibling note in shared.
  const orderCantripBonus =
    (c.characterClass === 'Cleric' && c.classOrder === 'Thaumaturge') ||
    (c.characterClass === 'Druid' && c.classOrder === 'Magician') ? 1 : 0;
  const maxCantrips = (allowance?.cantrips ?? 0) + orderCantripBonus;
  const maxSpells   = allowance?.spells  ?? 0;

  const [allSpells, setAllSpells] = useState<Spell[]>([]);
  const [loading, setLoading]    = useState(false);
  const [filterLevel, setFilterLevel]   = useState<string>('all');
  const [filterSchool, setFilterSchool] = useState<string>('all');
  const [filterRitual, setFilterRitual] = useState<string>('all');
  const [filterCasting, setFilterCasting] = useState<string>('all');
  const [search,setSearch]             = useState('');
  const [selected, setSelected]         = useState<Spell | null>(null);
  // Locked: hovering other spells leaves the details alone. Double-click a tile (or the lock button) to pin / release.
  const [locked, setLocked]             = useState(false);

  // Character creation is always level 1 — only cantrips and 1st-level spells are learnable. A
  // lineage's fixed cantrips can sit on any class list, so fetch by level and keep whatever some
  // pool (class, feat, lineage) could learn.
  useEffect(() => {
    if (!c.characterClass && featSources.length === 0 && !lineage) return;
    setLoading(true);
    fetch(`${API}/api/spells?level=0&level=1`)
      .then(r => r.json())
      // Favored Enemy's Hunter's Mark is always prepared through the feature — never one of the picks.
      .then((data: Spell[]) => setAllSpells(data.filter(s => spellEnabled(s, enabledSources) && !offSheetSpells({ class: c.characterClass, level: 1 }).includes(s.name) && (
        s.classes.includes(c.characterClass) || featSources.some(fs => s.classes.includes(fs.grant.forClass)) || lineageEligible(s) || tomeEligible(s)))))
      .catch(() => setAllSpells([]))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.characterClass, featSourceNames.join(','), lineage?.label, tome, enabledSources]);

  const schools = useMemo(() => [...new Set(allSpells.map(s => s.school))].sort(), [allSpells]);

  const filtered = useMemo(() => {
    let list = allSpells;
    if (filterLevel !== 'all') list = list.filter(s => String(s.level) === filterLevel);
    if (filterSchool !== 'all') list = list.filter(s => s.school === filterSchool);
    if (filterRitual === 'ritual') list = list.filter(s => s.isRitual);
    if (filterRitual === 'non-ritual') list = list.filter(s => !s.isRitual);
    if (filterCasting !== 'all') list = list.filter(s => castKind(s) === filterCasting);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(s => s.name.toLowerCase().includes(q));
    }
    return list;
  }, [allSpells, filterLevel, filterSchool, filterRitual, filterCasting, search]);

  const learnedSet = new Set(Object.keys(c.learnedSpells));

  function countBySource(level0: boolean, source: string): number {
    return Object.entries(c.learnedSpells).filter(([name, src]) => {
      if (src !== source) return false;
      const s = allSpells.find(sp => sp.name === name && (level0 ? sp.level === 0 : sp.level > 0));
      return !!s;
    }).length;
  }
  const learnedCantrips     = countBySource(true, c.characterClass);
  const learnedSpellCount   = countBySource(false, c.characterClass);
  const learnedLineageCantrips = lineage ? countBySource(true, lineage.label) : 0;
  const learnedTomeCantrips = countBySource(true, PACT_OF_THE_TOME.label);
  const learnedTomeSpells   = countBySource(false, PACT_OF_THE_TOME.label);

  // A same-class Magic Initiate merges its spell list with the class's own, so most spells are
  // eligible for either pool. Class slots fill first; once those are full, eligible spells spill
  // into a feat's own slots instead of being blocked outright.
  function classSlot(spell: Spell): boolean {
    const isCantrip = spell.level === 0;
    return spell.classes.includes(c.characterClass) &&
      (isCantrip ? learnedCantrips < maxCantrips : learnedSpellCount < maxSpells);
  }
  function featSlotSource(spell: Spell): string | undefined {
    const isCantrip = spell.level === 0;
    return featSources.find(fs => {
      if (!spell.classes.includes(fs.grant.forClass)) return false;
      const learned = countBySource(isCantrip, fs.name);
      return isCantrip ? learned < fs.grant.cantrips : learned < fs.grant.spells;
    })?.name;
  }

  function lineageSlot(spell: Spell): string | undefined {
    return lineage && lineageEligible(spell) && learnedLineageCantrips < lineage.cantrips.length ? lineage.label : undefined;
  }

  function tomeSlot(spell: Spell): string | undefined {
    if (!tomeEligible(spell)) return undefined;
    const open = spell.level === 0 ? learnedTomeCantrips < PACT_OF_THE_TOME.cantrips : learnedTomeSpells < PACT_OF_THE_TOME.spells;
    return open ? PACT_OF_THE_TOME.label : undefined;
  }

  function limitReached(spell: Spell): boolean {
    return !classSlot(spell) && !featSlotSource(spell) && !lineageSlot(spell) && !tomeSlot(spell);
  }

  function toggleLearn(spell: Spell) {
    if (learnedSet.has(spell.name)) {
      const next = { ...c.learnedSpells };
      delete next[spell.name];
      c.set('learnedSpells', next);
    } else {
      const source = classSlot(spell) ? c.characterClass : featSlotSource(spell) ?? lineageSlot(spell) ?? tomeSlot(spell);
      if (!source) return;
      c.set('learnedSpells', { ...c.learnedSpells, [spell.name]: source });
    }
  }

  if (!isSpellcaster && featSources.length === 0 && !lineage) {
    return (
      <div className="spells-placeholder">
        <p className="spells-placeholder-title">No Spellcasting</p>
        <p className="spells-placeholder-body">
          {c.characterClass
            ? `${c.characterClass}s do not have the ability to cast spells.`
            : 'Select a class to see spellcasting information.'}
        </p>
      </div>
    );
  }

  // One helper block: the class's own advice wins; Magic Initiate (feat) only speaks for a class that doesn't cast.
  const advice = isSpellcaster ? CLASS_SPELL_ADVICE[c.characterClass]
    : featSources.length > 0 ? MAGIC_INITIATE_ADVICE : LINEAGE_SPELL_ADVICE;
  const adviceTitle = isSpellcaster ? `Choosing Spells as a ${c.characterClass}` : featSources.length > 0 ? 'Choosing Spells with Magic Initiate' : 'Choosing Cantrips';

  return (
    <div className="spells-tab">
      {advice && <HelpBlock title={adviceTitle}><HelpText lines={advice} /></HelpBlock>}

      {/* ── Spell tiles: selecting a tile learns it, deselecting forgets it ── */}
        <section className="spells-section">
          <div className="spells-section-header">
            <h3 className="spells-section-title">Spells</h3>
            <span className="spells-section-counts">
              {maxCantrips > 0 && <span className={learnedCantrips >= maxCantrips ? 'spells-count spells-count--full' : 'spells-count'}>{learnedCantrips}/{maxCantrips} cantrips</span>}
              {maxSpells > 0   && <span className={learnedSpellCount >= maxSpells ? 'spells-count spells-count--full' : 'spells-count'}>{learnedSpellCount}/{maxSpells} spells</span>}
              {featSources.flatMap(fs => {
                const learnedFeatCantrips = countBySource(true, fs.name);
                const learnedFeatSpells   = countBySource(false, fs.name);
                return [
                  fs.grant.cantrips > 0 && <span key={`${fs.name}-c`} className={learnedFeatCantrips >= fs.grant.cantrips ? 'spells-count spells-count--full' : 'spells-count'}>{learnedFeatCantrips}/{fs.grant.cantrips} {fs.name} cantrips</span>,
                  fs.grant.spells > 0   && <span key={`${fs.name}-s`} className={learnedFeatSpells >= fs.grant.spells ? 'spells-count spells-count--full' : 'spells-count'}>{learnedFeatSpells}/{fs.grant.spells} {fs.name} spells</span>,
                ];
              })}
              {tome && <span className={learnedTomeCantrips >= PACT_OF_THE_TOME.cantrips ? 'spells-count spells-count--full' : 'spells-count'}>{learnedTomeCantrips}/{PACT_OF_THE_TOME.cantrips} {PACT_OF_THE_TOME.label} cantrips</span>}
              {tome && <span className={learnedTomeSpells >= PACT_OF_THE_TOME.spells ? 'spells-count spells-count--full' : 'spells-count'}>{learnedTomeSpells}/{PACT_OF_THE_TOME.spells} {PACT_OF_THE_TOME.label} rituals</span>}
              {lineage && <span className={learnedLineageCantrips >= lineage.cantrips.length ? 'spells-count spells-count--full' : 'spells-count'}>{learnedLineageCantrips}/{lineage.cantrips.length} {lineage.label} cantrips</span>}
            </span>
          </div>

          <div className="spells-filters">
            <input
              className="spells-search"
              placeholder="Search spells…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <select className="spells-filter-select" value={filterLevel} onChange={e => setFilterLevel(e.target.value)}>
              <option value="all">All Levels</option>
              {[0,1].map(l => (
                <option key={l} value={String(l)}>{LEVEL_LABELS[l]}</option>
              ))}
            </select>
            <select className="spells-filter-select" value={filterSchool} onChange={e => setFilterSchool(e.target.value)}>
              <option value="all">All Schools</option>
              {schools.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="spells-filter-select" value={filterRitual} onChange={e => setFilterRitual(e.target.value)}>
              <option value="all">Ritual: Any</option>
              <option value="ritual">Ritual Only</option>
              <option value="non-ritual">Non-Ritual</option>
            </select>
            <select className="spells-filter-select" value={filterCasting} onChange={e => setFilterCasting(e.target.value)}>
              <option value="all">Casting Time: Any</option>
              {CAST_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
          </div>

          {loading && <p className="spells-empty">Loading spells…</p>}
          {!loading && filtered.length === 0 && <p className="spells-empty">No spells match your filters.</p>}
          {!loading && filtered.length > 0 && (
            <div className="spells-tile-scroll">
              <TileGrid
                items={filtered.map(spell => {
                  const source = c.learnedSpells[spell.name] ?? featOnlySource(spell);
                  return {
                    id: spell.name,
                    name: spell.name,
                    accent: castKind(spell),
                    ...(locked && selected?.name === spell.name ? { badge: <LockIcon locked /> } : {}),
                    // A full pool doesn't block the click — the details still show on hover.
                    dimmed: !learnedSet.has(spell.name) && limitReached(spell),
                    meta: (
                      <span className="spells-tile-tags">
                        <span className="spells-tag">{spell.levelLabel}</span>
                        <span className="spells-tag">{spell.school}</span>
                        {source && source !== c.characterClass && <span className="spells-tag spells-tag--ritual">{source}</span>}
                        {spell.isRitual && <span className="spells-tag spells-tag--ritual">Ritual</span>}
                      </span>
                    ),
                  };
                })}
                selectedId={[...learnedSet]}
                onSelect={name => {
                  const spell = filtered.find(s => s.name === name);
                  if (spell) toggleLearn(spell);
                }}
                onHover={name => { if (!locked) setSelected(filtered.find(s => s.name === name) ?? null); }}
                onDoubleClick={name => {
                  // On the pinned spell it releases; on any other it moves the pin there.
                  const spell = filtered.find(s => s.name === name) ?? null;
                  setLocked(!(locked && selected?.name === name));
                  setSelected(spell);
                }}
              />
            </div>
          )}
        </section>

        {/* ── Section 3: Spell detail ── */}
        <section className="spells-section spells-detail-section">
          <div className="spells-section-header">
            <h3 className="spells-section-title">Spell Details</h3>
          </div>
          {!selected ? (
            <p className="spells-empty">Hover a spell to see its details — click it to learn it, click again to forget it.</p>
          ) : (
            <div className="spells-detail">
              <div className="spells-detail-header">
                <div className="spells-detail-title">
                  <span className="spells-detail-name">{selected.name}</span>
                  <span className="spells-detail-level">
                    <Tooltip text={levelTip(selected)} className="spells-tip">{selected.levelLabel}</Tooltip>
                    {' · '}<Tooltip text={schoolTip(selected.school)} className="spells-tip">{selected.school}</Tooltip>
                    {selected.isRitual && <>{' · '}<Tooltip text={RITUAL_TIP} className="spells-tip">Ritual</Tooltip></>}
                  </span>
                </div>
                <div className="spells-lock-group">
                  <span className="spells-lock-hint">Double click to {locked ? 'Unlock' : 'Lock'}</span>
                  <Tooltip as="button" className={`spells-lock${locked ? ' spells-lock--on' : ''}`} aria-pressed={locked}
                    text={locked ? 'Unlock\nDetails follow the pointer again.' : 'Lock\nKeep these details while you hover other spells.'}
                    onClick={() => setLocked(l => !l)}>
                    <LockIcon locked={locked} />
                    {locked ? 'Locked' : 'Lock'}
                  </Tooltip>
                </div>
              </div>
              <div className="spells-detail-col">
                <dl className="spells-detail-stats">
                  <Tooltip as="div" text={castTimeTip(selected.castingTime)}><dt>Casting Time</dt><dd><span className={`cast-pip cast-pip--${castKind(selected)}`} />{selected.castingTime}</dd></Tooltip>
                  <Tooltip as="div" text={rangeTip(selected.range)}><dt>Range</dt><dd>{selected.range}</dd></Tooltip>
                  <Tooltip as="div" text={componentsTip(selected.components)}><dt>Components</dt><dd>{selected.components}</dd></Tooltip>
                  <Tooltip as="div" text={durationTip(selected.duration)}><dt>Duration</dt><dd>{selected.duration}</dd></Tooltip>
                </dl>
                <SpellDamage key={selected.name} spell={selected} />
              </div>
              <div className="spells-detail-col">
                <p className="spells-detail-text">{selected.text}</p>
                {selected.atHigherLevels && (
                  <p className="spells-detail-higher"><em>At Higher Levels.</em> {selected.atHigherLevels}</p>
                )}
                <p className="spells-detail-source">Source: {selected.source}</p>
              </div>
            </div>
          )}
        </section>

    </div>
  );
}

/** Healing and temporary Hit Points have no damage type — their own icon key and label. */
const KIND_ICON = { heal: 'healing', tempHp: 'temphp' } as const;
const KIND_LABEL = { heal: 'Healing', tempHp: 'Temp HP' } as const;

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg className="spells-lock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="9" rx="2" fill={locked ? 'currentColor' : 'none'} />
      <path d={locked ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} />
    </svg>
  );
}

const fmtAvg = (n: number) => String(Math.round(n * 10) / 10);

/** The spell's damage rolls: coloured type icons, the dice, and the lowest–highest and average each can deal. Bookmarks switch the level it's read at. */
function SpellDamage({ spell }: { spell: Spell }) {
  const [level, setLevel] = useState(baseLevel(spell));
  const tiers = useMemo(() => spellDamageTiers(spell), [spell]);
  const lines = spellDamageLines(spell, level);
  if (lines.length === 0) return null;
  const counted = lines.filter(l => !l.extra && l.kind === 'damage'); // healing and Temp HP don't add to a damage total
  const marks = [baseLevel(spell), ...tiers];
  const what = spell.level === 0 ? 'Character level' : 'Cast with a slot of level';
  return (
    <div className="spells-dmg">
      <div className="spells-dmg-head">
        <span className="spells-dmg-title">
          {(['damage', 'heal', 'tempHp'] as const).filter(k => lines.some(l => l.kind === k)).map((k, i) => (
            <span key={k}>{i > 0 && ' · '}<Tooltip text={VALUE_TIPS[k]}>{VALUE_TITLES[k]}</Tooltip></span>
          ))}
        </span>
        {marks.length > 1 && (
          <div className="spells-dmg-marks" role="group" aria-label={what}>
            {marks.map(l => (
              <Tooltip key={l} as="button" text={`${what} ${l}`} aria-pressed={l === level}
                className={`spells-dmg-mark${l === level ? ' spells-dmg-mark--on' : ''}`} onClick={() => setLevel(l)}>{l}</Tooltip>
            ))}
          </div>
        )}
      </div>
      {lines.map((l, i) => (
        <div key={i} className="spells-dmg-row">
          <Tooltip text={l.kind === 'damage' ? l.types.join(' / ') : KIND_LABEL[l.kind]} className="spells-dmg-icons">
            {l.kind === 'damage'
              ? l.types.map(t => <DamageTypeIcon key={t} type={t} className={`spells-dmg-icon damage-tile--${t.toLowerCase()}`} />)
              : <DamageTypeIcon type={KIND_ICON[l.kind]} className={`spells-dmg-icon spells-dmg-icon--${KIND_ICON[l.kind]}`} />}
          </Tooltip>
          <span className="spells-dmg-dice">{l.dice}{l.plusMod && <span className="spells-dmg-mod">{l.dice ? ' + mod' : 'spell mod'}</span>}</span>
          <span className="spells-dmg-type">{l.kind !== 'damage' ? KIND_LABEL[l.kind] : l.types.length > 2 ? 'your choice of type' : l.types.join(' / ')}{l.note && <span className="spells-dmg-note"> · {l.note}</span>}</span>
          {l.max > 0 ? <Tooltip text={`${RANGE_PILL_TIP}
${AVG_TIP}`} className="spells-dmg-range">{l.min}–{l.max}<span className="spells-dmg-avg">avg {fmtAvg(l.avg)}</span></Tooltip> : <span />}
        </div>
      ))}
      {counted.length > 1 && (
        <div className="spells-dmg-row spells-dmg-total">
          <span className="spells-dmg-type">Total</span>
          <Tooltip text={`${RANGE_PILL_TIP}
${AVG_TIP}`} className="spells-dmg-range">{counted.reduce((n, l) => n + l.min, 0)}–{counted.reduce((n, l) => n + l.max, 0)}<span className="spells-dmg-avg">avg {fmtAvg(counted.reduce((n, l) => n + l.avg, 0))}</span></Tooltip>
        </div>
      )}
    </div>
  );
}
