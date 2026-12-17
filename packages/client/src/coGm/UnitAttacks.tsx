import { attackDamages, MAX_WRITTEN, WRITTEN_DICE, type AttackDamage, type EnemyStatBlock } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import NumberField from './NumberField.tsx';
import { DamageTypeSelect } from './BossPieces.tsx';

type Attack = EnemyStatBlock['attacks'][number];
interface Dice { count: number; die: number; bonus: number }

const DIE_SIZES = [4, 6, 8, 10, 12, 20];
const readDice = (text: string): Dice => {
  const m = WRITTEN_DICE.exec(text);
  return { count: Number(m?.[1] ?? 1), die: Number(m?.[2] ?? 6), bonus: Number(m?.[3] ?? 0) };
};
const writeDice = ({ count, die, bonus }: Dice) => `${count}d${die}${bonus > 0 ? `+${bonus}` : bonus < 0 ? bonus : ''}`;
/** The attack dealing `lines`: the first is its own damage, the rest its extra. */
function dealing({ damageType: _type, extra: _extra, ...a }: Attack, lines: AttackDamage[]): Attack {
  const [own, ...rest] = lines as [AttackDamage, ...AttackDamage[]];
  return {
    ...a, damage: own.damage, ...(own.damageType ? { damageType: own.damageType } : {}),
    ...(rest.length ? { extra: rest.map(r => ({ damage: r.damage, damageType: r.damageType ?? 'Bludgeoning' })) } : {}),
  };
}

interface Props {
  /** As the fight would roll them now: the GM's own, or fitted to the party (shared unitAttacks). */
  attacks: Attack[];
  multiattack: number;
  written: boolean;
  /** Fitted and its party not measured yet: there are no numbers to show or edit. */
  loading: boolean;
  /** To-hit a new attack starts with. */
  hit: number;
  onRename: (i: number, name: string) => void;
  /** Any other change: its attacks are the GM's from here on. */
  onWrite: (attacks: Attack[], multiattack: number) => void;
  onFit: () => void;
}

/** A creature's attacks: how many it makes a turn, and each one's to-hit and damage, of as many types as it deals. */
export default function UnitAttacks({ attacks, multiattack, written, loading, hit, onRename, onWrite, onFit }: Props) {
  if (loading) return <p className="gm-hint">Measuring the party…</p>;
  const write = (i: number, a: Attack) => onWrite(attacks.map((x, j) => (j === i ? a : x)), multiattack);
  return (
    <div className="gm-boss-pieces">
      <p className="gm-hint">
        {written
          ? 'These attacks stay exactly as you wrote them, whatever the party. Fit to Party sets their numbers from its budget again.'
          : 'These numbers fit the party and grow with it. Change one and the attacks stay exactly as you write them.'}
      </p>
      <div className="gm-row">
        <label className="gm-check">Attacks per turn
          <NumberField label="Attacks per turn" value={multiattack} min={1} max={MAX_WRITTEN.perTurn} onChange={n => onWrite(attacks, n)} />
        </label>
        {written && <Button size="sm" variant="outline" onClick={onFit}>Fit to Party</Button>}
      </div>
      {attacks.map((a, i) => {
        const label = a.name || `Attack ${i + 1}`;
        const lines = attackDamages(a);
        const line = (j: number, patch: Partial<AttackDamage>) => write(i, dealing(a, lines.map((l, k) => (k === j ? { ...l, ...patch } : l))));
        return (
          <div key={i} className="gm-boss-piece">
            <div className="gm-row">
              <label className="gm-field">Attack name
                <input className="modal-input" maxLength={80} aria-label={`Attack ${i + 1} name`} placeholder="Claw, Longsword, Fire Bolt" value={a.name} onChange={e => onRename(i, e.target.value)} />
              </label>
              <label className="gm-check">To hit
                <NumberField label={`${label} to hit`} value={a.bonus} min={-MAX_WRITTEN.bonus} max={MAX_WRITTEN.bonus} onChange={bonus => write(i, { ...a, bonus })} />
              </label>
              <Button size="sm" variant="ghost" color="danger" aria-label={`Remove attack ${a.name}`} onClick={() => onWrite(attacks.filter((_, j) => j !== i), multiattack)}>✕</Button>
            </div>
            {lines.map((l, j) => {
              const dice = readDice(l.damage), what = lines.length > 1 ? `${label} damage ${j + 1}` : `${label} damage`;
              const roll = (patch: Partial<Dice>) => line(j, { damage: writeDice({ ...dice, ...patch }) });
              return (
                <div key={j} className="gm-row gm-damage-line">
                  <NumberField label={`${what} dice`} value={dice.count} min={1} max={MAX_WRITTEN.dice} onChange={count => roll({ count })} />
                  <select className="modal-input" aria-label={`${what} die`} value={dice.die} onChange={e => roll({ die: Number(e.target.value) })}>
                    {[...new Set([...DIE_SIZES, dice.die])].sort((x, y) => x - y).map(d => <option key={d} value={d}>{`d${d}`}</option>)}
                  </select>
                  <span aria-hidden="true">+</span>
                  <NumberField label={`${what} bonus`} value={dice.bonus} min={-MAX_WRITTEN.bonus} max={MAX_WRITTEN.bonus} onChange={bonus => roll({ bonus })} />
                  <DamageTypeSelect label={`${what} type`} value={l.damageType ?? ''} onChange={damageType => line(j, { damageType })} />
                  {lines.length > 1 && <Button size="sm" variant="ghost" color="danger" aria-label={`Remove ${what}`} onClick={() => write(i, dealing(a, lines.filter((_, k) => k !== j)))}>✕</Button>}
                </div>
              );
            })}
            {lines.length < MAX_WRITTEN.types && (
              <div><Button size="sm" variant="ghost" aria-label={`Add damage type to ${label}`} onClick={() => write(i, dealing(a, [...lines, { damage: '1d6', damageType: 'Fire' }]))}>Add Damage Type</Button></div>
            )}
          </div>
        );
      })}
      {attacks.length < MAX_WRITTEN.attacks && (
        <Button size="sm" variant="outline" onClick={() => onWrite([...attacks, { name: '', bonus: hit, damage: '1d8', damageType: 'Slashing', range: 5 }], multiattack)}>Add Attack</Button>
      )}
    </div>
  );
}
