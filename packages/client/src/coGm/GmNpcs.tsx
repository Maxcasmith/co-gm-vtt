import { useEffect, useState, type ReactNode } from 'react';
import type { GmWorldListing } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { factionColour } from './drawFactions.ts';
import { API } from './gmFetch.ts';
import type { useWorldEditor } from './useWorldEditor.ts';
import WorldEntry from './WorldEntry.tsx';

type Editor = ReturnType<typeof useWorldEditor>;

interface Props {
  /** The page's editors, on people and on factions: the folder tree opens one in them too. */
  npcs: Editor;
  factions: Editor;
  /** The people shown: everyone, or the folder tree's picked folder's. */
  people: GmWorldListing[];
  /** The folder picked in the folder tree, whose people these are; null shows everyone. */
  folder: string | null;
  /** Back to everyone. */
  onAll: () => void;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
  /** The open one's record (`npc/<slug>`, `faction/<slug>`), shown under its form. */
  record?: (key: string) => ReactNode;
}

/** Faction name for the people in none. */
const NONE = 'Independent';

/** The NPCs and Factions window (docs/CO-GM.md, NPCs; Max 2026-12-11): on the left the people, a card each (face, name,
 * role) grouped by faction, over the factions, a card each in its map colour — each with its New button; on the right
 * the form of whichever was opened last. */
export default function GmNpcs({ npcs, factions, people, folder, onAll, players, record }: Props) {
  // The form shown: the editor that opened something last (here, or from the folder tree).
  const [last, setLast] = useState<'npc' | 'faction'>('npc');
  // Any change to one's draft brings it forward: opened, new, or written by the AI tools in Context.
  useEffect(() => { if (npcs.entry) setLast('npc'); }, [npcs.entry]);
  useEffect(() => { if (factions.entry) setLast('faction'); }, [factions.entry]);
  const shown = last === 'npc' ? npcs : factions;

  const groups = new Map<string, GmWorldListing[]>();
  for (const p of people) {
    const f = p.faction?.trim() || NONE;
    groups.set(f, [...groups.get(f) ?? [], p]);
  }
  // Factions by name, the independents last.
  const order = [...groups.keys()].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b)));
  const openSlug = (w: Editor) => (shown === w ? w.entry?.slug || null : null);

  return (
    <div className="gm-people">
      <div className="gm-people-lists">
        <section className="gm-people-list" aria-label="NPCs">
          <div className="gm-row gm-people-head">
            <h2 className="gm-panel-title">{folder !== null ? `NPCs in ${folder}` : 'NPCs'}</h2>
            {folder !== null && <Button size="sm" variant="ghost" onClick={onAll}>Show Everyone</Button>}
            <Button size="sm" variant="outline" onClick={() => { npcs.newEntry(); setLast('npc'); }}>New Person</Button>
          </div>
          {!people.length && <p className="gm-hint">{folder !== null ? 'No one in this folder.' : 'No one yet. Start with New Person.'}</p>}
          {order.map(f => (
            <section key={f} className="gm-npc-group" aria-label={f}>
              <h3 className="gm-panel-title">{f}</h3>
              <ul className="gm-npc-grid">
                {groups.get(f)!.map(p => (
                  <li key={p.slug}>
                    <button type="button" className="gm-npc-card" aria-pressed={openSlug(npcs) === p.slug} onClick={() => { void npcs.open(p.slug); setLast('npc'); }}>
                      {p.portrait ? <img className="gm-npc-face" src={`${API}${p.portrait}`} alt="" /> : <span className="gm-npc-face" aria-hidden="true" />}
                      <span className="gm-npc-name">{p.name}</span>
                      {p.role && <span className="gm-npc-role">{p.role}</span>}
                    </button>
                    <button type="button" className="gm-npc-delete" aria-label={`Delete ${p.name}`} onClick={() => { setLast('npc'); void npcs.remove('npc', p.slug); }}>✕</button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </section>
        <section className="gm-people-list" aria-label="Factions">
          <div className="gm-row gm-people-head">
            <h2 className="gm-panel-title">Factions</h2>
            <Button size="sm" variant="outline" onClick={() => { factions.newEntry(); setLast('faction'); }}>New Faction</Button>
          </div>
          {!factions.lists.faction.length && <p className="gm-hint">No factions yet.</p>}
          <ul className="gm-npc-grid gm-faction-grid">
            {factions.lists.faction.map(f => (
              <li key={f.slug}>
                <button type="button" className="gm-npc-card gm-faction-card" aria-pressed={openSlug(factions) === f.slug} onClick={() => { void factions.open(f.slug); setLast('faction'); }}>
                  <svg className="gm-faction-swatch" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={factionColour(f.slug, f.colour)} /></svg>
                  <span className="gm-npc-name">{f.name}</span>
                </button>
                <button type="button" className="gm-npc-delete" aria-label={`Delete ${f.name}`} onClick={() => { setLast('faction'); void factions.remove('faction', f.slug); }}>✕</button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="gm-people-form" aria-label={last === 'npc' ? 'NPC' : 'Faction'}>
        {shown.error && <p className="gm-refusal" role="alert">{shown.error}</p>}
        {shown.busy && <p className="gm-hint">Working…</p>}
        {shown.entry ? <WorldEntry w={shown} players={players} />
          : <p className="gm-hint">Pick a person or a faction, or make a new one.</p>}
        {shown.entry?.slug && record?.(`${shown.entry.kind}/${shown.entry.slug}`)}
      </section>
    </div>
  );
}
