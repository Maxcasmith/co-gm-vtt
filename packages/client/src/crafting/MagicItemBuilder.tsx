// The Crafting overlay's Magic Items tab: build an item from parts. Left, the palette of parts; centre, the item — its
// base, name and each part's settings; right, the live rarity, cost and requirements (PointsPanel). Templates fill it with
// an official item to start from. Prepare sends the design; the server rebuilds and checks it (api crafting.ts).
import type { Character, ItemDesign, ItemBase, ItemPart, RuneTag, Spell, WondrousForm } from 'shared';
import { ITEM_DCS, ITEM_TEMPLATES, RUNE_TRIGGERS, WONDROUS_FORM_GROUPS, WONDROUS_FORM_LABELS, designTool, partAllowed, partPoints } from 'shared';
import { dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { PALETTE } from './magicPalette.ts';
import { PartEditor } from './PartEditor.tsx';
import { PointsPanel } from './PointsPanel.tsx';

export const EMPTY_DESIGN: ItemDesign = { name: '', base: { kind: 'wondrous', form: 'ring' }, parts: [] };
/** A part as it fits this base: a rune's trigger moved to a moment that kind of rune can fire on. */
function fitted(base: ItemBase, part: ItemPart): ItemPart {
  if (base.kind !== 'rune' || part.kind !== 'trigger' || RUNE_TRIGGERS[base.tag].includes(part.when)) return part;
  return { ...part, when: RUNE_TRIGGERS[base.tag][0]! }; // every rune kind has a trigger moment
}

export function MagicItemBuilder({ character, design, setDesign, spells }: { character: Character; design: ItemDesign; setDesign: (d: ItemDesign) => void; spells: Spell[] }) {
  const patch = (p: Partial<ItemDesign>) => setDesign({ ...design, ...p });
  const charged = design.parts.some(p => p.kind === 'power' || p.kind === 'castSpell');
  const saves = design.parts.some(p => (p.kind === 'power' || p.kind === 'trigger') && p.effect.save);
  const b = design.base;
  // A new base keeps only the parts it allows (a rune: its kind's — runes.ts RUNE_PARTS).
  const rebase = (base: ItemBase) => patch({ base, parts: design.parts.filter(p => partAllowed(base, p)).map(p => fitted(base, p)) });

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
        {PALETTE.map(g => ({ ...g, entries: g.entries.filter(e => partAllowed(b, { kind: e.kind })) })).filter(g => g.entries.length).map(g => (
          <section key={g.group} className="mib-group">
            <p className="shop-col-title">{g.group}</p>
            {g.entries.map(e => {
              const taken = e.kind === 'attunement' && design.parts.some(p => p.kind === 'attunement');
              const pts = partPoints(e.make());
              return (
                <button key={e.kind} type="button" className="mib-add" disabled={taken} onClick={() => patch({ parts: [...design.parts, fitted(b, e.make())] })}>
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
          {/* Weapons and armour get their magic from a rune (types/runes.ts), so the forms end with Rune. */}
          <Select label="Form" value={b.kind === 'rune' ? 'rune' : b.form} onChange={e => rebase(e.target.value === 'rune' ? { kind: 'rune', tag: 'offensive' } : { kind: 'wondrous', form: e.target.value as WondrousForm })}>
            {WONDROUS_FORM_GROUPS.map(g => <optgroup key={g.label} label={g.label}>{g.forms.map(f => <option key={f} value={f}>{WONDROUS_FORM_LABELS[f]}</option>)}</optgroup>)}
            <optgroup label="Rune"><option value="rune">Rune (set into a weapon or armour)</option></optgroup>
          </Select>
          {b.kind === 'rune' && (
            <Select label="For" value={b.tag} onChange={e => rebase({ kind: 'rune', tag: e.target.value as RuneTag })}>
              <option value="offensive">Weapons (offensive)</option><option value="defensive">Armour and shields (defensive)</option>
            </Select>
          )}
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
