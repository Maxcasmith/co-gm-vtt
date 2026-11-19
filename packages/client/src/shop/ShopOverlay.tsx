// The in-game shop (Max, 2026-11-04): opened by the server when a player talking with a shopkeeper asks to trade
// (api shops/). Three columns: your pack and purse, the deal on the table, their wares and purse. Pick from either
// side into the deal and put down coins, each kind in its own box — coin moves exactly as given, never converted.
// Whatever is still owed is paid from your purse (exact if it can be, else the fewest coins with change back); Haggle
// puts the deal to them as it stands on a Charisma check. Below 900px the columns become tabs. The server checks
// everything — prices here are its own.
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import type { Character, Coins, CurrencyDenomination, HaggleSkill, Item, ShopProposal, ShopView, Trade } from 'shared';
import { COIN_ABBR, DENOMINATIONS, HAGGLE_SKILLS, addCoins, changeCoins, coinText, coinsFor, coinsText, debounce, holdsCoins, isProficientWithItem, lessCoins, looseItems, purseCp } from 'shared';
import { dispatch, on } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import ItemIcon from '../ItemIcon.tsx';
import { ShopItemCard } from './ShopItemCard.tsx';
import ShopBrowser from './ShopBrowser.tsx';
import { CommissionPanel } from './CommissionPanel.tsx';
import { ProjectList } from '../crafting/ProjectList.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

type Picks = Record<string, number>;
type Tab = 'pack' | 'deal' | 'wares';
/** The shop's three sections: trading, your crafting projects' supplies, and commissions. */
type Mode = 'trade' | 'projects' | 'commission';
const MODES: { key: Mode; label: string }[] = [{ key: 'trade', label: 'Trade' }, { key: 'projects', label: 'Crafting projects' }, { key: 'commission', label: 'Commission' }];
const TABS: { key: Tab; label: string }[] = [{ key: 'pack', label: 'Your pack' }, { key: 'deal', label: 'The deal' }, { key: 'wares', label: 'Their wares' }];
/** A card dragged into the deal: which side it joins and which item. */
const DRAG_TYPE = 'application/x-shop-pick';
type DragPick = { side: 'give' | 'take'; id: string };
/** A double click on Haggle or Trade sends it once (one roll, one chat line). */
const CLICK_MS = 1000;

const sum = (picks: Picks, price: (id: string) => number) => Object.entries(picks).reduce((n, [id, q]) => n + price(id) * q, 0);
const listOf = (picks: Picks) => Object.entries(picks).filter(([, q]) => q > 0).map(([itemId, qty]) => ({ itemId, qty }));

