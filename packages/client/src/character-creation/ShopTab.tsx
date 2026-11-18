import { useState, type DragEvent } from 'react';
import type { Item, InventoryItem } from 'shared';
import { hasOriginFeat, isArmor, isProficientWithItem, isWeapon } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import ItemIcon from '../ItemIcon.tsx';
import { ItemStats, ShopItemCard } from '../shop/ShopItemCard.tsx';
import ShopBrowser from '../shop/ShopBrowser.tsx';
import { useCharacter } from './CharacterContext.tsx';
import HelpBlock, { HelpText } from './HelpBlock.tsx';
import { CHARACTER_CREATION_SHOP, buyItem, creationPrice } from './characterCreationShop.ts';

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
  const [infoItem, setInfoItem] = useState<Item | null>(null);
  // Dragging a shop card onto the inventory column buys it, same as its Buy button.
  const [dragging, setDragging] = useState<Item | null>(null);
  const [dropOver, setDropOver] = useState(false);
  // The draft names its class `characterClass`; level 1, no pact weapon bound yet.
  const trainee = { class: c.characterClass, classOrder: c.classOrder };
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
    <>
    <HelpBlock title="Starting Gear">
      <HelpText lines={[
        'Spend your gold on gear. Drag an item into your inventory or press Buy, and press Sell to get your gold back.',
        'Armor, a weapon you are proficient with, and some basic supplies are a good start. Gold you do not spend is kept.',
      ]} />
    </HelpBlock>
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
        <ShopBrowser
          entries={CHARACTER_CREATION_SHOP.items}
          itemOf={item => item}
          proficient={item => isProficientWithItem(trainee, item)}
          render={item => (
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
          )}
        />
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
    </>
  );
}
