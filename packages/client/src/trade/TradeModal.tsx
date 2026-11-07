// A trade between two party members (api trades.ts), open on both their screens. Each puts unequipped items (stowed
// ones too) and coin on their own side; any change clears both accepts, and it goes through only once both have
// accepted. On the other's side you can ask for items and coin — a request is only shown to them, tagged Requested,
// with an Add that puts it on their side and takes it off the request. Decline calls it off for both. The server keeps the table — this only shows
// it and sends an offer or a request whole on every change.
import { useEffect, useState } from 'react';
import type { Character, Coins, CurrencyDenomination, Item, TradeItems, TradeOffer, TradeSide, TradeView } from 'shared';
import { COIN_ABBR, DENOMINATIONS, coinsText, offerOf, requestOf } from 'shared';
import { dispatch, on } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import ItemIcon from '../ItemIcon.tsx';

const API = `http://${window.location.hostname}:3001`;

const countOf = (items: TradeItems, id: string) => items.find(x => x.item.id === id)?.qty ?? 0;
const hasCoins = (c: Coins) => DENOMINATIONS.some(d => c[d]);
/** `items` as picks, with `itemId` set to `qty` (dropped at 0). */
const withQty = (items: TradeItems, itemId: string, qty: number) => {
  const rest = items.filter(x => x.item.id !== itemId).map(x => ({ itemId: x.item.id, qty: x.qty }));
  return qty > 0 ? [...rest, { itemId, qty }] : rest;
};

