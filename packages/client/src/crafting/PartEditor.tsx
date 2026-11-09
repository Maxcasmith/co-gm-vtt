// One part's card in the magic item builder: its settings, its points, what it does in plain words, and Remove.
import type { AbilityKey, ItemDesign, ItemEffect, ItemPart } from 'shared';
import { DAMAGE_TYPES, ITEM_AREAS, ITEM_CONDITIONS, ITEM_TRIGGERS, RUNE_TRIGGERS, describePart, partPoints } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { LABEL } from './magicPalette.ts';

const ABILITIES: { key: AbilityKey; label: string }[] = [{ key: 'str', label: 'Strength' }, { key: 'dex', label: 'Dexterity' }, { key: 'con', label: 'Constitution' }, { key: 'int', label: 'Intelligence' }, { key: 'wis', label: 'Wisdom' }, { key: 'cha', label: 'Charisma' }];
const TRIGGER_LABEL: Record<string, string> = { turnStart: 'Start of your turn', onDown: 'You drop to 0 HP', onKill: 'You finish off a creature' };
const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || lo)));

function Options({ list }: { list: readonly string[] }) {
  return <>{list.map(x => <option key={x} value={x}>{x}</option>)}</>;
}

/** The settings an effect takes: who, a save, damage, a condition, healing. Empty fields are left out. */
function EffectFields({ effect, set }: { effect: ItemEffect; set: (e: ItemEffect) => void }) {
  const patch = (p: Partial<ItemEffect>) => set({ ...effect, ...p });
  return (
    <div className="mib-fields">
      <Select label="Affects" value={effect.target} onChange={e => patch({ target: e.target.value as ItemEffect['target'], ...(e.target.value === 'area' && !effect.area ? { area: { shape: 'sphere', sizeFt: 15 } } : {}) })}>
        <option value="self">You</option><option value="touch">A creature you touch</option><option value="ranged">A creature in range</option><option value="area">An area</option>
      </Select>
      {effect.target === 'ranged' && <Input label="Range (ft)" type="number" min={5} max={120} step={5} value={effect.rangeFt ?? 30} onChange={e => patch({ rangeFt: num(e.target.value, 5, 120) })} />}
      {effect.target === 'area' && <>
        <Select label="Shape" value={effect.area?.shape ?? 'sphere'} onChange={e => patch({ area: { sizeFt: effect.area?.sizeFt ?? 15, shape: e.target.value as (typeof ITEM_AREAS)[number] } })}><Options list={ITEM_AREAS} /></Select>
        <Input label="Size (ft)" type="number" min={5} max={60} step={5} value={effect.area?.sizeFt ?? 15} onChange={e => patch({ area: { shape: effect.area?.shape ?? 'sphere', sizeFt: num(e.target.value, 5, 60) } })} />
      </>}
      {effect.target !== 'self' && (
        <Select label="Save" value={effect.save ?? ''} onChange={e => patch({ save: (e.target.value || undefined) as AbilityKey | undefined })}>
          <option value="">None</option>{ABILITIES.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}
        </Select>
      )}
      <Input label="Damage dice" placeholder="e.g. 3d6" value={effect.damage?.dice ?? ''} onChange={e => patch({ damage: e.target.value ? { dice: e.target.value, type: effect.damage?.type ?? 'Fire' } : undefined })} />
      {effect.damage && <Select label="Damage type" value={effect.damage.type} onChange={e => patch({ damage: { dice: effect.damage!.dice, type: e.target.value } })}><Options list={DAMAGE_TYPES} /></Select>}
      <Select label="Condition" value={effect.condition ?? ''} onChange={e => patch({ condition: (e.target.value || undefined) as ItemEffect['condition'], rounds: effect.rounds ?? 10 })}>
        <option value="">None</option><Options list={ITEM_CONDITIONS} />
      </Select>
      {effect.condition && <>
        <Input label="Lasts (rounds)" type="number" min={1} max={100} value={effect.rounds ?? 10} onChange={e => patch({ rounds: num(e.target.value, 1, 100) })} />
        {effect.save && <label className="mib-check"><input type="checkbox" checked={!!effect.repeatSave} onChange={e => patch({ repeatSave: e.target.checked })} /> Save again each turn</label>}
      </>}
      <Input label="Healing dice" placeholder="e.g. 2d4" value={effect.heal ?? ''} onChange={e => patch({ heal: e.target.value || undefined })} />
      <Input label="Temp HP dice" placeholder="e.g. 1d10" value={effect.tempHp ?? ''} onChange={e => patch({ tempHp: e.target.value || undefined })} />
      {effect.target === 'self' && <label className="mib-check"><input type="checkbox" checked={!!effect.stabilize} onChange={e => patch({ stabilize: e.target.checked })} /> Stabilize at 0 HP</label>}
    </div>
  );
}

