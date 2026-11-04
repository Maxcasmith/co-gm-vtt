import { useState, type DragEvent } from 'react';
import type { Item, InventoryItem } from 'shared';
import { hasOriginFeat, isArmor, isProficientWithItem, isWeapon } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import ItemIcon from '../ItemIcon.tsx';
import { CATEGORY_LABELS, CATEGORY_ORDER, ItemStats, ShopItemCard, categoryOf } from '../shop/ShopItemCard.tsx';
import { useCharacter } from './CharacterContext.tsx';
import { CHARACTER_CREATION_SHOP, SHOP_FOLDERS, buyItem, creationPrice } from './characterCreationShop.ts';

/** An item's full page before buying: opened by clicking a shop card or its Info button. */
function ShopItemModal({ item, price, canAfford, onCancel, onBuy }: { item: Item; price: number; canAfford: boolean; onCancel: () => void; onBuy: () => void }) {
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <dialog className="modal shop-modal" open onClick={e => e.stopPropagation()}>
        <div className="shop-modal-head">
          <ItemIcon className="shop-modal-icon" name={item.name} iconPath={item.iconPath} />
          <div>
            <h2 className="modal-title">{item.name}</h2>
            <p className="shop-modal-meta">{price} gp{item.weight ? ` · ${item.weight} lb` : ''}{item.quantity > 1 ? ` · pack of ${item.quantity}` : ''}</p>
          </div>
        </div>
        {(isWeapon(item) || isArmor(item)) && <ItemStats item={item} />}
        {item.description && <p className="shop-modal-desc">{item.description}</p>}
        <div className="modal-actions">
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button disabled={!canAfford} onClick={onBuy}>Buy</Button>
        </div>
      </dialog>
    </div>
  );
}

