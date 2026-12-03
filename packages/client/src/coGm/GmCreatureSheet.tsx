import type { EnemyStatBlock, GmCreatureTurn } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  turn: GmCreatureTurn;
  block: EnemyStatBlock | undefined;
  /** The token the GM clicked on the map. */
  target: { id: string; name: string } | null;
  onAttack: (index: number) => void;
  onAction: (actionId: string) => void;
  onAuto: () => void;
  onEnd: () => void;
}

/** The creature whose turn waits on the GM: what it has left, its attacks and actions, Auto and End Turn. */
export default function GmCreatureSheet({ turn, block, target, onAttack, onAction, onAuto, onEnd }: Props) {
  const canSwing = !!target && (turn.swingsLeft > 0 || !turn.actionUsed);
  const canAct = !!target && !turn.actionUsed;
  return (
    <section className="gm-panel gm-sheet" aria-label="Creature turn">
      <h2 className="gm-panel-title">{turn.name}</h2>
      {block && <p className="gm-sheet-stats">AC {block.ac} · {block.hp} HP · Speed {block.speed} ft</p>}
      <p>{turn.movementLeftFt} ft of movement left</p>
      {turn.actionUsed && turn.swingsLeft > 0 && <p>{turn.swingsLeft} more swing{turn.swingsLeft === 1 ? '' : 's'}</p>}
      <p className={target ? '' : 'gm-hint'}>{target ? `Target: ${target.name}` : 'Click a token on the map to target it.'}</p>
      <div className="gm-sheet-moves">
        {block?.attacks.map((a, i) => (
          <Button key={a.name} variant="outline" disabled={!canSwing} onClick={() => onAttack(i)}>
            {a.name} <span className="gm-move-detail">+{a.bonus} · {a.damage}</span>
          </Button>
        ))}
        {block?.actions?.map(a => {
          const recharging = turn.recharging.includes(a.id);
          return (
            <Button key={a.id} variant="outline" color="secondary" disabled={!canAct || recharging} onClick={() => onAction(a.id)}>
              {a.name} {recharging && <span className="gm-move-detail">Recharging</span>}
            </Button>
          );
        })}
      </div>
      <div className="gm-sheet-turn">
        <Button variant="outline" color="secondary" onClick={onAuto}>Auto</Button>
        <Button onClick={onEnd}>End Turn</Button>
      </div>
    </section>
  );
}
