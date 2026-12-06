import { LEGENDARY_OPTIONS, type EnemyStatBlock, type LegendaryOption } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  boss: EnemyStatBlock;
  /** The token the GM clicked on the map. */
  target: { id: string; name: string } | null;
  onSetback: () => void;
  onLegendary: (option: LegendaryOption, targetId: string) => void;
}

const OPTION_LABEL: Record<LegendaryOption, string> = { strike: 'Strike', cast: 'Cast', move: 'Move' };

/** A boss's controls, any time in its fight (docs/CO-GM.md, chunk 2c): its setbacks and the HP each fires at, a button
 * to fire the next one now, and a legendary action queued on the target for after the current turn. */
export default function GmBossControls({ boss, target, onSetback, onLegendary }: Props) {
  return (
    <section className="gm-panel gm-boss" aria-label={`${boss.name}, boss`}>
      <h2 className="gm-panel-title">{boss.name}</h2>
      {!!boss.setbacks?.length && (
        <>
          <ul className="gm-boss-setbacks">
            {boss.setbacks.map(s => (
              <li key={s.name}>{s.atHp !== undefined ? `${s.name} at ${Math.round(s.atHp * 100)}% HP` : `${s.name} at an even split`}</li>
            ))}
          </ul>
          <Button size="sm" variant="outline" color="secondary" onClick={onSetback}>Fire Next Setback</Button>
        </>
      )}
      {!!boss.legendaryActions && (
        <div className="gm-sheet-moves">
          {LEGENDARY_OPTIONS.map(o => (
            <Button key={o} size="sm" variant="outline" disabled={!target} onClick={() => target && onLegendary(o, target.id)}>
              {`Legendary: ${OPTION_LABEL[o]}`}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
