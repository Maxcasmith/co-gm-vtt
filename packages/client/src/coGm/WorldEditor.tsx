import { LORE_SECTIONS } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { useWorldEditor } from './useWorldEditor.ts';
import RevealPicker from './RevealPicker.tsx';

interface Props {
  /** The lore's editor (the World Map tab): the page holds it. */
  w: ReturnType<typeof useWorldEditor>;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
}

/**
 * The world's lore (docs/CO-GM.md, chunk 3), section by section, saved as the same files the Planning VDM writes, each
 * shown to the players the GM picks (their codex). People and factions have the NPCs and Factions window, places the
 * Settlements tab and the world map's Points of Interest.
 */
export default function WorldEditor({ w, players }: Props) {
  const knownTo = (key: string) => w.codex[key as keyof typeof w.codex] ?? [];

  return (
    <section className="gm-panel gm-world" aria-label="Lore">
      <h2 className="gm-panel-title">Lore</h2>
      {w.error && <p className="gm-refusal" role="alert">{w.error}</p>}
      {w.busy && <p className="gm-hint">Working…</p>}
      {w.lore && LORE_SECTIONS.map(s => (
        <div key={s} className="gm-world-lore">
          <Textarea label={s} rows={3} value={w.lore![s]} onChange={ev => w.editLore(s, ev.target.value)} />
          <div className="gm-row">
            <Button size="sm" disabled={!!w.busy} aria-label={`Save ${s}`} onClick={() => w.saveLore(s)}>Save</Button>
          </div>
          <RevealPicker players={players} known={knownTo(`lore/${s}`)} onChange={p => w.reveal(`lore/${s}`, p)} />
        </div>
      ))}
    </section>
  );
}
