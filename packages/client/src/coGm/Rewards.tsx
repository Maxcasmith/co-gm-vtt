import { useCallback, useEffect, useId, useState } from 'react';
import { COIN_ABBR, DENOMINATIONS, type Coins, type CurrencyDenomination, type GmMagicItemEntry, type Item } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import { useHeld } from './useHeld.ts';

export interface PartyMember { id: string; name: string; level?: number }

export type Gift = { player: string; item?: string; magicItemId?: string; coins?: Coins };
type Kind = 'xp' | 'currency' | 'item';

interface Props {
  campaignId: string;
  platform: Platform;
  party: PartyMember[];
  onGive: (gift: Gift) => void;
  onAward: (characterIds: string[], amount: number) => void;
}

const EVERYONE = '';
const wholeOf = (text: string) => { const n = Number(text); return text !== '' && Number.isInteger(n) && n > 0 ? n : 0; };

/** The Rewards window (Max, 2026-12-11): who (a hero, or everyone), what (XP, coins of any denomination, or an item —
 * off the shops' list or the game's magic items, searched by name), and Give. Everyone gets one gift each. */
export default function Rewards({ campaignId, platform, party, onGive, onAward }: Props) {
  const listId = useId();
  // The form, held on this device (useHeld) till given.
  const [who, setWho] = useHeld(campaignId, 'rewards:who', EVERYONE);
  const [kind, setKind] = useHeld<Kind>(campaignId, 'rewards:kind', 'xp');
  const [xp, setXp] = useHeld(campaignId, 'rewards:xp', '');
  const [coins, setCoins] = useHeld<Partial<Record<CurrencyDenomination, string>>>(campaignId, 'rewards:coins', {});
  const [itemName, setItemName] = useHeld(campaignId, 'rewards:item', '');
  const [items, setItems] = useState<Pick<Item, 'id' | 'name'>[]>([]);
  const [magic, setMagic] = useState<GmMagicItemEntry[]>([]);
  // The library changes while the seat is open (the item builder saves to it), so it's read again on each search.
  const loadMagic = useCallback(() => { void gmFetch<GmMagicItemEntry[]>(campaignId, 'magic-items', platform).then(setMagic, () => {}); }, [campaignId, platform]);
  useEffect(() => {
    void gmFetch<Item[]>(campaignId, 'items', platform).then(setItems, () => {});
    loadMagic();
  }, [campaignId, platform, loadMagic]);

  const targets = who === EVERYONE ? party : party.filter(m => m.id === who);
  const amount = wholeOf(xp);
  const purse: Coins = Object.fromEntries(DENOMINATIONS.filter(d => wholeOf(coins[d] ?? '')).map(d => [d, wholeOf(coins[d]!)]));
  // A magic item wins a name both lists have: it's the GM's own.
  const wanted = itemName.trim().toLowerCase();
  const pickedMagic = wanted ? magic.find(m => m.name.toLowerCase() === wanted) : undefined;
  const pickedItem = wanted && !pickedMagic ? items.find(i => i.name.toLowerCase() === wanted) : undefined;
  const ready = targets.length > 0 && (kind === 'xp' ? amount > 0 : kind === 'currency' ? Object.keys(purse).length > 0 : !!(pickedMagic || pickedItem));

  const give = () => {
    if (kind === 'xp') { onAward(targets.map(m => m.id), amount); setXp(''); return; }
    const gift = kind === 'currency' ? { coins: purse } : pickedMagic ? { magicItemId: pickedMagic.id } : { item: pickedItem!.name };
    for (const m of targets) onGive({ player: m.name, ...gift });
    if (kind === 'currency') setCoins({}); else setItemName('');
  };

  return (
    <section className="gm-panel gm-rewards" aria-label="Rewards">
      <div className="gm-row">
        <select className="modal-input" aria-label="To" value={who} onChange={e => setWho(e.target.value)}>
          <option value={EVERYONE}>Everyone</option>
          {party.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <select className="modal-input" aria-label="Reward" value={kind} onChange={e => setKind(e.target.value as Kind)}>
          <option value="xp">XP</option>
          <option value="currency">Currency</option>
          <option value="item">Item</option>
        </select>
      </div>
      {kind === 'xp' && (
        <input type="number" min={1} className="modal-input" aria-label="XP" placeholder="XP" value={xp} onChange={e => setXp(e.target.value)} />
      )}
      {kind === 'currency' && (
        <div className="gm-rewards-coins">
          {DENOMINATIONS.map(d => (
            <label key={d} className="gm-rewards-coin">
              <span>{COIN_ABBR[d]}</span>
              <input type="number" min={0} className="modal-input" aria-label={d} value={coins[d] ?? ''} onChange={e => setCoins(c => ({ ...c, [d]: e.target.value }))} />
            </label>
          ))}
        </div>
      )}
      {kind === 'item' && (
        <>
          <input className="modal-input" type="search" list={listId} aria-label="Item" placeholder="Search items…" value={itemName}
            onFocus={loadMagic} onChange={e => setItemName(e.target.value)} />
          <datalist id={listId}>
            {magic.map(m => <option key={`magic-${m.id}`} value={m.name} label="Magic item" />)}
            {items.map(i => <option key={i.id} value={i.name} />)}
          </datalist>
        </>
      )}
      <Button disabled={!ready} onClick={give}>Give</Button>
    </section>
  );
}
