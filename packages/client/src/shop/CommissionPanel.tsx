// The shop overlay's Commission tab (api shops/trade.ts commission/collect): what this shop makes to order at its price and
// how many days it takes, and your orders here — Collect once the world clock reaches them.
import { useState } from 'react';
import type { Character, ShopView } from 'shared';
import { coinText } from 'shared';
import { dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';

export function CommissionPanel({ character, view }: { character: Character; view: ShopView }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const offers = q ? view.commissions.filter(c => c.name.toLowerCase().includes(q)) : view.commissions;
  return (
    <>
      <section className="craft-projects" aria-label="Your orders">
        <p className="shop-col-title">Your orders here</p>
        {view.orders.length === 0 && <p className="craft-empty">Nothing on order.</p>}
        <ul className="craft-list">
          {view.orders.map(o => (
            <li key={o.id} className="craft-row">
              <span className="craft-name">{o.label}</span>
              <span className="craft-meta">{o.ready ? 'Ready' : 'Being made'}</span>
              <span />
              <Button size="sm" variant="ghost" disabled={!o.ready} onClick={() => dispatch('vtt:shop:collect', { characterId: character.id, orderId: o.id })}>Collect</Button>
            </li>
          ))}
        </ul>
      </section>
      <nav className="craft-tabs" aria-label="Search commissions">
        <p className="shop-col-title">{view.keeper} can make</p>
        <input className="craft-search" type="search" placeholder="Search" aria-label="Search what they make" value={search} onChange={e => setSearch(e.target.value)} />
      </nav>
      <ul className="craft-list">
        {offers.length === 0 && <li className="craft-empty">They don't make anything to order.</li>}
        {offers.map(c => (
          <li key={c.recipeId} className="craft-row">
            <span className="craft-name">{c.name}</span>
            <span className="craft-meta">{coinText(c.priceCp)}</span>
            <span className="craft-meta">ready in {c.days} day{c.days === 1 ? '' : 's'}</span>
            <Button size="sm" variant="ghost" onClick={() => {
              if (window.confirm(`Commission ${c.name} for ${coinText(c.priceCp)}? Paid now; ready in ${c.days} day${c.days === 1 ? '' : 's'}, collected here.`)) dispatch('vtt:shop:commission', { characterId: character.id, recipeId: c.recipeId });
            }}>Order</Button>
          </li>
        ))}
      </ul>
    </>
  );
}
