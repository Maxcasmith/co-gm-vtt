// The in-game shop (Max, 2026-11-04): opened by the server when a player talking with a shopkeeper asks to trade
// (api shops/). Three columns: your pack and purse, the deal on the table, their wares and purse. Pick from either
// side into the deal; Trade settles any difference in coin, Haggle puts the deal to them as it stands on a Charisma
// check. Below 900px the columns become tabs. The server checks everything — prices here are its own.
import { useEffect, useState } from 'react';
import type { Character, HaggleSkill, Item, ShopProposal, ShopView } from 'shared';
import { HAGGLE_SKILLS, coinText, isContainer, isProficientWithItem, purseCp } from 'shared';
import { dispatch, on } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { CATEGORY_LABELS, CATEGORY_ORDER, ShopItemCard, categoryOf } from './ShopItemCard.tsx';

type Picks = Record<string, number>;
type Tab = 'pack' | 'deal' | 'wares';
const TABS: { key: Tab; label: string }[] = [{ key: 'pack', label: 'Your pack' }, { key: 'deal', label: 'The deal' }, { key: 'wares', label: 'Their wares' }];

const COINS = [['platinum', 'pp'], ['gold', 'gp'], ['electrum', 'ep'], ['silver', 'sp'], ['bronze', 'cp']] as const;
/** "1.5" gp in the coin field → 150 cp. */
const toCp = (gp: string) => Math.max(0, Math.round((Number(gp) || 0) * 100));
const sum = (picks: Picks, price: (id: string) => number) => Object.entries(picks).reduce((n, [id, q]) => n + price(id) * q, 0);
const listOf = (picks: Picks) => Object.entries(picks).filter(([, q]) => q > 0).map(([itemId, qty]) => ({ itemId, qty }));

