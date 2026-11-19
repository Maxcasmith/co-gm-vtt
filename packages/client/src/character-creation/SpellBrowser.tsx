import { useMemo, useState, type ReactNode } from 'react';
import type { Spell } from 'shared';
import TileGrid from './TileGrid.tsx';
import { SpellDamage, SpellLevelLine, SpellStats, castKind } from './SpellDetailParts.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

const LEVEL_LABELS: Record<number, string> = {
  0: 'Cantrip', 1: '1st', 2: '2nd', 3: '3rd', 4: '4th',
  5: '5th', 6: '6th', 7: '7th', 8: '8th', 9: '9th',
};

/** Casting-time kinds, in key order. Keys match castKind (SpellDetailParts). */
const CAST_KINDS = [
  { key: 'action', label: 'Action' },
  { key: 'bonusAction', label: 'Bonus' },
  { key: 'reaction', label: 'Reaction' },
  { key: 'timed', label: 'Timed' },
] as const;

interface Props {
  title: string;
  spells: Spell[];
  picked: string[];
  onToggle: (spell: Spell) => void;
  /** Shown beside the title — the "1/2 cantrips" counters. */
  counts?: ReactNode;
  /** Muted (still hoverable) — the pool it would fill is full. */
  isDimmed?: (spell: Spell) => boolean;
  /** Extra tag on a tile (the feat or lineage a spell is learned through). */
  sourceTag?: (spell: Spell) => string | undefined;
  loading?: boolean;
}

/**
 * Filterable spell tiles plus the details panel (hover to preview, double-click to pin). Character creation's
 * Spells tab and the level-up spell pages both pick spells through it.
 */
export default function SpellBrowser({ title, spells, picked, onToggle, counts, isDimmed, sourceTag, loading }: Props) {
  const [filterLevel, setFilterLevel]   = useState<string>('all');
  const [filterSchool, setFilterSchool] = useState<string>('all');
  const [filterRitual, setFilterRitual] = useState<string>('all');
  const [filterCasting, setFilterCasting] = useState<string>('all');
  const [search,setSearch]             = useState('');
  const [selected, setSelected]         = useState<Spell | null>(null);
  // Locked: hovering other spells leaves the details alone. Double-click a tile (or the lock button) to pin / release.
  const [locked, setLocked]             = useState(false);

  const schools = useMemo(() => [...new Set(spells.map(s => s.school))].sort(), [spells]);
  const levels = useMemo(() => [...new Set(spells.map(s => s.level))].sort((a, b) => a - b), [spells]);

  const filtered = useMemo(() => {
    let list = spells;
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
  }, [spells, filterLevel, filterSchool, filterRitual, filterCasting, search]);

  const pickedSet = new Set(picked);

  return (
    <>
      {/* ── Spell tiles: selecting a tile learns it, deselecting forgets it ── */}
        <section className="spells-section">
          <div className="spells-section-header">
            <h3 className="spells-section-title">{title}</h3>
            {counts && <span className="spells-section-counts">{counts}</span>}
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
              {levels.map(l => (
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
                  const source = sourceTag?.(spell);
                  return {
                    id: spell.name,
                    name: spell.name,
                    accent: castKind(spell),
                    ...(locked && selected?.name === spell.name ? { badge: <LockIcon locked /> } : {}),
                    // A full pool doesn't block the click — the details still show on hover.
                    dimmed: !pickedSet.has(spell.name) && !!isDimmed?.(spell),
                    meta: (
                      <span className="spells-tile-tags">
                        <span className="spells-tag">{spell.levelLabel}</span>
                        <span className="spells-tag">{spell.school}</span>
                        {source && <span className="spells-tag spells-tag--ritual">{source}</span>}
                        {spell.isRitual && <span className="spells-tag spells-tag--ritual">Ritual</span>}
                      </span>
                    ),
                  };
                })}
                selectedId={picked}
                onSelect={name => {
                  const spell = filtered.find(s => s.name === name);
                  if (spell) onToggle(spell);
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
                  <SpellLevelLine spell={selected} />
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
                <SpellStats spell={selected} />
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
    </>
  );
}

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg className="spells-lock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="9" rx="2" fill={locked ? 'currentColor' : 'none'} />
      <path d={locked ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} />
    </svg>
  );
}
