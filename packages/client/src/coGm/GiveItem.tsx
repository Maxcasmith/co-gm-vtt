import { useCallback, useEffect, useState } from 'react';
import type { GmMagicItemEntry, Item } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import type { PartyMember } from './AwardXp.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  party: PartyMember[];
  onGive: (gift: { player: string; item?: string; magicItemId?: string; gold?: number }) => void;
}

/** Hands a player an item off the equipment list or a magic item from the game's library (chunk 3b), and/or gold. */
const MAGIC = 'magic:';
export default function GiveItem({ campaignId, platform, party, onGive }: Props) {
  const [items, setItems] = useState<Pick<Item, 'id' | 'name'>[]>([]);
  const [magic, setMagic] = useState<GmMagicItemEntry[]>([]);
  const [player, setPlayer] = useState('');
  const [item, setItem] = useState('');
  const [gold, setGold] = useState('');
  // The library changes while the seat is open (the item builder saves to it), so it's read again on each pick.
  const loadMagic = useCallback(() => { void gmFetch<GmMagicItemEntry[]>(campaignId, 'magic-items', platform).then(setMagic, () => {}); }, [campaignId, platform]);
  useEffect(() => {
    void gmFetch<Item[]>(campaignId, 'items', platform).then(setItems, () => {});
    loadMagic();
  }, [campaignId, platform, loadMagic]);

  const who = player || party[0]?.name || '';
  const gp = Number(gold);
  const hasGold = gold !== '' && Number.isInteger(gp) && gp > 0;
  const give = () => {
    const thing = !item ? {} : item.startsWith(MAGIC) ? { magicItemId: item.slice(MAGIC.length) } : { item };
    onGive({ player: who, ...thing, ...(hasGold ? { gold: gp } : {}) });
    setItem(''); setGold('');
  };

  return (
    <section className="gm-panel" aria-label="Give an item">
      <h2 className="gm-panel-title">Give</h2>
      <div className="gm-row">
        <select className="modal-input" aria-label="To" value={who} onChange={e => setPlayer(e.target.value)}>
          {party.map(m => <option key={m.id} value={m.name}>{m.name}</option>)}
        </select>
        <select className="modal-input" aria-label="Item" value={item} onFocus={loadMagic} onChange={e => setItem(e.target.value)}>
          <option value="">No item</option>
          {magic.length > 0 && <optgroup label="Magic items">{magic.map(m => <option key={m.id} value={`${MAGIC}${m.id}`}>{m.name}</option>)}</optgroup>}
          {items.map(i => <option key={i.id} value={i.name}>{i.name}</option>)}
        </select>
        <input type="number" min={1} className="modal-input" aria-label="Gold" placeholder="Gold" value={gold} onChange={e => setGold(e.target.value)} />
        <Button disabled={!who || (!item && !hasGold)} onClick={give}>Give</Button>
      </div>
    </section>
  );
}
