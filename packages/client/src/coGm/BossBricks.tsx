import { BOSS_BRICKS, type BossBrick, type BossPrice } from 'shared';
import { Button } from '../components/Button/Button.tsx';

export const BRICK_LABEL: Record<BossBrick, string> = {
  hp: 'HP', ac: 'AC', hit: 'To-hit', dmg: 'Damage', resist: 'Resistance', action: 'Action', setpiece: 'Set piece',
  setback: 'Setback', legendary: 'Legendary action', lres: 'Legendary resistance', lair: 'Lair action',
};

interface Props {
  bought: Record<BossBrick, number>;
  /** The last price: what each brick cost and what one more would. Stale once anything is bought, until Price. */
  price: BossPrice | null;
  onBuy: (brick: BossBrick, by: 1 | -1) => void;
}

/** To-hit and damage are bought by writing its attacks (UnitAttacks): their cost is shown, not a step to buy. */
const BOUGHT_HERE = BOSS_BRICKS.filter(b => b !== 'hit' && b !== 'dmg');

/** What the GM buys, brick by brick: any count, none capped (docs/CO-GM.md, chunk 2c). */
export default function BossBricks({ bought, price, onBuy }: Props) {
  return (
    <div className="gm-boss-bricks">
      {BOUGHT_HERE.map(b => {
        const label = BRICK_LABEL[b];
        return (
          <div key={b} className="gm-boss-brick">
            <span className="gm-pick-name">{label}</span>
            <Button size="sm" variant="ghost" aria-label={`Sell ${label}`} disabled={!bought[b]} onClick={() => onBuy(b, -1)}>−</Button>
            <span aria-label={`${label} bought`}>{bought[b]}</span>
            <Button size="sm" variant="ghost" aria-label={`Buy ${label}`} onClick={() => onBuy(b, 1)}>+</Button>
            {price && <span className="gm-move-detail">{`${price.spentOn[b]} spent · next ${price.next[b]}`}</span>}
          </div>
        );
      })}
      {price && <p className="gm-hint">{`Its attacks: ${price.spentOn.hit + price.spentOn.dmg} spent`}</p>}
    </div>
  );
}
