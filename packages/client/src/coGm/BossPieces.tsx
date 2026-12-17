import { DAMAGE_TYPES, type BattlefieldAction, type EnemyStatBlock } from 'shared';
import { Button } from '../components/Button/Button.tsx';

const SHAPES: BattlefieldAction['shape'][] = ['cone', 'line', 'sphere', 'emanation'];
const SAVES: BattlefieldAction['save'][] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

/** A damage type picked from the rules' list. A block written with one off the list (a template's, the AI's) keeps it
 * as an option, so opening it changes nothing; any case matches its listed name. */
export function DamageTypeSelect({ label, value, onChange }: { label: string; value: string; onChange: (t: string) => void }) {
  const listed = DAMAGE_TYPES.find(t => t.toLowerCase() === value.toLowerCase());
  return (
    <select className="modal-input" aria-label={label} value={listed ?? value} onChange={e => onChange(e.target.value)}>
      {!listed && <option value={value}>{value || 'Pick one'}</option>}
      {DAMAGE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
    </select>
  );
}
const BLANK_AREA: BattlefieldAction = { name: '', telegraph: '', shape: 'sphere', sizeFt: 15, save: 'dex', damage: '2d6', damageType: 'Force', dc: 13, halfOnSave: true };

const without = <T,>(list: T[], i: number) => list.filter((_, j) => j !== i);
const patched = <T,>(list: T[], i: number, patch: Partial<T>) => list.map((x, j) => (j === i ? { ...x, ...patch } : x));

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
