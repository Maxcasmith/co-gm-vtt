// The Crafting overlay's Magic Items tab: build an item from parts. Left, the palette of parts; centre, the item — its
// base, name and each part's settings; right, the live rarity, cost and requirements (PointsPanel). Templates fill it with
// an official item to start from. Prepare sends the design; the server rebuilds and checks it (api crafting.ts).
import type { Character, ItemDesign, ItemBase, Spell, WondrousForm } from 'shared';
import { ITEM_DCS, ITEM_TEMPLATES, SRD_ARMOR, SRD_WEAPONS, WONDROUS_FORMS, designTool, partPoints } from 'shared';
import { dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { PALETTE } from './magicPalette.ts';
import { PartEditor } from './PartEditor.tsx';
import { PointsPanel } from './PointsPanel.tsx';

export const EMPTY_DESIGN: ItemDesign = { name: '', base: { kind: 'wondrous', form: 'ring' }, parts: [] };
const WEAPONS = Object.keys(SRD_WEAPONS);
const ARMOR = Object.keys(SRD_ARMOR);
const FORMS = Object.keys(WONDROUS_FORMS) as WondrousForm[];
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function baseOf(kind: string, prev: ItemBase): ItemBase {
  if (kind === prev.kind) return prev;
  return kind === 'weapon' ? { kind: 'weapon', weapon: 'Longsword' } : kind === 'armor' ? { kind: 'armor', armor: 'Chain Mail' } : { kind: 'wondrous', form: 'ring' };
}

export function MagicItemBuilder({ character, design, setDesign, spells }: { character: Character; design: ItemDesign; setDesign: (d: ItemDesign) => void; spells: Spell[] }) {
  const patch = (p: Partial<ItemDesign>) => setDesign({ ...design, ...p });
  const charged = design.parts.some(p => p.kind === 'power' || p.kind === 'castSpell');
  const saves = design.parts.some(p => (p.kind === 'power' || p.kind === 'trigger') && p.effect.save);
  const b = design.base;

  return (
    <div className="mib">
      <nav className="mib-palette" aria-label="Parts">
        <Select label="Start from a template" value="" onChange={e => {
          const t = ITEM_TEMPLATES.find(x => x.name === e.target.value);
          if (t) { const { rarity: _r, ...d } = t; setDesign(structuredClone(d)); }
        }}>
          <option value="">Choose…</option>
          {ITEM_TEMPLATES.map(t => <option key={t.name} value={t.name}>{t.name} ({t.rarity})</option>)}
        </Select>
        {PALETTE.map(g => (
          <section key={g.group} className="mib-group">
            <p className="shop-col-title">{g.group}</p>
            {g.entries.map(e => {
              const taken = e.kind === 'attunement' && design.parts.some(p => p.kind === 'attunement');
              const pts = partPoints(e.make(), design);
              return (
                <button key={e.kind} type="button" className="mib-add" disabled={taken} onClick={() => patch({ parts: [...design.parts, e.make()] })}>
                  <span className="mib-add-name">{e.label}<span className={`mib-pts${pts < 0 ? ' mib-pts--minus' : ''}`}>{pts > 0 ? '+' : ''}{pts}</span></span>
                  <span className="mib-add-hint">{e.hint}</span>
                </button>
              );
            })}
          </section>
        ))}
      </nav>

      <section className="mib-card" aria-label="The item">
        <div className="mib-fields mib-fields--head">
          <Input label="Name" maxLength={60} placeholder="Name your item" value={design.name} onChange={e => patch({ name: e.target.value })} />
          <Select label="It is" value={b.kind} onChange={e => patch({ base: baseOf(e.target.value, b) })}>
            <option value="wondrous">A wondrous item</option><option value="weapon">A weapon</option><option value="armor">Armour</option>
          </Select>
          {b.kind === 'weapon' && <Select label="Weapon" value={b.weapon} onChange={e => patch({ base: { kind: 'weapon', weapon: e.target.value } })}>{WEAPONS.map(w => <option key={w} value={w}>{w}</option>)}</Select>}
          {b.kind === 'armor' && <Select label="Armour" value={b.armor} onChange={e => patch({ base: { kind: 'armor', armor: e.target.value } })}>{ARMOR.map(a => <option key={a} value={a}>{a}</option>)}</Select>}
          {b.kind === 'wondrous' && <Select label="Form" value={b.form} onChange={e => patch({ base: { kind: 'wondrous', form: e.target.value as WondrousForm } })}>{FORMS.map(f => <option key={f} value={f}>{cap(f)}</option>)}</Select>}
        </div>
        <p className="mib-tool">Made with {designTool(design)}</p>
        <label className="form-field mib-text">
          <span className="form-field__label">How it looks (optional)</span>
          <textarea className="form-field__control" rows={2} maxLength={300} value={design.description ?? ''} onChange={e => patch({ description: e.target.value || undefined })} />
        </label>

        {(charged || saves) && (
          <div className="mib-fields mib-fields--charges">
            {charged && <>
              <Input label="Charges" type="number" min={1} max={20} value={design.charges?.max ?? ''} placeholder="3" onChange={e => patch({ charges: e.target.value ? { recharge: design.charges?.recharge ?? 'dawn', ...design.charges, max: Math.max(1, Math.min(20, Number(e.target.value))) } : undefined })} />
              <Select label="Recharge" value={design.charges?.recharge ?? 'dawn'} onChange={e => patch({ charges: { max: design.charges?.max ?? 3, ...design.charges, recharge: e.target.value as 'dawn' | 'short' | 'long' } })}>
                <option value="dawn">At dawn</option><option value="short">On a Short Rest</option><option value="long">On a Long Rest</option>
              </Select>
              {(design.charges?.recharge ?? 'dawn') === 'dawn' && <Input label="Regains (dice, blank = all)" placeholder="1d3" value={design.charges?.dice ?? ''} onChange={e => patch({ charges: { max: design.charges?.max ?? 3, recharge: 'dawn', ...(e.target.value ? { dice: e.target.value } : {}) } })} />}
            </>}
            {saves && <Select label="Save DC" value={design.dc ?? 13} onChange={e => patch({ dc: Number(e.target.value) })}>{ITEM_DCS.map(dc => <option key={dc} value={dc}>DC {dc}</option>)}</Select>}
          </div>
        )}

        {design.parts.length === 0 && <p className="craft-empty">Add parts from the left — or start from a template.</p>}
        <ul className="mib-parts">
          {design.parts.map((part, i) => (
            <PartEditor key={i} part={part} design={design}
              set={p => patch({ parts: design.parts.map((x, j) => (j === i ? p : x)) })}
              remove={() => patch({ parts: design.parts.filter((_, j) => j !== i) })} />
          ))}
        </ul>
        <datalist id="mib-spells">{spells.map(s => <option key={s.name} value={s.name} />)}</datalist>
        {design.parts.length > 0 && <Button variant="ghost" size="sm" onClick={() => setDesign(EMPTY_DESIGN)}>Start over</Button>}
      </section>

      <PointsPanel character={character} design={design} onPrepare={() => dispatch('vtt:craft:prepare', { characterId: character.id, design })} />
    </div>
  );
}