export default function ShopOverlay({ character }: { character: Character }) {
  const [view, setView] = useState<ShopView | null>(null);
  const [give, setGive] = useState<Picks>({});
  const [take, setTake] = useState<Picks>({});
  const [giveGp, setGiveGp] = useState('');
  const [takeGp, setTakeGp] = useState('');
  const [skill, setSkill] = useState<HaggleSkill>('Persuasion');
  const [tab, setTab] = useState<Tab>('wares');

  const clear = () => { setGive({}); setTake({}); setGiveGp(''); setTakeGp(''); };
  useEffect(() => on('vtt:shop:open', v => { setView(v); clear(); setTab('wares'); }), []);
  useEffect(() => on('vtt:shop:update', v => {
    setView(prev => prev && prev.placeSlug === v.placeSlug ? v : prev);
    // Whatever was traded away is gone from the deal; a refused deal stays to be revised.
    const inv = new Map((character.inventory ?? []).map(i => [i.id, i.quantity]));
    setTake(prev => Object.fromEntries(Object.entries(prev).filter(([id, q]) => q <= (v.stock.find(l => l.item.id === id)?.qty ?? 0))));
    setGive(prev => Object.fromEntries(Object.entries(prev).filter(([id, q]) => q <= (inv.get(id) ?? 0))));
  }), [character.inventory]);
  useEffect(() => on('vtt:shop:close', () => setView(null)), []);
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setView(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  if (!view) return null;

  const equipped = new Set(Object.values(character.equipment ?? {}).filter(Boolean));
  const pack = (character.inventory ?? []).filter(i => !equipped.has(i.id) && !isContainer(i));
  const line = (id: string) => view.stock.find(l => l.item.id === id);
  const giveCp = toCp(giveGp), takeCp = toCp(takeGp);
  const mine = sum(give, id => view.buys[id] ?? 0) + giveCp;
  const theirs = sum(take, id => line(id)?.priceCp ?? 0) + takeCp;
  const diff = mine - theirs;
  const purse = purseCp(character);
  const theyCanPay = view.purseCp + giveCp - takeCp;
  const proposal: ShopProposal = { give: listOf(give), giveCp, take: listOf(take), takeCp };
  const empty = !proposal.give.length && !proposal.take.length;
  // Trade settles the difference in coin: short, you pay it; over, they pay it as far as their purse goes.
  const settled: ShopProposal = diff < 0 ? { ...proposal, giveCp: giveCp - diff } : { ...proposal, takeCp: takeCp + Math.min(diff, Math.max(0, theyCanPay)) };
  const canTrade = !empty && settled.giveCp <= purse;
  const counter = view.haggle.counter;

  const add = (set: typeof setGive, id: string, max: number) => set(p => ({ ...p, [id]: Math.min(max, (p[id] ?? 0) + 1) }));
  const sub = (set: typeof setGive, id: string) => set(p => ({ ...p, [id]: Math.max(0, (p[id] ?? 0) - 1) }));
  const trade = (p: ShopProposal) => dispatch('vtt:shop:trade', { characterId: character.id, proposal: p });

  const dealRow = (item: Item | undefined, id: string, qty: number, set: typeof setGive, max: number, each: number) => item && qty > 0 && (
    <li key={id} className="shop-ov-deal-row">
      <span className="shop-ov-deal-name">{item.name}{qty > 1 && ` ×${qty}`}</span>
      <span className="shop-ov-deal-price">{coinText(each * qty)}</span>
      <Button variant="ghost" size="sm" aria-label={`One less ${item.name}`} onClick={() => sub(set, id)}>−</Button>
      <Button variant="ghost" size="sm" aria-label={`One more ${item.name}`} disabled={qty >= max} onClick={() => add(set, id, max)}>+</Button>
    </li>
  );

  const wares = CATEGORY_ORDER.map(key => ({ key, label: CATEGORY_LABELS[key], lines: view.stock.filter(l => categoryOf(l.item) === key) })).filter(g => g.lines.length);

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

        <nav className="shop-ov-tabs" aria-label="Shop sections">
          {TABS.map(t => <Button key={t.key} variant={tab === t.key ? 'fill' : 'ghost'} size="sm" aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Button>)}
        </nav>

        <div className="shop-ov-grid">
          <section className={`shop-ov-col${tab === 'pack' ? ' shop-ov-col--active' : ''}`} aria-label="Your pack">
            <p className="shop-col-title">Your pack</p>
            <p className="shop-ov-purse">
              {COINS.map(([k, label]) => <span key={k} className={`shop-ov-coin shop-ov-coin--${k}`}>{character[k] ?? 0} {label}</span>)}
            </p>
            <div className="shop-scroll">
              {pack.length === 0 && <p className="shop-inv-empty">Nothing to sell — equipped and stowed items stay put.</p>}
              {pack.map(item => {
                const each = view.buys[item.id];
                const left = item.quantity - (give[item.id] ?? 0);
                return (
                  <ShopItemCard key={item.id} item={item} proficient={isProficientWithItem(character, item)} className={each === undefined ? 'shop-ov-unwanted' : ''}>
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

          <section className={`shop-ov-col shop-ov-deal${tab === 'deal' ? ' shop-ov-col--active' : ''}`} aria-label="The deal">
            <p className="shop-col-title">The deal</p>
            <div className="shop-ov-side">
              <p className="shop-ov-side-title">You give</p>
              <ul className="shop-ov-deal-list">
                {Object.entries(give).map(([id, q]) => { const i = pack.find(x => x.id === id); return dealRow(i, id, q, setGive, i?.quantity ?? 0, view.buys[id] ?? 0); })}
              </ul>
              <Input label="Coin (gp)" type="number" min={0} step={0.01} inputMode="decimal" value={giveGp} onChange={e => setGiveGp(e.target.value)} />
            </div>
            <div className="shop-ov-side">
              <p className="shop-ov-side-title">You get</p>
              <ul className="shop-ov-deal-list">
                {Object.entries(take).map(([id, q]) => { const l = line(id); return dealRow(l?.item, id, q, setTake, l?.qty ?? 0, l?.priceCp ?? 0); })}
              </ul>
              <Input label="Coin (gp)" type="number" min={0} step={0.01} inputMode="decimal" value={takeGp} onChange={e => setTakeGp(e.target.value)} />
            </div>

            <dl className="shop-ov-tally">
              <div><dt>Your side</dt><dd>{coinText(mine)}</dd></div>
              <div><dt>Their side</dt><dd>{coinText(theirs)}</dd></div>
              <div className={diff < 0 ? 'shop-ov-tally--short' : 'shop-ov-tally--fair'}><dt>{diff < 0 ? 'Short' : 'Over'}</dt><dd>{coinText(Math.abs(diff))}</dd></div>
            </dl>

            <Button disabled={!canTrade} onClick={() => trade(settled)}>
              {diff < 0 ? `Pay ${coinText(-diff)} more & trade` : settled.takeCp > takeCp ? `Trade · receive ${coinText(settled.takeCp - takeCp)}` : 'Trade'}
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
                    <Button variant="outline" onClick={() => dispatch('vtt:shop:haggle', { characterId: character.id, proposal, skill })}>Haggle</Button>
                  </div>}
                {view.haggle.retries > 0 && !view.haggle.locked && <p className="shop-ov-note">Each try today makes them harder to move.</p>}
              </div>
            )}

            {view.haggle.last && <p className="shop-ov-last" aria-live="polite">{view.haggle.last}</p>}
            {counter && (
              <div className="shop-ov-counter">
                <p>Their offer: the same, with {coinText(counter.giveCp)} from you.</p>
                <Button variant="outline" disabled={counter.giveCp > purse} onClick={() => trade(counter)}>Accept their offer</Button>
              </div>
            )}
            {!empty && <Button variant="ghost" size="sm" onClick={clear}>Clear the deal</Button>}
          </section>

          <section className={`shop-ov-col${tab === 'wares' ? ' shop-ov-col--active' : ''}`} aria-label="Their wares">
            <p className="shop-col-title">Their wares</p>
            <p className="shop-ov-purse"><span className="shop-ov-coin shop-ov-coin--gold">{coinText(view.purseCp)} to spend</span></p>
            <div className="shop-scroll">
              {wares.length === 0 && <p className="shop-inv-empty">Sold out for the week.</p>}
              {wares.map(g => (
                <div key={g.key} className="shop-category-group">
                  <p className="shop-category-title">{g.label}</p>
                  {g.lines.map(l => (
                    <ShopItemCard key={l.item.id} item={l.item} proficient={isProficientWithItem(character, l.item)}>
                      <span className="shop-item-cost">{coinText(l.priceCp)}{l.item.quantity > 1 && <span className="shop-ov-pack"> / {l.item.quantity}</span>}</span>
                      <span className="shop-ov-note">{l.qty} in stock</span>
                      <Button variant="ghost" className="shop-buy-btn" disabled={(take[l.item.id] ?? 0) >= l.qty} onClick={() => add(setTake, l.item.id, l.qty)}>Want</Button>
                    </ShopItemCard>
                  ))}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