function Fields({ part, design, set }: { part: ItemPart; design: ItemDesign; set: (p: ItemPart) => void }) {
  switch (part.kind) {
    case 'bonus': return (
      <div className="mib-fields">
        <Select label="To" value={part.to} onChange={e => set({ ...part, to: e.target.value as typeof part.to })}><option value="attack">Attack & damage (weapon)</option><option value="ac">AC</option><option value="saves">Saving throws</option></Select>
        <Select label="Bonus" value={part.amount} onChange={e => set({ ...part, amount: Number(e.target.value) as 1 | 2 | 3 })}><option value={1}>+1</option><option value={2}>+2</option><option value={3}>+3</option></Select>
      </div>
    );
    case 'resistance': return <div className="mib-fields"><Select label="Damage type" value={part.damageType} onChange={e => set({ ...part, damageType: e.target.value })}><Options list={DAMAGE_TYPES} /></Select></div>;
    case 'immunity': return <div className="mib-fields"><Select label="Condition" value={part.condition} onChange={e => set({ ...part, condition: e.target.value as typeof part.condition })}><Options list={ITEM_CONDITIONS} /></Select></div>;
    case 'speed': case 'light': return <div className="mib-fields"><Input label="Feet" type="number" min={5} max={part.kind === 'speed' ? 30 : 60} step={5} value={part.ft} onChange={e => set({ ...part, ft: num(e.target.value, 5, part.kind === 'speed' ? 30 : 60) })} /></div>;
    case 'onHit': case 'retaliate': case 'ward': return (
      <div className="mib-fields">
        <Input label="Dice" value={part.dice} onChange={e => set({ ...part, dice: e.target.value })} />
        <Select label="Damage type" value={part.damageType} onChange={e => set({ ...part, damageType: e.target.value })}><Options list={DAMAGE_TYPES} /></Select>
      </div>
    );
    case 'container': return <div className="mib-fields"><Input label="Holds (lb)" type="number" min={50} max={1000} step={50} value={part.lb} onChange={e => set({ ...part, lb: num(e.target.value, 50, 1000) })} /></div>;
    case 'narrative': return (
      <div className="mib-fields mib-fields--wide">
        <Select label="Tier" value={part.tier} onChange={e => set({ ...part, tier: Number(e.target.value) as 1 | 2 | 3 })}><option value={1}>A curiosity</option><option value={2}>Useful</option><option value={3}>Remarkable</option></Select>
        <label className="form-field mib-text">
          <span className="form-field__label">What it does</span>
          <textarea className="form-field__control" maxLength={300} rows={2} placeholder="Whispers the name of anyone who lies to its owner…" value={part.text} onChange={e => set({ ...part, text: e.target.value })} />
        </label>
      </div>
    );
    case 'requires': return <div className="mib-fields"><Input label="Proficiency (or blank)" value={part.proficiency ?? ''} onChange={e => set({ ...part, proficiency: e.target.value || undefined })} /><Input label="Class (or blank)" value={part.className ?? ''} onChange={e => set({ ...part, className: e.target.value || undefined })} /></div>;
    case 'castSpell': return (
      <div className="mib-fields">
        <Input label="Spell" list="mib-spells" value={part.spell} onChange={e => set({ ...part, spell: e.target.value })} />
        <Input label="At level" type="number" min={0} max={9} value={part.level} onChange={e => set({ ...part, level: num(e.target.value, 0, 9) })} />
        <Input label="Charges a use" type="number" min={1} max={10} value={part.cost} onChange={e => set({ ...part, cost: num(e.target.value, 1, 10) })} />
      </div>
    );
    case 'power': return (
      <>
        <div className="mib-fields">
          <Input label="Name" value={part.name} maxLength={60} onChange={e => set({ ...part, name: e.target.value })} />
          <Select label="Takes" value={part.action} onChange={e => set({ ...part, action: e.target.value as typeof part.action })}><option value="action">An action</option><option value="bonusAction">A bonus action</option></Select>
          <Input label="Charges a use" type="number" min={1} max={10} value={part.cost} onChange={e => set({ ...part, cost: num(e.target.value, 1, 10) })} />
        </div>
        <EffectFields effect={part.effect} set={effect => set({ ...part, effect })} />
      </>
    );
    case 'trigger': return (
      <>
        <div className="mib-fields"><Select label="When" value={part.when} onChange={e => set({ ...part, when: e.target.value as typeof part.when })}>{(design.base.kind === 'rune' ? RUNE_TRIGGERS[design.base.tag] : ITEM_TRIGGERS).map(t => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}</Select></div>
        <EffectFields effect={part.effect} set={effect => set({ ...part, effect })} />
      </>
    );
    case 'attunement': return null;
  }
}

export function PartEditor({ part, design, set, remove }: { part: ItemPart; design: ItemDesign; set: (p: ItemPart) => void; remove: () => void }) {
  const pts = partPoints(part);
  return (
    <li className="mib-part">
      <header className="mib-part-head">
        <span className="mib-part-name">{LABEL[part.kind] ?? part.kind}</span>
        <span className={`mib-pts${pts < 0 ? ' mib-pts--minus' : ''}`}>{pts > 0 ? '+' : ''}{pts} pt{Math.abs(pts) === 1 ? '' : 's'}</span>
        <Button variant="ghost" size="sm" color="danger" aria-label={`Remove ${LABEL[part.kind]}`} onClick={remove}>×</Button>
      </header>
      <Fields part={part} design={design} set={set} />
      <p className="mib-part-says">{describePart(part, design) || 'Describe what it does.'}</p>
    </li>
  );
}
