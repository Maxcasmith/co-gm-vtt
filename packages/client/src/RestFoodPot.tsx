import { useEffect, useState } from 'react';
import type { Character, RestFoodPot as Pot, ShopPick } from 'shared';
import { foodPointsOf } from 'shared';
import { on, dispatch } from './events.ts';
import { Button } from './components/Button/Button.tsx';

interface Props { character: Character; locked: boolean }

/** The Long Rest's shared food pot (api socketHandlers/rest.ts, shared rules/food.ts): what you put in from your
 * pack, and where the whole party's stands. The server's pot is the only copy — your picks are read back from it. */
export default function RestFoodPot({ character, locked }: Props) {
  const [pot, setPot] = useState<Pot | null>(null);
  useEffect(() => on('vtt:rest:food:update', setPot), []);
  // Ask where it stands — someone may have put food in before this modal opened.
  useEffect(() => { dispatch('vtt:rest:food', {}); }, []);
  if (!pot) return null;

  const mine = pot.byCharacter.find(b => b.characterId === character.id)?.picks ?? [];
  const qtyOf = (id: string) => mine.find(p => p.itemId === id)?.qty ?? 0;
  const food = (character.inventory ?? []).filter(i => foodPointsOf(i) > 0);
  const short = pot.target - pot.total;

  function change(id: string, qty: number) {
    const picks: ShopPick[] = [...mine.filter(p => p.itemId !== id), ...(qty > 0 ? [{ itemId: id, qty }] : [])];
    dispatch('vtt:rest:food', { picks });
  }

  return (
    <section className="rest-food">
      <div className="rest-food-head">
        <span className="rest-food-title">Provisions</span>
        <span className="rest-food-total">
          <span className={`rest-food-total-value${short > 0 ? '' : ' rest-food-total-value--fed'}`}>{pot.total}</span>
          <span className="rest-food-total-of"> / {pot.target} pts</span>
        </span>
      </div>
      <meter className={`rest-food-meter${short > 0 ? '' : ' rest-food-meter--fed'}`} min={0} max={Math.max(1, pot.target)} value={pot.total} />
      {pot.byCharacter.length > 0 && (
        <div className="rest-food-shares">
          {pot.byCharacter.map(b => (
            <span className="rest-food-share" key={b.characterId}>
              {b.name}<span className="rest-food-share-pts">{b.points}</span>
            </span>
          ))}
        </div>
      )}
      <div className="rest-food-list">
        {food.length === 0 && <p className="rest-food-empty">Your pack holds no food.</p>}
        {food.map(item => {
          const qty = qtyOf(item.id);
          return (
            <div className={`rest-food-item${qty > 0 ? ' rest-food-item--in' : ''}`} key={item.id}>
              <span className="rest-food-item-name">{item.name}</span>
              <span className="rest-food-item-pts">{foodPointsOf(item)} pts</span>
              <div className="rest-food-stepper">
                <Button variant="ghost" className="rest-hitdice-btn" aria-label={`Put in less ${item.name}`} disabled={locked || qty === 0} onClick={() => change(item.id, qty - 1)}>−</Button>
                <span className="rest-food-qty">{qty}<span className="rest-food-qty-of">/{item.quantity}</span></span>
                <Button variant="ghost" className="rest-hitdice-btn" aria-label={`Put in more ${item.name}`} disabled={locked || qty >= item.quantity} onClick={() => change(item.id, qty + 1)}>+</Button>
              </div>
            </div>
          );
        })}
      </div>
      <p className={`rest-food-status rest-food-status--${short > 0 ? 'short' : 'fed'}`}>
        {short > 0
          ? `${short} pts short. Nobody eats, and everyone taking a Long Rest gains a level of Exhaustion.`
          : 'Enough food. Everything in the pot is eaten.'}
      </p>
    </section>
  );
}
