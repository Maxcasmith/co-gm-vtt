// The Crafting overlay (Space F / the palette): every recipe this hero could take up (shared rules/crafting.ts) by tab,
// with its tool, supplies and hours, and Prepare greyed out with the reason when they can't. Prepared projects sit below
// with their progress; supplies are bought in a shop of the right trade (the shop overlay's Crafting projects tab), and
// the hours come from rests and downtime.
import { useEffect, useMemo, useState } from 'react';
import type { Character, CraftTab, ItemDesign, Recipe, Spell } from 'shared';
import { TOOL_NAMES, baseRecipes, craftBlocker, recipeEnabled, scrollRecipe } from 'shared';
import { useAppMeta } from '../AppMetaContext.tsx';
import { on, dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { API } from '../characterSheet/helpers.tsx';
import { ProjectList, supplyCoins } from './ProjectList.tsx';
import { EMPTY_DESIGN, EMPTY_POTION, MagicItemBuilder } from './MagicItemBuilder.tsx';
import { PointsPanel } from './PointsPanel.tsx';
import ItemIcon from '../ItemIcon.tsx';
import { CATEGORY_LABELS, categoryOf } from '../shop/ShopItemCard.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

type Tab = CraftTab | 'magic' | 'alchemy';
const TABS: { key: Tab; label: string }[] = [{ key: 'equipment', label: 'Equipment' }, { key: 'consumables', label: 'Consumables' }, { key: 'scrolls', label: 'Scrolls' }, { key: 'magic', label: 'Magic Items' }, { key: 'alchemy', label: 'Alchemy' }];
/** The tabs that build from parts rather than list recipes. */
const builds = (t: Tab) => t === 'magic' || t === 'alchemy';
const BASE = baseRecipes();

/** The heading a recipe sits under: the shop's categories, tools their own, scrolls by spell level. */
function groupOf(r: Recipe, level?: number): string {
  if (r.spell) return level ? `Level ${level}` : 'Cantrips';
  if (TOOL_NAMES.includes(r.name)) return 'Tools';
  return CATEGORY_LABELS[categoryOf(r.make())] ?? 'Gear';
}

export default function CraftingOverlay({ character }: { character: Character }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('equipment');
  // The magic item being built — kept while the overlay is shut, so closing it loses nothing.
  const [draft, setDraft] = useState<ItemDesign>(EMPTY_DESIGN);
  const [potion, setPotion] = useState<ItemDesign>(EMPTY_POTION);
  const [search, setSearch] = useState('');
  const [spells, setSpells] = useState<Spell[]>([]);
  const { enabledSources } = useAppMeta();
  useEffect(() => on('vtt:crafting:toggle', () => setOpen(o => !o)), []);
  useEffect(() => {
    if (!open || spells.length) return;
    fetch(`${API}/api/spells`).then(r => r.json()).then((all: Spell[]) => setSpells(all)).catch(() => { });
  }, [open, spells.length]);

  // Scrolls: one recipe per spell the hero has prepared (castable now).
  const recipes = useMemo((): Recipe[] => {
    if (builds(tab)) return [];
    if (tab !== 'scrolls') return BASE.filter(r => r.tab === tab && recipeEnabled(r, enabledSources));
    const mine = new Set(character.spells ?? []);
    return spells.filter(s => mine.has(s.name)).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)).map(scrollRecipe);
  }, [tab, spells, character.spells, enabledSources]);
  const q = search.trim().toLowerCase();
  const shown = q ? recipes.filter(r => r.name.toLowerCase().includes(q) || r.tool.toLowerCase().includes(q)) : recipes;
  const levels = useMemo(() => new Map(spells.map(s => [s.name, s.level])), [spells]);
  const grouped = new Map<string, Recipe[]>();
  for (const r of shown) {
    const key = groupOf(r, r.spell ? levels.get(r.spell) : undefined);
    grouped.set(key, [...(grouped.get(key) ?? []), r]);
  }
  // Everything this hero can prepare right now, first — left out when there's nothing.
  const ready = shown.filter(r => !craftBlocker(character, r));
  const groups: [string, Recipe[]][] = [...(ready.length ? [['Ready to craft', ready] as [string, Recipe[]]] : []), ...grouped];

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
        {!builds(tab) && (
          <div className="craft-toolbar">
            <input className="craft-search" type="search" placeholder="Search by name or tool" aria-label="Search recipes" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        )}
        {tab === 'magic' && <MagicItemBuilder side={<PointsPanel character={character} design={draft} onPrepare={() => dispatch('vtt:craft:prepare', { characterId: character.id, design: draft })} />} design={draft} setDesign={setDraft} spells={spells} />}
        {tab === 'alchemy' && <MagicItemBuilder alchemy side={<PointsPanel character={character} design={potion} onPrepare={() => dispatch('vtt:craft:prepare', { characterId: character.id, design: potion })} />} design={potion} setDesign={setPotion} spells={spells} />}
        {!builds(tab) && <div className="shop-scroll craft-recipes">
          {groups.length === 0 && <p className="craft-empty">{tab === 'scrolls' ? 'No prepared spells to scribe.' : 'Nothing matches.'}</p>}
          {groups.map(([label, rs]) => (
            <section key={label} className="shop-category-group">
              <p className="shop-category-title">{label}</p>
              {rs.map(r => {
                const blocked = craftBlocker(character, r);
                return (
                  <Tooltip as="button" text={blocked ? `Can't prepare: ${blocked}` : `Prepare ${r.name}`} key={r.id} type="button" className="shop-item craft-card" disabled={!!blocked}
                    onClick={() => dispatch('vtt:craft:prepare', { characterId: character.id, recipeId: r.id, ...(r.spell ? { spell: r.spell } : {}) })}>
                    <ItemIcon className="shop-item-icon" name={r.spell ? 'Spell Scroll' : r.name} />
                    <span className="shop-item-info">
                      <span className="shop-item-name">{r.name}</span>
                      <span className="shop-item-stats">
                        <span className="shop-stat shop-stat--ability">{r.tool}</span>
                        {r.extraTool && <span className="shop-stat shop-stat--ability">{r.extraTool}</span>}
                        {r.spell && <span className="shop-stat">Arcana</span>}
                        <span className="shop-stat">{r.hours}h</span>
                        {r.trades.map(t => <span key={t} className="shop-stat shop-stat--tag">{t.replace(/-/g, ' ')}</span>)}
                      </span>
                      {blocked && <span className="craft-why">{blocked}</span>}
                    </span>
                    <span className="shop-item-right"><span className="shop-item-cost">{supplyCoins(r.costGp)}</span><span className="craft-cost-note">supplies</span></span>
                  </Tooltip>
                );
              })}
            </section>
          ))}
        </div>}
        {!builds(tab) && <ProjectList character={character} />}
      </div>
    </div>
  );
}
