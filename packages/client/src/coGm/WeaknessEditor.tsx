import { DAMAGE_TYPES, type BossWeakness } from 'shared';

const CONDITIONS = ['Frightened', 'Blinded', 'Prone', 'Restrained', 'Charmed', 'Poisoned'] as const;

/** A boss's weakness: what kind, what it names, and the plain truth of it. A weakness the party can use gives points back. */
export default function WeaknessEditor({ weakness, onChange }: { weakness: BossWeakness | undefined; onChange: (w: BossWeakness | undefined) => void }) {
  const lore = weakness?.lore ?? '';
  const pick = (kind: string) => onChange(
    kind === 'vulnerability' ? { kind, damageType: 'Fire', lore } : kind === 'condition' ? { kind, condition: 'Frightened', lore } : kind === 'part' ? { kind, part: '', lore } : undefined,
  );
  return (
    <div className="gm-row">
      <select className="modal-input" aria-label="Weakness" value={weakness?.kind ?? ''} onChange={e => pick(e.target.value)}>
        <option value="">No weakness</option>
        <option value="vulnerability">Vulnerable to a damage type</option>
        <option value="condition">Barely resists a condition</option>
        <option value="part">A part that breaks easily</option>
      </select>
      {weakness?.kind === 'vulnerability' && (
        <select className="modal-input" aria-label="Weak to" value={weakness.damageType} onChange={e => onChange({ ...weakness, damageType: e.target.value })}>
          {DAMAGE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      )}
      {weakness?.kind === 'condition' && (
        <select className="modal-input" aria-label="Weak to" value={weakness.condition} onChange={e => onChange({ ...weakness, condition: e.target.value as typeof CONDITIONS[number] })}>
          {CONDITIONS.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      )}
      {weakness?.kind === 'part' && <input className="modal-input" aria-label="Weak part" value={weakness.part} onChange={e => onChange({ ...weakness, part: e.target.value })} />}
      {weakness && <input className="modal-input" aria-label="Weakness lore" placeholder="The truth of it, in a sentence" value={lore} onChange={e => onChange({ ...weakness, lore: e.target.value })} />}
    </div>
  );
}
