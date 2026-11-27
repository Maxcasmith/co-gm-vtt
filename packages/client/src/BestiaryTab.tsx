import { useEffect, useState } from 'react';
import { Button } from './components/Button/Button.tsx';
import CreatureDetailModal from './CreatureDetailModal.tsx';
import type { CreatureDetail as BestiaryCreature } from './CreatureDetailModal.tsx';
import { CREATURE_SIZES, CREATURE_TYPES, GENRE_SETTINGS, GENRE_TONES } from 'shared';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;

// One chip row per catalogue axis. Chips within a row OR together, rows AND together, and an empty
// row doesn't filter. `order` is the rulebook order chips appear in (Tiny before Gargantuan).
const FILTERS = [
  { key: 'setting', label: 'Time', order: GENRE_SETTINGS },
  { key: 'tone', label: 'Genre', order: GENRE_TONES },
  { key: 'creatureType', label: 'Type', order: CREATURE_TYPES },
  { key: 'size', label: 'Size', order: CREATURE_SIZES },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];
type Filters = Record<FilterKey, ReadonlySet<string>>;
const NO_FILTERS: Filters = { setting: new Set(), tone: new Set(), creatureType: new Set(), size: new Set() };

function matches(c: BestiaryCreature, filters: Filters): boolean {
  return FILTERS.every(({ key }) => filters[key].size === 0 || filters[key].has(c[key] ?? ''));
}

interface UsageRef {
  kind: 'campaign' | 'saved-adventure';
  id: string;
  name: string;
}

interface BestiaryTabProps {
  adminToken: string;
}

export default function BestiaryTab({ adminToken }: BestiaryTabProps) {
  const [creatures, setCreatures] = useState<BestiaryCreature[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<BestiaryCreature | null>(null);
  const [deleteError, setDeleteError] = useState<Record<string, string>>({});
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);

  useEffect(() => {
    fetch(`${API}/api/creatures/manifest`)
      .then(r => r.json())
      .then((data: BestiaryCreature[]) => setCreatures(data))
      .catch(() => {});
  }, []);

  async function deleteCreature(slug: string, name: string) {
    if (!window.confirm(`Permanently delete the "${name}" template (portrait and stats)? This cannot be undone.`)) return;
    setDeleteError(f => { const n = { ...f }; delete n[slug]; return n; });
    const r = await fetch(`${API}/api/admin/creatures/${slug}`, {
      method: 'DELETE',
      headers: { ...adminTokenHeader(adminToken) },
    });
    if (r.ok) {
      setCreatures(cs => cs.filter(c => c.slug !== slug));
      setSelected(null);
    } else {
      const data = await r.json().catch(() => ({})) as { usage?: UsageRef[] };
      const where = data.usage?.map(u => `${u.kind === 'campaign' ? 'campaign' : 'saved adventure'} "${u.name}"`).join(', ');
      setDeleteError(f => ({ ...f, [slug]: where ? `Still used in ${where}` : 'Failed to delete' }));
    }
  }

  function selectCreature(c: BestiaryCreature) {
    setDeleteError(f => { const n = { ...f }; delete n[c.slug]; return n; });
    setSelected(c);
  }

  function toggleFilter(key: FilterKey, value: string) {
    setFilters(prev => {
      const next = new Set(prev[key]);
      if (next.has(value)) next.delete(value); else next.add(value);
      return { ...prev, [key]: next };
    });
  }

  function toggle(type: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type); else next.add(type);
      return next;
    });
  }

  if (creatures.length === 0) {
    return <div className="admin-table-card"><p className="admin-empty">No creatures encountered yet.</p></div>;
  }

  // Grouped by creature type — the catalogue's first layer.
  const groups = new Map<string, BestiaryCreature[]>();
  for (const c of creatures.filter(c => matches(c, filters))) {
    const type = c.creatureType ?? 'Unknown';
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type)!.push(c);
  }
  const types = [...groups.keys()].sort();

  return (
    <div className="tiles-accordion">
      <div className="bestiary-filters">
        {FILTERS.map(({ key, label, order }) => {
          // Only values some template actually has — no dead chips for an empty genre.
          const present = order.filter(v => creatures.some(c => c[key] === v));
          return (
            <div key={key} className="bestiary-filter-row" role="group" aria-label={`Filter by ${label}`}>
              <span className="bestiary-filter-label">{label}</span>
              {present.map(value => (
                <Button key={value} variant="outline" size="sm" className="bestiary-filter-chip" aria-pressed={filters[key].has(value)} onClick={() => toggleFilter(key, value)}>
                  {value}
                </Button>
              ))}
            </div>
          );
        })}
      </div>
      {types.length === 0 && <p className="admin-empty">No creatures match these filters.</p>}
      {types.map(type => {
        const isOpen = expanded.has(type);
        const group = groups.get(type)!;
        return (
          <div key={type} className="tiles-accordion-item">
            <div className="tiles-accordion-header">
              <Button variant="ghost" className="tiles-accordion-toggle" onClick={() => toggle(type)} aria-expanded={isOpen}>
                <span className="tiles-accordion-caret">{isOpen ? '▾' : '▸'}</span>
                <span className="tiles-accordion-name">{type}</span>
                <span className="admin-module-counts">{group.length} creature{group.length === 1 ? '' : 's'}</span>
              </Button>
            </div>
            {isOpen && (
              <div className="tiles-accordion-body">
                <div className="admin-gallery-grid">
                  {group.map(c => (
                    <Button key={c.slug} variant="ghost" className="admin-gallery-card admin-gallery-card-button" onClick={() => selectCreature(c)}>
                      {c.portraitSrc ? (
                        <Tooltip text={c.name}><img src={`${API}${c.portraitSrc}`} alt={c.name} className="admin-gallery-img" /></Tooltip>
                      ) : (
                        <Tooltip as="div" text={c.name} className="admin-gallery-img admin-gallery-img--placeholder" aria-label={c.name}>{c.name[0]}</Tooltip>
                      )}
                      <span className="admin-gallery-label">{c.name} · {c.size} · {c.setting}/{c.tone}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
      <CreatureDetailModal
        creature={selected}
        onClose={() => setSelected(null)}
        onDelete={() => { if (selected) void deleteCreature(selected.slug, selected.name); }}
        deleteError={selected ? deleteError[selected.slug] : undefined}
      />
    </div>
  );
}
