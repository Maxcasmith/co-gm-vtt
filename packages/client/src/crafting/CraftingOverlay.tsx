// The Crafting overlay (Space F / the palette): every recipe this hero could take up (shared rules/crafting.ts) by tab,
// with its tool, supplies and hours, and Prepare greyed out with the reason when they can't. Prepared projects sit below
// with their progress; supplies are bought in a shop of the right trade (the shop overlay's Crafting projects tab), and
// the hours come from rests and downtime.
import { useEffect, useMemo, useState } from 'react';
import type { Character, CraftTab, ItemDesign, Recipe, Spell } from 'shared';
import { baseRecipes, craftBlocker, scrollRecipe } from 'shared';
import { on, dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { API } from '../characterSheet/helpers.tsx';
import { ProjectList } from './ProjectList.tsx';
import { EMPTY_DESIGN, MagicItemBuilder } from './MagicItemBuilder.tsx';

type Tab = CraftTab | 'magic';
const TABS: { key: Tab; label: string }[] = [{ key: 'equipment', label: 'Equipment' }, { key: 'consumables', label: 'Consumables' }, { key: 'scrolls', label: 'Scrolls' }, { key: 'magic', label: 'Magic Items' }];
const BASE = baseRecipes();
const gp = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} gp`;

export default function CraftingOverlay({ character }: { character: Character }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('equipment');
  // The magic item being built — kept while the overlay is shut, so closing it loses nothing.
  const [draft, setDraft] = useState<ItemDesign>(EMPTY_DESIGN);
  const [search, setSearch] = useState('');
  const [spells, setSpells] = useState<Spell[]>([]);
  useEffect(() => on('vtt:crafting:toggle', () => setOpen(o => !o)), []);
  useEffect(() => {
    if (!open || spells.length) return;
    fetch(`${API}/api/spells`).then(r => r.json()).then((all: Spell[]) => setSpells(all)).catch(() => { });
  }, [open, spells.length]);

  // Scrolls: one recipe per spell the hero has prepared (castable now).
  const recipes = useMemo((): Recipe[] => {
    if (tab !== 'scrolls') return BASE.filter(r => r.tab === tab);
    const mine = new Set(character.spells ?? []);
    return spells.filter(s => mine.has(s.name)).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)).map(scrollRecipe);
  }, [tab, spells, character.spells]);
  const q = search.trim().toLowerCase();
  const shown = q ? recipes.filter(r => r.name.toLowerCase().includes(q) || r.tool.toLowerCase().includes(q)) : recipes;

  if (!open) return null;
  return (
    <div className="shop-ov-scrim" role="dialog" aria-modal="true" aria-label="Crafting">
      <div className="shop-ov-panel">
        <header className="shop-ov-header">
          <div>
            <h2 className="shop-ov-title">Crafting</h2>
            <p className="shop-ov-sub">Prepare a project, buy its supplies at the shop named, then work on it during rests and downtime</p>
          </div>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={() => setOpen(false)} aria-label="Close">×</Button>
        </header>
        {/* The character sheet's tabs (styles/character-sheet-overlay.css). */}
        <nav className="sheet-tabs craft-tabbar" aria-label="Crafting sections">
          {TABS.map(t => <Button key={t.key} variant="ghost" className={`sheet-tab${tab === t.key ? ' sheet-tab--active' : ''}`} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Button>)}
        </nav>
        {tab !== 'magic' && (
          <div className="craft-toolbar">
            <input className="craft-search" type="search" placeholder="Search by name or tool" aria-label="Search recipes" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        )}
        {tab === 'magic' && <MagicItemBuilder character={character} design={draft} setDesign={setDraft} spells={spells} />}
        {tab !== 'magic' && <ul className="craft-list">
          {shown.length === 0 && <li className="craft-empty">{tab === 'scrolls' ? 'No prepared spells to scribe.' : 'Nothing matches.'}</li>}
          {shown.map(r => {
            const blocked = craftBlocker(character, r);
            return (
              <li key={r.id} className="craft-row">
                <span className="craft-name">{r.name}</span>
                <span className="craft-meta">{r.tool}{r.spell ? ' · Arcana' : ''}</span>
                <span className="craft-meta">{gp(r.costGp)} supplies · {r.hours}h · {r.trades.join(' / ')}</span>
                <Button size="sm" variant="ghost" disabled={!!blocked} title={blocked ?? undefined}
                  onClick={() => dispatch('vtt:craft:prepare', { characterId: character.id, recipeId: r.id, ...(r.spell ? { spell: r.spell } : {}) })}>
                  Prepare
                </Button>
                {blocked && <span className="craft-why">{blocked}</span>}
              </li>
            );
          })}
        </ul>}
        {tab !== 'magic' && <ProjectList character={character} />}
      </div>
    </div>
  );
}
