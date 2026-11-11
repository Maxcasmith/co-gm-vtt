// One part's card in the magic item and Alchemy builders: its settings, its points, what it does in plain words, and Remove.
import type { AbilityKey, ItemDesign, ItemEffect, ItemPart } from 'shared';
import { DAMAGE_TYPES, ITEM_AREAS, ITEM_CONDITIONS, ITEM_TRIGGERS, LASTING_POTION_PARTS, POTION_MOVES, RUNE_TRIGGERS, describePart, designPartPoints } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { EFFECT_CHOICES, LABEL } from './magicPalette.ts';

const ABILITIES: { key: AbilityKey; label: string }[] = [{ key: 'str', label: 'Strength' }, { key: 'dex', label: 'Dexterity' }, { key: 'con', label: 'Constitution' }, { key: 'int', label: 'Intelligence' }, { key: 'wis', label: 'Wisdom' }, { key: 'cha', label: 'Charisma' }];
const TRIGGER_LABEL: Record<string, string> = { turnStart: 'Start of your turn', onDown: 'You drop to 0 HP', onKill: 'You finish off a creature' };
const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || lo)));

function Options({ list }: { list: readonly string[] }) {
  return <>{list.map(x => <option key={x} value={x}>{x}</option>)}</>;
}

/** The settings an effect takes: who, a save, damage, a condition, healing. Empty fields are left out. A potion's
 * (`drunk`) is always the drinker's, and its condition lasts the potion's duration. */
function EffectFields({ effect, set, drunk }: { effect: ItemEffect; set: (e: ItemEffect) => void; drunk?: boolean }) {
  const patch = (p: Partial<ItemEffect>) => set({ ...effect, ...p });
  return (
    <div className="mib-fields">
      {!drunk && <Select label="Affects" value={effect.target} onChange={e => patch({ target: e.target.value as ItemEffect['target'], ...(e.target.value === 'area' && !effect.area ? { area: { shape: 'sphere', sizeFt: 15 } } : {}) })}>
        <option value="self">You</option><option value="touch">A creature you touch</option><option value="ranged">A creature in range</option><option value="area">An area</option>
      </Select>}
      {effect.target === 'ranged' && <Input label="Range (ft)" type="number" min={5} max={120} step={5} value={effect.rangeFt ?? 30} onChange={e => patch({ rangeFt: num(e.target.value, 5, 120) })} />}
      {effect.target === 'area' && <>
        <Select label="Shape" value={effect.area?.shape ?? 'sphere'} onChange={e => patch({ area: { sizeFt: effect.area?.sizeFt ?? 15, shape: e.target.value as (typeof ITEM_AREAS)[number] } })}><Options list={ITEM_AREAS} /></Select>
        <Input label="Size (ft)" type="number" min={5} max={60} step={5} value={effect.area?.sizeFt ?? 15} onChange={e => patch({ area: { shape: effect.area?.shape ?? 'sphere', sizeFt: num(e.target.value, 5, 60) } })} />
      </>}
      {(effect.target !== 'self' || drunk) && (
        <Select label="Save" value={effect.save ?? ''} onChange={e => patch({ save: (e.target.value || undefined) as AbilityKey | undefined })}>
          <option value="">None</option>{ABILITIES.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}
        </Select>
      )}
      <Input label="Damage dice" placeholder="e.g. 3d6" value={effect.damage?.dice ?? ''} onChange={e => patch({ damage: e.target.value ? { dice: e.target.value, type: effect.damage?.type ?? 'Fire' } : undefined })} />
      {effect.damage && <Select label="Damage type" value={effect.damage.type} onChange={e => patch({ damage: { dice: effect.damage!.dice, type: e.target.value } })}><Options list={DAMAGE_TYPES} /></Select>}
      <Select label="Condition" value={effect.condition ?? ''} onChange={e => patch({ condition: (e.target.value || undefined) as ItemEffect['condition'], ...(drunk ? {} : { rounds: effect.rounds ?? 10 }) })}>
        <option value="">None</option><Options list={ITEM_CONDITIONS} />
      </Select>
      {effect.condition && !drunk && <>
        <Input label="Lasts (rounds)" type="number" min={1} max={100} value={effect.rounds ?? 10} onChange={e => patch({ rounds: num(e.target.value, 1, 100) })} />
        {effect.save && <label className="mib-check"><input type="checkbox" checked={!!effect.repeatSave} onChange={e => patch({ repeatSave: e.target.checked })} /> Save again each turn</label>}
      </>}
      <Input label="Healing dice" placeholder="e.g. 2d4" value={effect.heal ?? ''} onChange={e => patch({ heal: e.target.value || undefined })} />
      <Input label="Temp HP dice" placeholder="e.g. 1d10" value={effect.tempHp ?? ''} onChange={e => patch({ tempHp: e.target.value || undefined })} />
      {effect.target === 'self' && !drunk && <label className="mib-check"><input type="checkbox" checked={!!effect.stabilize} onChange={e => patch({ stabilize: e.target.checked })} /> Stabilize at 0 HP</label>}
    </div>
  );
}

