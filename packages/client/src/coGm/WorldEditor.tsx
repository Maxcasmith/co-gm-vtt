import { useState } from 'react';
import { LORE_SECTIONS, type GmNpcForm, type GmWorldAiPart, type GmWorldKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { useWorldEditor, type WorldTab } from './useWorldEditor.ts';
import WorldForm from './WorldForm.tsx';
import RevealPicker from './RevealPicker.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The game's World Building switch (or the VDM tagged in): the AI may write entries. */
  aiOn: boolean;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
  onReveal: (key: string, players: string[]) => void;
}

const TABS: { tab: WorldTab; label: string; one: string }[] = [
  { tab: 'npc', label: 'People', one: 'Person' },
  { tab: 'location', label: 'Places', one: 'Place' },
  { tab: 'faction', label: 'Factions', one: 'Faction' },
  { tab: 'lore', label: 'Lore', one: '' },
];

/**
 * The world editors (docs/CO-GM.md, chunk 3): people, places, factions and the lore, written by hand or with the AI,
 * saved as the same files the Planning VDM writes, each shown to the players the GM picks (their codex).
 */
export default function WorldEditor({ campaignId, platform, aiOn, players, onReveal }: Props) {
  const w = useWorldEditor(campaignId, platform, onReveal);
  const [idea, setIdea] = useState('');
  const e = w.entry;
  const current = TABS.find(t => t.tab === w.tab)!;
  const ai = (part: GmWorldAiPart, label: string) => aiOn && (
    <Button size="sm" variant="outline" color="secondary" disabled={!!w.busy || (part === 'whole' && !idea.trim())} onClick={() => w.ai(part, idea)}>{`AI: ${label}`}</Button>
  );
  const knownTo = (key: string) => w.codex[key as keyof typeof w.codex] ?? [];

  return (
    <section className="gm-panel gm-world" aria-label="World">
      <h2 className="gm-panel-title">World</h2>
      <div className="gm-row" role="tablist">
        {TABS.map(t => (
          <Button key={t.tab} size="sm" variant={w.tab === t.tab ? 'fill' : 'ghost'} role="tab" aria-selected={w.tab === t.tab} onClick={() => w.setTab(t.tab)}>{t.label}</Button>
        ))}
      </div>
      {w.error && <p className="gm-refusal" role="alert">{w.error}</p>}
      {w.busy && <p className="gm-hint">Working…</p>}

      {w.tab === 'lore' ? (
        w.lore && LORE_SECTIONS.map(s => (
          <div key={s} className="gm-world-lore">
            <Textarea label={s} rows={3} value={w.lore![s]} onChange={ev => w.editLore(s, ev.target.value)} />
            <div className="gm-row">
              <Button size="sm" disabled={!!w.busy} aria-label={`Save ${s}`} onClick={() => w.saveLore(s)}>Save</Button>
            </div>
            <RevealPicker players={players} known={knownTo(`lore/${s}`)} onChange={p => w.reveal(`lore/${s}`, p)} />
          </div>
        ))
      ) : (
        <>
          <Button size="sm" variant="outline" onClick={w.newEntry}>{`New ${current.one}`}</Button>
          <ul className="gm-world-list">
            {w.lists[w.tab].map(l => (
              <li key={l.slug} className="gm-row">
                <Button size="sm" variant="ghost" onClick={() => w.open(l.slug)}>{l.name}</Button>
                <Button size="sm" variant="ghost" color="danger" aria-label={`Delete ${l.name}`} onClick={() => w.remove(l.kind, l.slug)}>✕</Button>
              </li>
            ))}
          </ul>
        </>
      )}

      {e && w.tab !== 'lore' && (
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
          <Button disabled={!e.form.name.trim() || !!w.busy} onClick={w.save}>Save</Button>
          {e.slug && <RevealPicker players={players} known={knownTo(`${e.kind}/${e.slug}`)} onChange={p => w.reveal(`${e.kind}/${e.slug}`, p)} />}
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
      )}
    </section>
  );
}
