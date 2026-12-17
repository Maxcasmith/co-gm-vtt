import type { Setback } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  setbacks: Setback[];
  onChange: (setbacks: Setback[]) => void;
  /** The AI turns one setback's words into the game's commands; absent while Encounters and Bosses is off. */
  onAiCommands?: (index: number) => void;
}

const BLANK: Setback = { name: '', line: '', idea: '', commands: [] };
/** A command, plainly: when it happens and what it changes (api combat/setbackCommands.ts). */
const commandText = (c: Setback['commands'][number]) => `${c.when.replace(/_/g, ' ')}: ${Object.keys(c.effect).join(', ')}${c.rounds ? ` for ${c.rounds} rounds` : ''}`;

/** The boss's setbacks, built by hand (docs/CO-GM.md, chunk 2c): its name, what it says, what changes, the share of
 * its HP it fires at (an even split when left empty) and its commands — each removable. */
export default function BossSetbacks({ setbacks, onChange, onAiCommands }: Props) {
  const set = (i: number, patch: Partial<Setback>) => onChange(setbacks.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const fireAt = (i: number, value: string) => {
    const { atHp: _, ...rest } = setbacks[i]!;
    const pct = Math.round(Number(value));
    onChange(setbacks.map((s, j) => (j !== i ? s : value === '' || !pct ? rest : { ...rest, atHp: Math.min(99, Math.max(1, pct)) / 100 })));
  };
  return (
    <div className="gm-boss-pieces">
      {setbacks.map((s, i) => {
        const label = s.name || `Setback ${i + 1}`;
        return (
          <div key={i} className="gm-boss-piece">
            <div className="gm-row">
              <input className="modal-input" aria-label={`Setback ${i + 1} name`} placeholder="Name" value={s.name} onChange={e => set(i, { name: e.target.value })} />
              <input
                type="number" min={1} max={99} className="modal-input gm-pick-count" aria-label={`${label} fires at % HP`} placeholder="Even"
                value={s.atHp !== undefined ? Math.round(s.atHp * 100) : ''} onChange={e => fireAt(i, e.target.value)}
              />
              <Button size="sm" variant="ghost" color="danger" aria-label={`Remove setback ${label}`} onClick={() => onChange(setbacks.filter((_, j) => j !== i))}>✕</Button>
            </div>
            <textarea className="modal-input" aria-label={`${label}: what it says`} placeholder="What it says as the fight turns" value={s.line} onChange={e => set(i, { line: e.target.value })} />
            <textarea className="modal-input" aria-label={`${label}: what changes`} placeholder="What changes in the fight" value={s.idea} onChange={e => set(i, { idea: e.target.value })} />
            <ul className="gm-boss-setbacks">
              {s.commands.map((c, k) => (
                <li key={k}>
                  {commandText(c)}
                  <Button size="sm" variant="ghost" aria-label={`Remove command ${k + 1} of ${label}`} onClick={() => set(i, { commands: s.commands.filter((_, n) => n !== k) })}>✕</Button>
                </li>
              ))}
            </ul>
            {onAiCommands && <Button size="sm" variant="outline" color="secondary" disabled={!s.idea.trim()} onClick={() => onAiCommands(i)}>{`AI: Commands for ${label}`}</Button>}
          </div>
        );
      })}
      <Button size="sm" variant="outline" onClick={() => onChange([...setbacks, { ...BLANK }])}>Add Setback</Button>
    </div>
  );
}
