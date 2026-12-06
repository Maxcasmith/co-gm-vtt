import { UNIT_AC_MIN, unitStepFloor, type GmUnitPrice, type GmUnitUpgrades } from 'shared';
import { Button } from '../components/Button/Button.tsx';

/** What a unit's own purse buys by hand; its actions are bought by writing them. */
const STEPS: [Exclude<keyof GmUnitUpgrades, 'actions'>, string][] = [['hp', 'HP'], ['ac', 'AC'], ['hit', 'To-hit'], ['dmg', 'Damage']];

interface Props {
  upgrades: GmUnitUpgrades;
  /** The last price: what one more step of each would cost. Stale once anything is bought, until Price. */
  price: GmUnitPrice | null;
  onBuy: (step: keyof GmUnitUpgrades, by: 1 | -1) => void;
}

/** A unit's steps, bought one at a time out of its purse (docs/CO-GM.md, Encounter Design) — any count up, and down to
 * UNIT_STEP_MIN (AC: until it reaches UNIT_AC_MIN): a step below zero makes it weaker than it comes and gives budget back. */
export default function UnitBricks({ upgrades, price, onBuy }: Props) {
  const atFloor = (k: keyof GmUnitUpgrades) => upgrades[k] <= unitStepFloor(k) || (k === 'ac' && (!price || price.numbers.ac <= UNIT_AC_MIN));
  return (
    <div className="gm-boss-bricks">
      {STEPS.map(([k, label]) => (
        <div key={k} className="gm-boss-brick">
          <span className="gm-pick-name">{label}</span>
          <Button size="sm" variant="ghost" aria-label={`Sell ${label}`} disabled={atFloor(k)} onClick={() => onBuy(k, -1)}>−</Button>
          <span aria-label={`${label} bought`}>{upgrades[k]}</span>
          <Button size="sm" variant="ghost" aria-label={`Buy ${label}`} onClick={() => onBuy(k, 1)}>+</Button>
          {price && <span className="gm-move-detail">{`next ${price.next[k]}`}</span>}
        </div>
      ))}
    </div>
  );
}
