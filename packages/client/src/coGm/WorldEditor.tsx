import { LORE_SECTIONS } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { useWorldEditor, WorldTab } from './useWorldEditor.ts';
import WorldEntry from './WorldEntry.tsx';
import RevealPicker from './RevealPicker.tsx';

interface Props {
  /** The section's editor, on factions (the NPCs and Factions tab) or the lore (the World Map tab): the page holds it, so
   * the folder tree can open a faction in it. */
  w: ReturnType<typeof useWorldEditor>;
  /** The game's World Building switch (or the VDM tagged in): the AI may write entries. */
  aiOn: boolean;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
}

const TABS: { tab: WorldTab; label: string; one: string }[] = [
  { tab: 'faction', label: 'Factions', one: 'Faction' },
  { tab: 'lore', label: 'Lore', one: '' },
];

/**
 * A World section (docs/CO-GM.md, chunk 3): the factions or the lore, written by hand or with the AI, saved as the same
 * files the Planning VDM writes, each shown to the players the GM picks (their codex). People have the NPCs tab, places
 * the Settlements tab and the world map's Points of Interest.
 */
export default function WorldEditor({ w, aiOn, players }: Props) {
  const current = TABS.find(t => t.tab === w.tab)!;
  const knownTo = (key: string) => w.codex[key as keyof typeof w.codex] ?? [];

  return (
    <section className="gm-panel gm-world" aria-label={current.label}>
      <h2 className="gm-panel-title">{current.label}</h2>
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
        // Which to open is the folder tree's (GmTree).
        <Button size="sm" variant="outline" onClick={w.newEntry}>{`New ${current.one}`}</Button>
      )}

      {w.tab !== 'lore' && <WorldEntry w={w} aiOn={aiOn} players={players} />}
    </section>
  );
}