export default function ShopTab() {
  const c = useCharacter();
  const [category, setCategory] = useState('all');
  const [nameFilter, setNameFilter] = useState('');
  const [proficientOnly, setProficientOnly] = useState(true);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [infoItem, setInfoItem] = useState<Item | null>(null);
  // Dragging a shop card onto the inventory column buys it, same as its Buy button.
  const [dragging, setDragging] = useState<Item | null>(null);
  const [dropOver, setDropOver] = useState(false);
  const query = nameFilter.trim().toLowerCase();
  // The draft names its class `characterClass`; level 1, no pact weapon bound yet.
  const trainee = { class: c.characterClass, classOrder: c.classOrder };
  const stock = CHARACTER_CREATION_SHOP.items.filter(i =>
    i.name.toLowerCase().includes(query) && (!proficientOnly || isProficientWithItem(trainee, i)));
  // Inside a folder: only its items. At the top: everything not in a folder, plus each folder that still has a match.
  const folder = SHOP_FOLDERS.find(f => f.id === folderId);
  const foldered = new Set(SHOP_FOLDERS.flatMap(f => f.itemIds));
  const shown = folder ? stock.filter(i => folder.itemIds.includes(i.id)) : stock.filter(i => !foldered.has(i.id));
  const folders = folder ? [] : SHOP_FOLDERS
    .map(f => ({ ...f, count: stock.filter(i => f.itemIds.includes(i.id)).length }))
    .filter(f => f.count > 0);
  const groups = CATEGORY_ORDER
    .map(key => ({
      key,
      label: CATEGORY_LABELS[key],
      folders: folders.filter(f => f.category === key),
      items: shown.filter(i => categoryOf(i) === key),
    }))
    .filter(g => (g.items.length > 0 || g.folders.length > 0) && (category === 'all' || category === g.key));
  const hasCrafterDiscount = hasOriginFeat(c, 'Crafter');
  const priceFor = (cost: number) => creationPrice(cost, c);

  function buy(itemId: string) {
    const bought = buyItem(c, itemId);
    if (!bought) return;
    c.set('inventory', bought.inventory);
    c.set('gold', bought.gold);
  }

  function sell(itemId: string) {
    const shopItem = CHARACTER_CREATION_SHOP.items.find(i => i.id === itemId);
    const invItem  = c.inventory.find(i => i.id === itemId);
    if (!shopItem || !invItem) return;

    const qty = shopItem.quantity;
    const refund = CHARACTER_CREATION_SHOP.sellPriceFor(shopItem);
    const next: InventoryItem[] = invItem.quantity > qty
      ? c.inventory.map(i => i.id === itemId ? { ...i, quantity: i.quantity - qty } : i)
      : c.inventory.filter(i => i.id !== itemId);

    c.set('inventory', next);
    c.set('gold', c.gold + refund);
  }

  return (
    <div className="shop-layout">
      <div
        className={`shop-col shop-dropzone${dragging ? ' shop-dropzone--active' : ''}${dropOver ? ' shop-dropzone--over' : ''}`}
        onDragOver={e => { if (dragging) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropOver(true); } }}
        onDragLeave={(e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOver(false); }}
        onDrop={e => { e.preventDefault(); if (dragging) buy(dragging.id); setDragging(null); setDropOver(false); }}
      >
        {dragging && (
          <div className="shop-dropzone-hint" aria-hidden>
            <span className="shop-dropzone-hint-title">Drop to buy</span>
            <span className="shop-dropzone-hint-item">{dragging.name} · {priceFor(dragging.cost ?? 0)} gp</span>
          </div>
        )}
        <p className="shop-col-title">Your Inventory</p>
        <p className="shop-gold">{c.gold} gp remaining</p>
        <div className="shop-scroll">
          {c.inventory.length === 0
            ? <p className="shop-inv-empty">Nothing yet — buy something!</p>
            : c.inventory.map(item => (
              <ShopItemCard key={item.id} item={item} proficient={isProficientWithItem(trainee, item)}>
                {item.quantity > 1 && <span className="shop-inv-item-qty">×{item.quantity}</span>}
                <Button variant="ghost" className="shop-sell-btn" onClick={() => sell(item.id)}>Sell</Button>
              </ShopItemCard>
            ))
          }
        </div>
      </div>

      <div className="shop-col">
        <div className="shop-col-header">
          <input
            className="shop-filter-input"
            type="text"
            placeholder="Search…"
            value={nameFilter}
            onChange={e => setNameFilter(e.target.value)}
          />
          <Button
            variant="outline"
            size="sm"
            className="shop-filter-toggle"
            aria-pressed={proficientOnly}
            leftIcon={<span aria-hidden>✓</span>}
            onClick={() => setProficientOnly(v => !v)}
          >Proficient Only</Button>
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
          {groups.length === 0 && <p className="shop-inv-empty">Nothing matches.</p>}
          {groups.map(group => (
            <div key={group.key} className="shop-category-group">
              <p className="shop-category-title">{group.label}</p>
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
              {group.items.map(item => (
                <ShopItemCard
                  key={item.id}
                  item={item}
                  proficient={isProficientWithItem(trainee, item)}
                  className="shop-item--draggable"
                  draggable={c.gold >= priceFor(item.cost ?? 0)}
                  onDragStart={e => { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', item.name); setDragging(item); }}
                  onDragEnd={() => { setDragging(null); setDropOver(false); }}
                  onClick={() => setInfoItem(item)}
                >
                  <span className="shop-item-cost">
                    {hasCrafterDiscount && priceFor(item.cost ?? 0) !== Math.ceil(item.cost ?? 0) && (
                      <span className="shop-item-cost-original">{item.cost} gp</span>
                    )}
                    {priceFor(item.cost ?? 0)} gp
                  </span>
                  <Button
                    variant="ghost"
                    className="shop-buy-btn"
                    onClick={e => { e.stopPropagation(); setInfoItem(item); }}
                  >Info</Button>
                  <Button
                    variant="ghost"
                    className="shop-buy-btn"
                    disabled={c.gold < priceFor(item.cost ?? 0)}
                    onClick={e => { e.stopPropagation(); buy(item.id); }}
                  >Buy</Button>
                </ShopItemCard>
              ))}
            </div>
          ))}
        </div>
      </div>
      {infoItem && (
        <ShopItemModal
          item={infoItem}
          price={priceFor(infoItem.cost ?? 0)}
          canAfford={c.gold >= priceFor(infoItem.cost ?? 0)}
          onCancel={() => setInfoItem(null)}
          onBuy={() => { buy(infoItem.id); setInfoItem(null); }}
        />
      )}
    </div>
  );
}
