import { useState } from 'react';
import type { GmNpcForm, GmWorldAiPart, GmWorldKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { useWorldEditor } from './useWorldEditor.ts';
import WorldForm from './WorldForm.tsx';
import RevealPicker from './RevealPicker.tsx';

interface Props {
  w: ReturnType<typeof useWorldEditor>;
  /** The game's World Building switch (or the VDM tagged in): the AI may write entries. */
  aiOn: boolean;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
}

/** The entry open in a world editor (docs/CO-GM.md, chunk 3): its form, notes, the AI helpers, who knows it, and a
 * faction's people the AI wrote. The World section's factions and the NPCs tab's people both use it. */
export default function WorldEntry({ w, aiOn, players }: Props) {
  const [idea, setIdea] = useState('');
  const e = w.entry;
  if (!e) return null;
  const ai = (part: GmWorldAiPart, label: string) => aiOn && (
    <Button size="sm" variant="outline" color="secondary" disabled={!!w.busy || (part === 'whole' && !idea.trim())} onClick={() => w.ai(part, idea)}>{`AI: ${label}`}</Button>
  );
  const known = w.codex[`${e.kind}/${e.slug}` as keyof typeof w.codex] ?? [];
  return (
    <div className="gm-world-entry">
      {aiOn && (
        <div className="gm-row">
          <Textarea label="Idea for the AI" rows={2} maxLength={1000} value={idea} onChange={ev => setIdea(ev.target.value)} />
          {ai('whole', 'Write It')}
          {ai('fill', 'Fill Empty Fields')}
          {e.kind === 'faction' && e.slug && ai('factionNpcs', 'Write Its People')}
        </div>
      )}
      <WorldForm kind={e.kind as GmWorldKind} slug={e.slug} form={e.form} places={w.lists.location} people={w.lists.npc} factions={w.lists.faction} onChange={w.edit} />
      <Textarea label="Notes" rows={3} value={e.notes} onChange={ev => w.setNotes(ev.target.value)} />
      <div className="gm-row">
        <Button disabled={!e.form.name.trim() || !!w.busy} onClick={w.save}>Save</Button>
        {e.slug && <Button variant="ghost" color="danger" disabled={!!w.busy} onClick={() => w.remove(e.kind, e.slug)}>{`Delete ${e.form.name}`}</Button>}
      </div>
      {e.slug && <RevealPicker players={players} known={known} onChange={p => w.reveal(`${e.kind}/${e.slug}`, p)} />}
      {w.members.length > 0 && (
        <section className="gm-panel" aria-label="Its people">
          {(w.members as GmNpcForm[]).map(m => (
            <div key={m.name} className="gm-row">
              <span className="gm-pick-name">{`${m.name}, ${m.role}`}</span>
              <Button size="sm" disabled={!!w.busy} aria-label={`Save ${m.name}`} onClick={() => w.saveMember(m)}>Save</Button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
