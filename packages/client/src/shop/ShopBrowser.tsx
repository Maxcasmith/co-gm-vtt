// A shop's wares as you browse them — search, Proficient Only, category select, folders with breadcrumbs, then the
// cards grouped by category. Shared by the character-creation shop (character-creation/ShopTab.tsx) and the in-game
// shop's wares column (shop/ShopOverlay.tsx); each passes its own card for an entry.
import { useState, type ReactNode } from 'react';
import type { Item } from 'shared';
import { CORED_WANDS, isArmor } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import ItemIcon from '../ItemIcon.tsx';
import { CATEGORY_LABELS, CATEGORY_ORDER, categoryOf } from './ShopItemCard.tsx';

const WAND_IDS = new Set(CORED_WANDS.map(w => w.id));

/** Shop folders: clicked into instead of bought; their items show only inside. `category` is the group the folder sits in. */
export const SHOP_FOLDERS: { id: string; name: string; icon: string; category: string; holds: (item: Item) => boolean }[] = [
  { id: 'wands', name: 'Wands', icon: 'Wand', category: 'gear', holds: item => WAND_IDS.has(item.id) },
  { id: 'shields', name: 'Shields', icon: 'Shield', category: 'armor', holds: item => isArmor(item) && item.isShield },
];

type Props<T> = {
  entries: T[];
  itemOf: (entry: T) => Item;
  /** Gives the Proficient Only toggle; left out, there's no toggle (admin views). */
  proficient?: (item: Item) => boolean;
  render: (entry: T) => ReactNode;
  /** Shown when the shop has nothing at all (filters aside). */
  emptyText?: string;
  /** Wraps each group's folders and cards (the admin page lays them out as a grid). */
  listClassName?: string;
};

export default function ShopBrowser<T>({ entries, itemOf, proficient, render, emptyText = 'Nothing matches.', listClassName }: Props<T>) {
  const [category, setCategory] = useState('all');
  const [nameFilter, setNameFilter] = useState('');
  const [proficientOnly, setProficientOnly] = useState(true);
  const [folderId, setFolderId] = useState<string | null>(null);
  const query = nameFilter.trim().toLowerCase();
  const stock = entries.filter(e => {
    const item = itemOf(e);
    return item.name.toLowerCase().includes(query) && (!proficient || !proficientOnly || proficient(item));
  });
  // Inside a folder: only its items. At the top: everything not in a folder, plus each folder that still has a match.
  const folder = SHOP_FOLDERS.find(f => f.id === folderId);
  const shown = folder ? stock.filter(e => folder.holds(itemOf(e))) : stock.filter(e => !SHOP_FOLDERS.some(f => f.holds(itemOf(e))));
  const folders = folder ? [] : SHOP_FOLDERS
    .map(f => ({ ...f, count: stock.filter(e => f.holds(itemOf(e))).length }))
    .filter(f => f.count > 0);
  const groups = CATEGORY_ORDER
    .map(key => ({
      key,
      label: CATEGORY_LABELS[key],
      folders: folders.filter(f => f.category === key),
      entries: shown.filter(e => categoryOf(itemOf(e)) === key),
    }))
    .filter(g => (g.entries.length > 0 || g.folders.length > 0) && (category === 'all' || category === g.key));

  return (
    <>
      <div className="shop-col-header">
        <input
          className="shop-filter-input"
          type="text"
          placeholder="Search…"
          value={nameFilter}
          onChange={e => setNameFilter(e.target.value)}
        />
        {proficient && <Button
          variant="outline"
          size="sm"
          className="shop-filter-toggle"
          aria-pressed={proficientOnly}
          leftIcon={<span aria-hidden>✓</span>}
          onClick={() => setProficientOnly(v => !v)}
        >Proficient Only</Button>}
        <select className="shop-filter-select" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="all">All</option>
          {CATEGORY_ORDER.map(key => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}
        </select>
      </div>
      <nav className="shop-breadcrumbs" aria-label="Shop location">
        {folder && <Button variant="ghost" size="sm" className="shop-back-btn" onClick={() => setFolderId(null)}>← Back</Button>}
        {folder
          ? <button type="button" className="shop-crumb" onClick={() => setFolderId(null)}>Shop</button>
          : <span className="shop-crumb shop-crumb--current">Shop</span>}
        {folder && <><span className="shop-crumb-sep" aria-hidden>›</span><span className="shop-crumb shop-crumb--current">{folder.name}</span></>}
      </nav>
      <div className="shop-scroll">
        {groups.length === 0 && <p className="shop-inv-empty">{entries.length === 0 ? emptyText : 'Nothing matches.'}</p>}
        {groups.map(group => (
          <div key={group.key} className="shop-category-group">
            <p className="shop-category-title">{group.label}</p>
            <div className={listClassName}>
              {group.folders.map(f => (
                <button key={f.id} type="button" className="shop-item shop-folder" onClick={() => setFolderId(f.id)}>
                  <ItemIcon className="shop-item-icon" name={f.icon} />
                  <span className="shop-item-info">
                    <span className="shop-item-name">{f.name}</span>
                    <span className="shop-folder-count">{f.count} {f.count === 1 ? 'item' : 'items'}</span>
                  </span>
                  <span className="shop-folder-chevron" aria-hidden>›</span>
                </button>
              ))}
              {group.entries.map(render)}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
