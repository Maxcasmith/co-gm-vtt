import { Button } from '../components/Button/Button.tsx';
import type { useWorldEditor } from './useWorldEditor.ts';
import WorldEntry from './WorldEntry.tsx';

interface Props {
  /** The NPCs tab's editor, on people: the grid (GmNpcs) opens one in it. */
  w: ReturnType<typeof useWorldEditor>;
  aiOn: boolean;
  players: string[];
}

/** The NPCs tab's sidebar (docs/CO-GM.md, NPCs): New Person, and the person open's form. */
export default function NpcSidebar({ w, aiOn, players }: Props) {
  return (
    <section className="gm-panel" aria-label="NPC">
      <Button size="sm" variant="outline" onClick={w.newEntry}>New Person</Button>
      {w.error && <p className="gm-refusal" role="alert">{w.error}</p>}
      {w.busy && <p className="gm-hint">Working…</p>}
      <WorldEntry w={w} aiOn={aiOn} players={players} />
    </section>
  );
}
