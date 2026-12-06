import { useState } from 'react';
import type { Dungeon } from 'shared';
import { Button } from '../components/Button/Button.tsx';

export interface LibraryArena { id: string; name: string; width: number; height: number }

interface Props {
  arenas: LibraryArena[];
  /** The map in the editor; none when there's nothing to edit (no scene open, the table on none). */
  map?: Dungeon | null;
  /** Editing a library arena, off the table. */
  offTable: boolean;
  onNew: (name: string, width: number, height: number) => void;
  onOpen: (arenaId: string) => void;
  onDelete: (arenaId: string) => void;
  onSave: (mapId: string, name: string) => void;
  onBack: () => void;
}

/** The game's scenes (chunk 4c; saved arenas, chunk 2b): make one, open one off the table, save the map in the editor
 * as one. */
export default function ArenaLibrary({ arenas, map, offTable, onNew, onOpen, onDelete, onSave, onBack }: Props) {
  const [name, setName] = useState('New Scene');
  const [width, setWidth] = useState(20);
  const [height, setHeight] = useState(15);
  return (
    <section className="gm-panel arena-library" aria-label="Scene library">
      <h3 className="gm-panel-title">Scenes</h3>
      {offTable && <Button size="sm" variant="outline" onClick={onBack}>Edit the Table&apos;s Map</Button>}
      <ul className="arena-library-list">
        {arenas.map(a => (
          <li key={a.id} className="gm-row">
            <span>{a.name} ({a.width}×{a.height})</span>
            <Button size="sm" variant="ghost" aria-label={`Open ${a.name}`} onClick={() => onOpen(a.id)}>Open</Button>
            <Button size="sm" variant="ghost" color="danger" aria-label={`Delete ${a.name}`} onClick={() => onDelete(a.id)}>Delete</Button>
          </li>
        ))}
      </ul>
      {map && <Button size="sm" variant="outline" onClick={() => onSave(map.id, map.name)}>Save Map as a Scene</Button>}
      <div className="gm-row">
        <input className="modal-input" aria-label="New scene name" value={name} onChange={e => setName(e.target.value)} />
        <input type="number" min={1} max={100} className="modal-input arena-size" aria-label="Width" value={width} onChange={e => setWidth(Number(e.target.value) || 1)} />
        <input type="number" min={1} max={100} className="modal-input arena-size" aria-label="Height" value={height} onChange={e => setHeight(Number(e.target.value) || 1)} />
        <Button size="sm" disabled={!name.trim()} onClick={() => onNew(name.trim(), width, height)}>New Scene</Button>
      </div>
    </section>
  );
}
