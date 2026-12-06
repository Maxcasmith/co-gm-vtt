import { DAMAGE_TYPES, diceAverage, type BattlefieldAction, type EnemyStatBlock } from 'shared';
import { Button } from '../components/Button/Button.tsx';

type Attack = EnemyStatBlock['attacks'][number];
const SHAPES: BattlefieldAction['shape'][] = ['cone', 'line', 'sphere', 'emanation'];
const SAVES: BattlefieldAction['save'][] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

const DIE_SIZES = [4, 6, 8, 10, 12];
const dieOf = (dice: string) => Number(dice.match(/d(\d+)/)?.[1] ?? 8);
/** The same average damage on another die ("1d8+2" on a d12 is "1d12"): the die only sets how swingy it is. At fight
 * time the dice are resized to the damage it bought anyway, and the average written here sets how hard it hits for its
 * CR (weightsOf) — so picking a die never moves its budget. */
function onDie(dice: string, die: number): string {
  const each = (die + 1) / 2, avg = diceAverage(dice) || each;
  const count = Math.max(1, Math.floor(avg / each)), bonus = Math.round(avg - count * each);
  return `${count}d${die}${bonus > 0 ? `+${bonus}` : bonus < 0 ? bonus : ''}`;
}

/** A damage type picked from the rules' list. A block written with one off the list (a template's, the AI's) keeps it
 * as an option, so opening it changes nothing; any case matches its listed name. */
function DamageTypeSelect({ label, value, onChange }: { label: string; value: string; onChange: (t: string) => void }) {
  const listed = DAMAGE_TYPES.find(t => t.toLowerCase() === value.toLowerCase());
  return (
    <select className="modal-input" aria-label={label} value={listed ?? value} onChange={e => onChange(e.target.value)}>
      {!listed && <option value={value}>{value || 'Pick one'}</option>}
      {DAMAGE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
    </select>
  );
}
const BLANK_ATTACK: Attack = { name: '', bonus: 0, damage: '1d8', damageType: 'Slashing', range: 5 };
const BLANK_AREA: BattlefieldAction = { name: '', telegraph: '', shape: 'sphere', sizeFt: 15, save: 'dex', damage: '2d6', damageType: 'Force', dc: 13, halfOnSave: true };

const without = <T,>(list: T[], i: number) => list.filter((_, j) => j !== i);
const patched = <T,>(list: T[], i: number, patch: Partial<T>) => list.map((x, j) => (j === i ? { ...x, ...patch } : x));

/** Its attacks: name, die and type — the dice and to-hit are fitted to what was bought at fight time. */
export function BossAttacks({ attacks, onChange }: { attacks: Attack[]; onChange: (a: Attack[]) => void }) {
  return (
    <div className="gm-boss-pieces">
      {attacks.length > 0 && <p className="gm-hint">The die only sets how swingy a hit is: how much it deals is the Damage it buys.</p>}
      {attacks.map((a, i) => (
        <div key={i} className="gm-row">
          <label className="gm-field">Attack name
            <input className="modal-input" aria-label={`Attack ${i + 1} name`} placeholder="Claw, Longsword, Fire Bolt" value={a.name} onChange={e => onChange(patched(attacks, i, { name: e.target.value }))} />
          </label>
          <label className="gm-field">Damage die
            <select className="modal-input" aria-label={`${a.name || `Attack ${i + 1}`} die`} value={dieOf(a.damage)} onChange={e => onChange(patched(attacks, i, { damage: onDie(a.damage, Number(e.target.value)) }))}>
              {[...new Set([...DIE_SIZES, dieOf(a.damage)])].sort((x, y) => x - y).map(d => <option key={d} value={d}>{`d${d}`}</option>)}
            </select>
          </label>
          <label className="gm-field">Damage type
            <DamageTypeSelect label={`${a.name || `Attack ${i + 1}`} damage type`} value={a.damageType ?? ''} onChange={t => onChange(patched(attacks, i, { damageType: t }))} />
          </label>
          <Button size="sm" variant="ghost" color="danger" aria-label={`Remove attack ${a.name}`} onClick={() => onChange(without(attacks, i))}>✕</Button>
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => onChange([...attacks, { ...BLANK_ATTACK }])}>Add Attack</Button>
    </div>
  );
}

/** Its set pieces or lair actions: what each is called, what the party sees, its area and save. */
export function BossAreas({ kind, areas, onChange }: { kind: 'set piece' | 'lair action'; areas: BattlefieldAction[]; onChange: (a: BattlefieldAction[]) => void }) {
  return (
    <div className="gm-boss-pieces">
      {areas.map((a, i) => {
        const label = a.name || `${kind} ${i + 1}`;
        return (
          <div key={i} className="gm-boss-piece">
            <div className="gm-row">
              <input className="modal-input" aria-label={`${kind} ${i + 1} name`} placeholder="Name" value={a.name} onChange={e => onChange(patched(areas, i, { name: e.target.value }))} />
              <select className="modal-input" aria-label={`${label} shape`} value={a.shape} onChange={e => onChange(patched(areas, i, { shape: e.target.value as BattlefieldAction['shape'] }))}>
                {SHAPES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <select className="modal-input" aria-label={`${label} save`} value={a.save} onChange={e => onChange(patched(areas, i, { save: e.target.value as BattlefieldAction['save'] }))}>
                {SAVES.map(s => <option key={s} value={s}>{s.toUpperCase()}</option>)}
              </select>
              <DamageTypeSelect label={`${label} damage type`} value={a.damageType} onChange={t => onChange(patched(areas, i, { damageType: t }))} />
              <Button size="sm" variant="ghost" color="danger" aria-label={`Remove ${kind} ${a.name}`} onClick={() => onChange(without(areas, i))}>✕</Button>
            </div>
            <textarea className="modal-input" aria-label={`${label}: what the party sees`} placeholder="What the party sees coming" value={a.telegraph} onChange={e => onChange(patched(areas, i, { telegraph: e.target.value }))} />
          </div>
        );
      })}
      <Button size="sm" variant="outline" onClick={() => onChange([...areas, { ...BLANK_AREA }])}>{`Add ${kind[0]!.toUpperCase()}${kind.slice(1)}`}</Button>
    </div>
  );
}

/** Its actions (areas, debuffs, buffs): written by the AI; the GM keeps or drops each. */
export function BossActions({ actions, onChange }: { actions: NonNullable<EnemyStatBlock['actions']>; onChange: (a: NonNullable<EnemyStatBlock['actions']>) => void }) {
  return (
    <ul className="gm-boss-setbacks">
      {actions.map((a, i) => (
        <li key={a.id}>
          {`${a.name} (${a.kind})`}
          <Button size="sm" variant="ghost" color="danger" aria-label={`Remove action ${a.name}`} onClick={() => onChange(without(actions, i))}>✕</Button>
        </li>
      ))}
    </ul>
  );
}