/** The dropdown bar that adds one of `choices` — your own items to offer, or theirs to ask for. */
function AddDropdown({ label, choices, counted, onPick }: { label: string; choices: Item[]; counted: (id: string) => number; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const spare = choices.filter(i => counted(i.id) < i.quantity);
  return (
    <>
      <button type="button" className={`trade-dropdown${open ? ' trade-dropdown--open' : ''}`} aria-expanded={open} disabled={!spare.length} onClick={() => setOpen(o => !o)}>
        <span>{spare.length ? label : 'Nothing more to add'}</span>
        <svg className="trade-dropdown-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-7 9z" /></svg>
      </button>
      {open && spare.length > 0 && (
        <ul className="trade-add-list">
          {spare.map(i => (
            <li key={i.id}>
              <button type="button" className="trade-add" onClick={() => { onPick(i.id); setOpen(false); }}>
                <ItemIcon className="shop-ov-deal-icon" name={i.name} iconPath={i.iconPath} />
                <span className="shop-ov-deal-name">{i.name}</span>
                {i.quantity > 1 && <span className="shop-ov-qty">×{i.quantity - counted(i.id)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Items with −/+ counts (`onQty`), or plain counts when it's not yours to change. */
function ItemRows({ items, held, onQty, tag }: { items: TradeItems; held: (id: string) => number; onQty?: ((id: string, qty: number) => void) | undefined; tag?: boolean }) {
  return (
    <ul className="trade-list">
      {items.map(({ item, qty }) => (
        <li key={item.id} className="trade-row">
          <ItemIcon className="shop-ov-deal-icon" name={item.name} iconPath={item.iconPath} />
          <span className="trade-row-name">
            <span className="shop-ov-deal-name">{item.name}</span>
            {tag && <span className="trade-tag">Requested</span>}
          </span>
          {onQty
            ? <span className="shop-ov-stepper">
              <Button variant="ghost" size="sm" aria-label={`One less ${item.name}`} onClick={() => onQty(item.id, qty - 1)}>−</Button>
              <span className="shop-ov-qty" aria-label="Quantity">{qty}</span>
              <Button variant="ghost" size="sm" aria-label={`One more ${item.name}`} disabled={qty >= held(item.id)} onClick={() => onQty(item.id, qty + 1)}>+</Button>
            </span>
            : <span className="shop-ov-qty">×{qty}</span>}
        </li>
      ))}
    </ul>
  );
}

/** One box per coin, capped at `purse`. */
function CoinFields({ coins, purse, onCoins }: { coins: Coins; purse: Coins; onCoins: (c: Coins) => void }) {
  const set = (d: CurrencyDenomination, raw: string) => onCoins({ ...coins, [d]: Math.max(0, Math.min(purse[d] ?? 0, Math.floor(Number(raw) || 0))) });
  return (
    <div className="shop-ov-coin-row">
      {DENOMINATIONS.map(d => (
        <div key={d} className={`shop-ov-coin-field shop-ov-coin--${d}`}>
          <Input label={COIN_ABBR[d]} hint={`of ${purse[d] ?? 0}`} type="number" min={0} max={purse[d] ?? 0} step={1} inputMode="numeric"
            value={coins[d] || ''} placeholder="0" disabled={!(purse[d] ?? 0)} onChange={e => set(d, e.target.value)} />
        </div>
      ))}
    </div>
  );
}

export default function TradeModal({ character, portraitUrls }: { character: Character; portraitUrls: Record<string, string> }) {
  const [view, setView] = useState<TradeView | null>(null);
  useEffect(() => on('vtt:trade:update', setView), []);
  useEffect(() => on('vtt:trade:closed', c => setView(v => v?.id === c.id ? null : v)), []);
  if (!view) return null;

  const mine = view.sides.find(s => s.id === character.id);
  // A trade always has two sides, and `mine` is one of them.
  const theirs = view.sides.find(s => s.id !== character.id)!;
  if (!mine) return null;
  const [opener, asked] = view.sides;
  const accepted = view.accepted.includes(character.id);
  const offer = (o: TradeOffer) => dispatch('vtt:trade:offer', { tradeId: view.id, offer: o });
  const request = (r: TradeOffer) => dispatch('vtt:trade:request', { tradeId: view.id, request: r });
  const held = (side: TradeSide) => (id: string) => side.carried.find(i => i.id === id)?.quantity ?? 0;
  const setMine = (id: string, qty: number) => offer({ ...offerOf(mine), items: withQty(mine.items, id, qty) });
  const setAsk = (id: string, qty: number) => request({ ...requestOf(theirs), items: withQty(theirs.requested.items, id, qty) });
  // Add puts what they asked on your side: at least the count they asked, never more than you hold.
  const addAsked = (id: string, qty: number) => setMine(id, Math.min(held(mine)(id), Math.max(countOf(mine.items, id), qty)));
  const askedOfMe = mine.requested;

  const portraitOf = (side: TradeSide) => portraitUrls[side.name] ?? (side.portrait && `${API}${side.portrait}`);
  const head = (side: TradeSide) => (
    <div className="trade-side-head">
      <span className={`trade-portrait${view.accepted.includes(side.id) ? ' trade-portrait--accepted' : ''}`}>
        {portraitOf(side) ? <img src={portraitOf(side)} alt="" /> : side.name[0]}
      </span>
      <span className="trade-side-name">{side.id === character.id ? 'You' : side.name}</span>
      {view.accepted.includes(side.id) && <span className="trade-accepted">Accepted ✓</span>}
    </div>
  );

  return (
    <div className="trade-scrim" role="dialog" aria-modal="true" aria-label="Trade">
      <div className="trade-panel trade-panel--wide">
        <header className="trade-header">
          <h2 className="trade-title">{opener.name} wants to trade with {asked.name}</h2>
        </header>
        <div className="trade-sides">
          <section className="trade-side" aria-label="Your side">
            {head(mine)}
            <AddDropdown label="Add item" choices={mine.carried} counted={id => countOf(mine.items, id)} onPick={id => setMine(id, countOf(mine.items, id) + 1)} />
            {mine.items.length === 0 && <p className="trade-empty">Nothing yet.</p>}
            <ItemRows items={mine.items} held={held(mine)} onQty={setMine} />
            <CoinFields coins={mine.coins} purse={mine.purse} onCoins={coins => offer({ ...offerOf(mine), coins })} />
            {(askedOfMe.items.length > 0 || hasCoins(askedOfMe.coins)) && (
              <div className="trade-requests">
                <p className="trade-requests-title">{theirs.name} asks for</p>
                <ul className="trade-list">
                  {askedOfMe.items.map(({ item, qty }) => (
                      <li key={item.id} className="trade-row">
                        <ItemIcon className="shop-ov-deal-icon" name={item.name} iconPath={item.iconPath} />
                        <span className="trade-row-name">
                          <span className="shop-ov-deal-name">{item.name}{qty > 1 && ` ×${qty}`}</span>
                          <span className="trade-tag">Requested</span>
                        </span>
                        <Button variant="outline" size="sm" onClick={() => addAsked(item.id, qty)}>Add</Button>
                      </li>
                  ))}
                  {hasCoins(askedOfMe.coins) && (
                    <li className="trade-row">
                      <span />
                      <span className="trade-row-name">
                        <span className="trade-coins">{coinsText(askedOfMe.coins)}</span>
                        <span className="trade-tag">Requested</span>
                      </span>
                      <Button variant="outline" size="sm"
                        onClick={() => offer({ ...offerOf(mine), coins: Object.fromEntries(DENOMINATIONS.map(d => [d, Math.min(mine.purse[d] ?? 0, Math.max(mine.coins[d] ?? 0, askedOfMe.coins[d] ?? 0))])) })}>
                        Add
                      </Button>
                    </li>
                  )}
                </ul>
              </div>
            )}
          </section>

          <section className="trade-side" aria-label={`${theirs.name}'s side`}>
            {head(theirs)}
            <p className="trade-requests-title">What they're offering</p>
            {theirs.npc
              ? <p className="trade-empty">{theirs.name} hands over whatever you ask for when you accept.</p>
              : theirs.items.length === 0 && <p className="trade-empty">Nothing yet.</p>}
            <ItemRows items={theirs.items} held={held(theirs)} />
            {hasCoins(theirs.coins) && <p className="trade-coins">{coinsText(theirs.coins)}</p>}
            <div className="trade-requests">
              <p className="trade-requests-title">You ask for</p>
              <AddDropdown label={`Request item from ${theirs.name}`} choices={theirs.carried} counted={id => countOf(theirs.requested.items, id)}
                onPick={id => setAsk(id, countOf(theirs.requested.items, id) + 1)} />
              <ItemRows items={theirs.requested.items} held={held(theirs)} onQty={setAsk} tag />
              <CoinFields coins={theirs.requested.coins} purse={theirs.purse} onCoins={coins => request({ ...requestOf(theirs), coins })} />
            </div>
          </section>
        </div>
        <footer className="trade-footer">
          <span className="trade-note">Both must accept. Any change clears it.</span>
          <Button variant="outline" color="danger" onClick={() => { dispatch('vtt:trade:decline', { tradeId: view.id }); setView(null); }}>Decline</Button>
          <Button disabled={accepted} onClick={() => dispatch('vtt:trade:accept', { tradeId: view.id })}>{accepted ? 'Waiting…' : 'Accept'}</Button>
        </footer>
      </div>
    </div>
  );
}
