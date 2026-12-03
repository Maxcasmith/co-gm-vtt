import { useEffect, useState } from 'react';
import type { Item } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import type { PartyMember } from './AwardXp.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  party: PartyMember[];
  onGive: (gift: { player: string; item?: string; gold?: number }) => void;
}

/** Hands a player an item off the equipment list, or gold. */
export default function GiveItem({ campaignId, platform, party, onGive }: Props) {
  const [items, setItems] = useState<Pick<Item, 'id' | 'name'>[]>([]);
  const [player, setPlayer] = useState('');
  const [item, setItem] = useState('');
  const [gold, setGold] = useState('');
  useEffect(() => { void gmFetch<Item[]>(campaignId, 'items', platform).then(setItems, () => {}); }, [campaignId, platform]);

  const who = player || party[0]?.name || '';
  const gp = Number(gold);
  const hasGold = gold !== '' && Number.isInteger(gp) && gp > 0;
  const give = () => {
    onGive({ player: who, ...(item ? { item } : {}), ...(hasGold ? { gold: gp } : {}) });
    setItem(''); setGold('');
  };

  return (
    <section className="gm-panel" aria-label="Give an item">
      <h2 className="gm-panel-title">Give</h2>
      <div className="gm-row">
        <select className="modal-input" aria-label="To" value={who} onChange={e => setPlayer(e.target.value)}>
          {party.map(m => <option key={m.id} value={m.name}>{m.name}</option>)}
        </select>
        <select className="modal-input" aria-label="Item" value={item} onChange={e => setItem(e.target.value)}>
          <option value="">No item</option>
          {items.map(i => <option key={i.id} value={i.name}>{i.name}</option>)}
        </select>
        <input type="number" min={1} className="modal-input" aria-label="Gold" placeholder="Gold" value={gold} onChange={e => setGold(e.target.value)} />
        <Button disabled={!who || (!item && !hasGold)} onClick={give}>Give</Button>
      </div>
    </section>
  );
}