function Fields({ part, design, set }: { part: ItemPart; design: ItemDesign; set: (p: ItemPart) => void }) {
  switch (part.kind) {
    case 'bonus': return (
      <div className="mib-fields">
        <Select label="To" value={part.to} onChange={e => set({ ...part, to: e.target.value as typeof part.to })}>{design.base.kind !== 'potion' && <option value="attack">Attack & damage (weapon)</option>}<option value="ac">AC</option><option value="saves">Saving throws</option></Select>
        <Select label="Bonus" value={part.amount} onChange={e => set({ ...part, amount: Number(e.target.value) as 1 | 2 | 3 })}><option value={1}>+1</option><option value={2}>+2</option><option value={3}>+3</option></Select>
      </div>
    );
    case 'resistance': return <div className="mib-fields"><Select label="Damage type" value={part.damageType} onChange={e => set({ ...part, damageType: e.target.value })}>{design.base.kind === 'potion' && <option value="All">All damage</option>}<Options list={DAMAGE_TYPES} /></Select></div>;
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
    case 'drink': return <EffectFields drunk effect={part.effect} set={effect => set({ ...part, effect })} />;
    case 'cure': return (
      <div className="mib-fields mib-fields--wide">
        {ITEM_CONDITIONS.map(c => (
          <label key={c} className="mib-check">
            <input type="checkbox" checked={part.conditions.includes(c)} onChange={e => set({ ...part, conditions: e.target.checked ? [...part.conditions, c] : part.conditions.filter(x => x !== c) })} /> {c}
          </label>
        ))}
      </div>
    );
    case 'rollBonus': return <div className="mib-fields"><Select label="Die" value={part.die} onChange={e => set({ ...part, die: Number(e.target.value) as 4 | 6 | 8 })}><option value={4}>d4</option><option value={6}>d6</option><option value={8}>d8</option></Select></div>;
    case 'advantage': case 'abilityScore': return (
      <div className="mib-fields">
        <Select label="Ability" value={part.ability} onChange={e => set({ ...part, ability: e.target.value as AbilityKey })}>{ABILITIES.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}</Select>
        {part.kind === 'abilityScore' && <Input label="Score" type="number" min={19} max={30} value={part.score} onChange={e => set({ ...part, score: num(e.target.value, 19, 30) })} />}
      </div>
    );
    case 'acFloor': return <div className="mib-fields"><Input label="Lowest AC" type="number" min={12} max={20} value={part.ac} onChange={e => set({ ...part, ac: num(e.target.value, 12, 20) })} /></div>;
    case 'initiative': return <div className="mib-fields"><Input label="Bonus" type="number" min={1} max={10} value={part.amount} onChange={e => set({ ...part, amount: num(e.target.value, 1, 10) })} /></div>;
    case 'movement': return <div className="mib-fields"><Select label="Moves by" value={part.mode} onChange={e => set({ ...part, mode: e.target.value as typeof part.mode })}><Options list={POTION_MOVES} /></Select></div>;
    case 'darkvision': return <div className="mib-fields"><Input label="Feet" type="number" min={30} max={120} step={30} value={part.ft} onChange={e => set({ ...part, ft: num(e.target.value, 30, 120) })} /></div>;
    case 'attunement': case 'invisible': case 'waterBreathing': return null;
  }
}

export function PartEditor({ part, design, set, remove }: { part: ItemPart; design: ItemDesign; set: (p: ItemPart) => void; remove: () => void }) {
  const pts = designPartPoints(design, part);
  // A potion's lasting effect is one part whose select picks what it is (Alchemy's "Effect").
  const effect = design.base.kind === 'potion' && LASTING_POTION_PARTS.includes(part.kind);
  return (
    <li className="mib-part">
      <header className="mib-part-head">
        <span className="mib-part-name">{effect ? 'Effect' : LABEL[part.kind] ?? part.kind}</span>
        <span className={`mib-pts${pts < 0 ? ' mib-pts--minus' : ''}`}>{pts > 0 ? '+' : ''}{pts} pt{Math.abs(pts) === 1 ? '' : 's'}</span>
        <Button variant="ghost" size="sm" color="danger" aria-label={`Remove ${LABEL[part.kind]}`} onClick={remove}>×</Button>
      </header>
      {effect && (
        <div className="mib-fields">
          <Select label="Effect" value={part.kind} onChange={e => { const c = EFFECT_CHOICES.find(x => x.kind === e.target.value); if (c) set(c.make()); }}>
            {EFFECT_CHOICES.map(c => <option key={c.kind} value={c.kind}>{c.label}</option>)}
          </Select>
        </div>
      )}
      <Fields part={part} design={design} set={set} />
      <p className="mib-part-says">{describePart(part, design) || 'Describe what it does.'}</p>
    </li>
  );
}
