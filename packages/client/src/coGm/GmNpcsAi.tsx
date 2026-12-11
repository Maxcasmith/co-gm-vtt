import { useState, type ReactNode } from 'react';
import { GM_WORLD_FIELDS, type GmNpcForm, type GmWorldForm } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { useWorldEditor } from './useWorldEditor.ts';
import { FIELD } from './WorldForm.tsx';

type Editor = ReturnType<typeof useWorldEditor>;

interface Props {
  npcs: Editor;
  factions: Editor;
  /** The game's World Building switch (or the VDM tagged in): the AI may write people and factions. */
  worldOn: boolean;
  /** The game's Images switch: the AI may draw a person's picture. */
  imagesOn: boolean;
}

/** The NPCs and Factions window's AI tools, in the Context window (docs/CO-GM.md, NPCs; Max 2026-12-11): new people and
 * factions from an idea, and for the open one its empty fields, one field again, its picture, a faction's people or a
 * rival. Nothing is saved till the GM saves it; what the AI writes opens in the window's form. */
export default function GmNpcsAi({ npcs, factions, worldOn, imagesOn }: Props) {
  const [idea, setIdea] = useState('');
  const busy = !!npcs.busy || !!factions.busy;
  if (!worldOn && !imagesOn) return <p className="gm-hint">The AI is off for World Building and Images. Turn them on in AI Switches.</p>;
  const person = npcs.entry?.kind === 'npc' ? npcs.entry : null;
  const faction = factions.entry?.kind === 'faction' ? factions.entry : null;
  const members = [...npcs.members, ...factions.members] as GmNpcForm[];
  const btn = (label: string, run: () => unknown, off = false) => (
    <Button size="sm" variant="outline" color="secondary" disabled={busy || off} onClick={() => void run()}>{`AI: ${label}`}</Button>
  );
  const err = npcs.error || factions.error;

  return (
    <div className="gm-npcs-ai">
      {err && <p className="gm-refusal" role="alert">{err}</p>}
      {busy && <p className="gm-hint">Working…</p>}
      {worldOn && (
        <section className="gm-npcs-ai-part" aria-label="New from an idea">
          <h3 className="gm-panel-title">New from an idea</h3>
          <Textarea label="Idea for the AI" rows={3} maxLength={1000} value={idea} onChange={ev => setIdea(ev.target.value)} />
          <div className="gm-row">
            {btn('Write a Person', () => npcs.ai('whole', idea), !idea.trim())}
            {btn('Write Three People', () => npcs.ai('people', idea), !idea.trim())}
            {btn('Write a Faction', () => factions.ai('whole', idea), !idea.trim())}
          </div>
        </section>
      )}
      {person && <OpenOne title={person.form.name.trim() || 'The new person'} w={npcs} form={person.form} btn={btn} worldOn={worldOn}
        extra={imagesOn && btn('Draw Picture', npcs.drawPortrait, !person.form.name.trim())} />}
      {faction && worldOn && <OpenOne title={faction.form.name.trim() || 'The new faction'} w={factions} form={faction.form} btn={btn} worldOn
        extra={<>{btn('Write Its People', () => factions.ai('factionNpcs', ''), !faction.form.name.trim())}{btn('Write a Rival', () => factions.ai('rival', ''), !faction.form.name.trim())}</>} />}
      {members.length > 0 && (
        <section className="gm-npcs-ai-part" aria-label="Written people">
          <h3 className="gm-panel-title">Written people</h3>
          <p className="gm-hint">Save each one you want.</p>
          {members.map(m => {
            const from = npcs.members.includes(m) ? npcs : factions;
            return (
              <div key={m.name} className="gm-row">
                <span className="gm-pick-name">{[m.name, m.role, m.faction].filter(Boolean).join(', ')}</span>
                {/* Saved from either editor: the people grid reads the NPC editor's list, so it reads again. */}
                <Button size="sm" disabled={busy} aria-label={`Save ${m.name}`} onClick={() => void from.saveMember(m).then(() => { if (from !== npcs) void npcs.refresh('npc'); })}>Save</Button>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}

/** The open person's or faction's own tools. */
function OpenOne({ title, w, form, btn, worldOn, extra }: {
  title: string; w: Editor; form: GmWorldForm; worldOn: boolean; extra: ReactNode;
  btn: (label: string, run: () => unknown, off?: boolean) => ReactNode;
}) {
  const kind = w.entry!.kind;
  // Every field the AI writes ('extra' keeps lines it doesn't).
  const fields = (GM_WORLD_FIELDS[kind] as readonly string[]).filter(f => f !== 'extra');
  const [field, setField] = useState(fields[1] ?? fields[0]!);
  return (
    <section className="gm-npcs-ai-part" aria-label={`For ${title}`}>
      <h3 className="gm-panel-title">{title}</h3>
      <div className="gm-row">
        {worldOn && btn('Fill Empty Fields', () => w.ai('fill', ''))}
        {extra}
      </div>
      {worldOn && (
        <div className="gm-row">
          <Select label="Field" value={field} onChange={e => setField(e.target.value)}>
            {fields.map(f => <option key={f} value={f}>{FIELD[f]!.label}</option>)}
          </Select>
          {btn('Write It Again', () => w.ai('field', '', field), !form.name.trim() && field !== 'name')}
        </div>
      )}
    </section>
  );
}
