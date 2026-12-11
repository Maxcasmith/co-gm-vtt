import { useState } from 'react';
import type { Dungeon } from 'shared';
import { Button } from '../components/Button/Button.tsx';

export interface LibraryArena { id: string; name: string; width: number; height: number }

interface Props {
  /** The map in the editor; none when there's nothing to edit (no scene open, the table on none). */
  map?: Dungeon | null;
  /** Editing a library arena, off the table. */
  offTable: boolean;
  /** A new, empty scene: it has no size until the GM paints on it, and grows to fit. */
  onNew: (name: string) => void;
  onDelete: (arenaId: string) => void;
  onSave: (mapId: string, name: string) => void;
  onBack: () => void;
}

/** The game's scenes (chunk 4c; saved arenas, chunk 2b): make one, delete the one open off the table, save the map in
 * the editor as one. Which to open is the folder tree's (GmTree). */
export default function ArenaLibrary({ map, offTable, onNew, onDelete, onSave, onBack }: Props) {
  const [name, setName] = useState('New Scene');
  return (
    <section className="gm-panel arena-library" aria-label="Scene library">
      <h3 className="gm-panel-title">Scenes</h3>
      {offTable && <Button size="sm" variant="outline" onClick={onBack}>Edit the Table&apos;s Map</Button>}
      {offTable && map && <Button size="sm" variant="ghost" color="danger" onClick={() => onDelete(map.id)}>{`Delete ${map.name}`}</Button>}
      {map && <Button size="sm" variant="outline" onClick={() => onSave(map.id, map.name)}>Save Map as a Scene</Button>}
      <div className="gm-row">
        <input className="modal-input" aria-label="New scene name" value={name} onChange={e => setName(e.target.value)} />
        <Button size="sm" disabled={!name.trim()} onClick={() => onNew(name.trim())}>New Scene</Button>
      </div>
    </section>
  );
}