export default function ShopOverlay({ character }: { character: Character }) {
  const [view, setView] = useState<ShopView | null>(null);
  const [give, setGive] = useState<Picks>({});
  const [take, setTake] = useState<Picks>({});
  const [coins, setCoins] = useState<Coins>({});
  const [skill, setSkill] = useState<HaggleSkill>('Persuasion');
  const [tab, setTab] = useState<Tab>('wares');
  const [mode, setMode] = useState<Mode>('trade');
  const [dragOver, setDragOver] = useState(false);
  const send = useMemo(() => ({
    trade: debounce((p: ShopProposal) => dispatch('vtt:shop:trade', { characterId: character.id, proposal: p }), CLICK_MS),
    haggle: debounce((p: ShopProposal, s: HaggleSkill) => dispatch('vtt:shop:haggle', { characterId: character.id, proposal: p, skill: s }), CLICK_MS),
  }), [character.id]);

  const clear = () => { setGive({}); setTake({}); setCoins({}); };
  useEffect(() => on('vtt:shop:open', v => { setView(v); clear(); setTab('wares'); setMode(v.openTab ?? 'trade'); }), []);
  useEffect(() => on('vtt:shop:update', v => {
    setView(prev => prev && prev.placeSlug === v.placeSlug ? v : prev);
    // Whatever was traded away is gone from the deal; a refused deal stays to be revised.
    const inv = new Map((character.inventory ?? []).map(i => [i.id, i.quantity]));
    setTake(prev => Object.fromEntries(Object.entries(prev).filter(([id, q]) => q <= (v.stock.find(l => l.item.id === id)?.qty ?? 0))));
    setGive(prev => Object.fromEntries(Object.entries(prev).filter(([id, q]) => q <= (inv.get(id) ?? 0))));
  }), [character.inventory]);
  useEffect(() => on('vtt:shop:close', () => setView(null)), []);
  // A trade that went through (a plain one or an accepted counter-offer) empties the deal for the next.
  const tradedAt = view?.haggle.tradedAt;
  useEffect(() => { setGive({}); setTake({}); setCoins({}); }, [tradedAt]);
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setView(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  if (!view) return null;

  const pack = looseItems(character);
  const line = (id: string) => view.stock.find(l => l.item.id === id);
  // Coins put down, never more of a kind than the purse holds (a trade just spent some).
  const typed: Coins = Object.fromEntries(DENOMINATIONS.map(d => [d, Math.min(coins[d] ?? 0, character[d] ?? 0)]));
  const mine = sum(give, id => view.buys[id] ?? 0) + purseCp(typed);
  const theirs = sum(take, id => line(id)?.priceCp ?? 0);
  const diff = mine - theirs;
  const proposal: ShopProposal = { give: listOf(give), giveCoins: typed, take: listOf(take), takeCoins: {} };
  const empty = !proposal.give.length && !proposal.take.length;
  // Short: the rest from the purse, with change back if it can't be made exact. Over: they pay the difference as far
  // as their purse (and the coins coming in) goes.
  const fill = diff < 0 ? coinsFor(lessCoins(character, typed), -diff) : null;
  const payout = diff > 0 ? Math.min(diff, view.purseCp + purseCp(typed)) : 0;
  const settled: ShopProposal | null = diff < 0
    ? fill && { ...proposal, giveCoins: addCoins(typed, fill.coins), takeCoins: changeCoins(fill.changeCp) }
    : { ...proposal, takeCoins: changeCoins(payout) };
  const canTrade = !empty && !!settled;
  const counter = view.haggle.counter;
  // Their purse is one sum (api shops/state.ts); shown as the fewest coins it makes, electrum aside (nobody counts in it).
  const theirPurse = coinsFor(Object.fromEntries(DENOMINATIONS.map(d => [d, d === 'electrum' ? 0 : Infinity])), view.purseCp)?.coins ?? {};

  const add = (set: typeof setGive, id: string, max: number) => set(p => ({ ...p, [id]: Math.min(max, (p[id] ?? 0) + 1) }));
  const sub = (set: typeof setGive, id: string) => set(p => ({ ...p, [id]: Math.max(0, (p[id] ?? 0) - 1) }));
  const drop = (set: typeof setGive, id: string) => set(({ [id]: _gone, ...rest }) => rest);
  // Drag a card from either side into the deal: one more of it, as its Offer / Want button would.
  const dragFrom = (pick: DragPick) => ({ draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(pick)); e.dataTransfer.effectAllowed = 'copy'; } });
  const picked = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);
  const onDealDrop = (e: DragEvent) => {
    if (!picked(e)) return;
    e.preventDefault();
    setDragOver(false);
    const { side, id } = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as DragPick;
    if (side === 'take') add(setTake, id, line(id)?.qty ?? 0);
    else add(setGive, id, pack.find(i => i.id === id)?.quantity ?? 0);
  };
  const setCoin = (d: CurrencyDenomination, raw: string) =>
    setCoins(c => ({ ...c, [d]: Math.max(0, Math.min(character[d] ?? 0, Math.floor(Number(raw) || 0))) }));

  const dealRow = (item: Item | undefined, id: string, qty: number, set: typeof setGive, max: number, each: number) => item && qty > 0 && (
    <li key={id} className="shop-ov-deal-row">
      <ItemIcon className="shop-ov-deal-icon" name={item.name} iconPath={item.iconPath} />
      <span className="shop-ov-deal-name">{item.name}</span>
      <span className="shop-ov-stepper">
        <Button variant="ghost" size="sm" aria-label={`One less ${item.name}`} onClick={() => sub(set, id)}>−</Button>
        <span className="shop-ov-qty" aria-label="Quantity">{qty}</span>
        <Button variant="ghost" size="sm" aria-label={`One more ${item.name}`} disabled={qty >= max} onClick={() => add(set, id, max)}>+</Button>
      </span>
      <span className="shop-ov-deal-price">{coinText(each * qty)}</span>
      <Tooltip as={Button} text="Take out of the deal" variant="ghost" size="sm" color="danger" className="shop-ov-bin" aria-label={`Take ${item.name} out of the deal`} onClick={() => drop(set, id)}>
        <svg className="shop-ov-bin-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
      </Tooltip>
    </li>
  );
  const buying = Object.entries(take).map(([id, q]) => { const l = line(id); return dealRow(l?.item, id, q, setTake, l?.qty ?? 0, l?.priceCp ?? 0); }).filter(Boolean);
  const selling = Object.entries(give).map(([id, q]) => { const i = pack.find(x => x.id === id); return dealRow(i, id, q, setGive, i?.quantity ?? 0, view.buys[id] ?? 0); }).filter(Boolean);

  return (
    <div className="shop-ov-scrim" role="dialog" aria-modal="true" aria-label={`Trading at ${view.placeName}`}>
      <div className="shop-ov-panel">
        <header className="shop-ov-header">
          <div>
            <h2 className="shop-ov-title">{view.placeName}</h2>
            <p className="shop-ov-sub">
              {view.keeper} · {view.trades.join(' · ')}
              {view.priceModPct !== 0 && <span className="shop-ov-mod"> · prices {view.priceModPct > 0 ? '+' : ''}{view.priceModPct}%</span>}
            </p>
          </div>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={() => setView(null)} aria-label="Close">×</Button>
        </header>

        <nav className="sheet-tabs craft-tabbar" aria-label="Shop modes">
          {MODES.map(m => <Button key={m.key} variant="ghost" className={`sheet-tab${mode === m.key ? ' sheet-tab--active' : ''}`} aria-pressed={mode === m.key} onClick={() => setMode(m.key)}>{m.label}</Button>)}
        </nav>
        {mode === 'projects' && <ProjectList character={character} shopTrades={view.trades as Trade[]} />}
        {mode === 'commission' && <CommissionPanel character={character} view={view} />}

        {mode === 'trade' && <>
        <nav className="shop-ov-tabs" aria-label="Shop sections">
          {TABS.map(t => <Button key={t.key} variant={tab === t.key ? 'fill' : 'ghost'} size="sm" aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Button>)}
        </nav>

        <div className="shop-ov-grid">
          <section className={`shop-ov-col${tab === 'pack' ? ' shop-ov-col--active' : ''}`} aria-label="Your pack">
            <p className="shop-col-title">Your pack</p>
            <p className="shop-ov-purse">
              {DENOMINATIONS.map(d => <span key={d} className={`shop-ov-coin shop-ov-coin--${d}`}>{character[d] ?? 0} {COIN_ABBR[d]}</span>)}
            </p>
            <div className="shop-scroll">
              {pack.length === 0 && <p className="shop-inv-empty">Nothing to sell — equipped and stowed items stay put.</p>}
              {pack.map(item => {
                const each = view.buys[item.id];
                const left = item.quantity - (give[item.id] ?? 0);
                return (
                  <ShopItemCard key={item.id} item={item} proficient={isProficientWithItem(character, item)} className={each === undefined ? 'shop-ov-unwanted' : 'shop-item--draggable'}
                    {...(each !== undefined && left > 0 ? dragFrom({ side: 'give', id: item.id }) : {})}>
                    {item.quantity > 1 && <span className="shop-inv-item-qty">×{item.quantity}</span>}
                    {each === undefined
                      ? <span className="shop-ov-note">Won't buy</span>
                      : <>
                        <span className="shop-item-cost">{coinText(each)}</span>
                        <Button variant="ghost" className="shop-sell-btn" disabled={left <= 0} onClick={() => add(setGive, item.id, item.quantity)}>Offer</Button>
                      </>}
                  </ShopItemCard>
                );
              })}
            </div>
          </section>

          <section className={`shop-ov-col shop-ov-deal${tab === 'deal' ? ' shop-ov-col--active' : ''}${dragOver ? ' shop-ov-deal--over' : ''}`} aria-label="The deal"
            onDragOver={e => { if (picked(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
            onDrop={onDealDrop}>
            <p className="shop-col-title">The deal</p>
            {empty && <p className="shop-ov-drop-hint">Drag items here from either side, or use Offer and Want.</p>}

            <div className="shop-ov-side">
              <p className="shop-ov-side-title">You're buying <span className="shop-ov-side-sum">{coinText(theirs)}</span></p>
              {buying.length ? <ul className="shop-ov-deal-list">{buying}</ul> : <p className="shop-ov-empty">Pick from their wares.</p>}
            </div>

            <div className="shop-ov-side">
              <p className="shop-ov-side-title">You're selling <span className="shop-ov-side-sum">{coinText(mine - purseCp(typed))}</span></p>
              {selling.length ? <ul className="shop-ov-deal-list">{selling}</ul> : <p className="shop-ov-empty">Offer something from your pack.</p>}
            </div>

            <fieldset className="shop-ov-side shop-ov-coins">
              <legend className="shop-ov-side-title">Coin you put down <span className="shop-ov-side-sum">{coinText(purseCp(typed))}</span></legend>
              <div className="shop-ov-coin-row">
                {DENOMINATIONS.map(d => (
                  <div key={d} className={`shop-ov-coin-field shop-ov-coin--${d}`}>
                    <Input label={COIN_ABBR[d]} hint={`of ${character[d] ?? 0}`} type="number" min={0} max={character[d] ?? 0} step={1} inputMode="numeric"
                      value={typed[d] || ''} placeholder="0" disabled={!(character[d] ?? 0)} onChange={e => setCoin(d, e.target.value)} />
                  </div>
                ))}
              </div>
            </fieldset>

            {!empty && (
              <div className={`shop-ov-balance${diff < 0 ? ' shop-ov-balance--short' : ''}`} aria-live="polite">
                {diff < 0 && (fill
                  ? <>
                    <p className="shop-ov-balance-main">Left to pay: <strong>{coinText(-diff)}</strong></p>
                    <p className="shop-ov-balance-sub">From your purse: {coinsText(fill.coins)}{fill.changeCp > 0 && <> — they give back {coinsText(changeCoins(fill.changeCp))}</>}</p>
                    <Button variant="outline" size="sm" onClick={() => setCoins(addCoins(typed, fill.coins))}>Put it down</Button>
                  </>
                  : <p className="shop-ov-balance-main">Left to pay: <strong>{coinText(-diff)}</strong> — more than you have</p>)}
                {diff === 0 && <p className="shop-ov-balance-main">Even — nothing more to pay.</p>}
                {diff > 0 && <>
                  <p className="shop-ov-balance-main">They pay you: <strong>{coinsText(changeCoins(payout))}</strong></p>
                  {payout < diff && <p className="shop-ov-balance-sub">All they can spare — {coinText(diff - payout)} short of what it's worth.</p>}
                </>}
              </div>
            )}

            <Button className="shop-ov-trade" disabled={!canTrade} onClick={() => settled && send.trade(settled)}>
              {diff < 0 && fill ? `Pay ${coinsText(fill.coins)} & trade` : 'Trade'}
            </Button>

            {!empty && diff < 0 && (
              <div className="shop-ov-haggle">
                <p className="shop-ov-side-title">Or haggle for it as it stands</p>
                {view.haggle.locked
                  ? <p className="shop-ov-note">{view.keeper} won't haggle with you again today.</p>
                  : <div className="shop-ov-haggle-row">
                    <Select label="Approach" value={skill} onChange={e => setSkill(e.target.value as HaggleSkill)}>
                      {HAGGLE_SKILLS.map(s => <option key={s} value={s}>{s}</option>)}
                    </Select>
                    <Button variant="outline" onClick={() => send.haggle(proposal, skill)}>Haggle</Button>
                  </div>}
                {view.haggle.retries > 0 && !view.haggle.locked && <p className="shop-ov-note">Each try today makes them harder to move.</p>}
              </div>
            )}

            {view.haggle.last && <p className="shop-ov-last" aria-live="polite">{view.haggle.last}</p>}
            {counter && (
              <div className="shop-ov-counter">
                <p>Their offer: the same, for {coinsText(counter.giveCoins)} from you{purseCp(counter.takeCoins) > 0 && <> and {coinsText(counter.takeCoins)} back</>}.</p>
                <Button variant="outline" disabled={!holdsCoins(character, counter.giveCoins)} onClick={() => send.trade(counter)}>Accept their offer</Button>
              </div>
            )}
            {!empty && <Button variant="ghost" size="sm" onClick={clear}>Clear the deal</Button>}
          </section>

          <section className={`shop-ov-col${tab === 'wares' ? ' shop-ov-col--active' : ''}`} aria-label="Their wares">
            <p className="shop-col-title">Their wares</p>
            <p className="shop-ov-purse">
              {DENOMINATIONS.map(d => <span key={d} className={`shop-ov-coin shop-ov-coin--${d}`}>{theirPurse[d] ?? 0} {COIN_ABBR[d]}</span>)}
            </p>
            <ShopBrowser entries={view.stock} itemOf={l => l.item} proficient={item => isProficientWithItem(character, item)} emptyText="Sold out for the week."
              render={l => (
                <ShopItemCard key={l.item.id} item={l.item} proficient={isProficientWithItem(character, l.item)} className="shop-item--draggable"
                  {...((take[l.item.id] ?? 0) < l.qty ? dragFrom({ side: 'take', id: l.item.id }) : {})}>
                  <span className="shop-item-cost">{coinText(l.priceCp)}{l.item.quantity > 1 && <span className="shop-ov-pack"> / {l.item.quantity}</span>}</span>
                  <span className="shop-ov-note">{l.qty} in stock</span>
                  <Button variant="ghost" className="shop-buy-btn" disabled={(take[l.item.id] ?? 0) >= l.qty} onClick={() => add(setTake, l.item.id, l.qty)}>Want</Button>
                </ShopItemCard>
              )} />
          </section>
        </div>
        </>}
      </div>
    </div>
  );
}
