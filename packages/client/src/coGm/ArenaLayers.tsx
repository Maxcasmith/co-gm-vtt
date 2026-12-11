import type { ArenaOp, Dungeon } from 'shared';
import { BASE_LAYER } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

interface Props {
  map: Dungeon;
  layerId: string;
  onPick: (layerId: string) => void;
  send: (ops: ArenaOp[]) => void;
}

/** The arena's layers, top first: pick the one tools work on, hide (the GM's view only), lock, reorder, rename, remove. */
export default function ArenaLayers({ map, layerId, onPick, send }: Props) {
  const layers = map.layers ?? [{ id: BASE_LAYER, name: 'Base', tiles: {} }];
  const picked = layers.find(l => l.id === layerId);
  return (
    <section className="gm-panel arena-layers" aria-label="Layers">
      <h3 className="gm-panel-title">Layers</h3>
      <ul className="arena-layer-list">
        {layers.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => (
          <li key={l.id} className="arena-layer">
            <Button size="sm" variant={l.id === layerId ? 'fill' : 'outline'} className="arena-layer-name" aria-pressed={l.id === layerId} onClick={() => onPick(l.id)}>{l.name}</Button>
            {/* Its utilities, apart from the name: icons, each named in its tooltip. */}
            <span className="arena-layer-tools">
              <Tooltip as={Button} text={l.hidden ? 'Show' : 'Hide'} size="sm" variant="ghost" className="arena-layer-tool" aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`} aria-pressed={!!l.hidden}
                onClick={() => send([{ op: 'layer:update', id: l.id, hidden: !l.hidden }])}><span aria-hidden="true">{l.hidden ? '◌' : '👁'}</span></Tooltip>
              <Tooltip as={Button} text={l.locked ? 'Unlock' : 'Lock'} size="sm" variant="ghost" className="arena-layer-tool" aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`} aria-pressed={!!l.locked}
                onClick={() => send([{ op: 'layer:update', id: l.id, locked: !l.locked }])}><span aria-hidden="true">{l.locked ? '🔒' : '🔓'}</span></Tooltip>
              <Tooltip as={Button} text="Raise" size="sm" variant="ghost" className="arena-layer-tool" aria-label={`Raise ${l.name}`} disabled={i === layers.length - 1}
                onClick={() => send([{ op: 'layer:move', id: l.id, to: i + 1 }])}><span aria-hidden="true">↑</span></Tooltip>
              <Tooltip as={Button} text="Lower" size="sm" variant="ghost" className="arena-layer-tool" aria-label={`Lower ${l.name}`} disabled={i === 0}
                onClick={() => send([{ op: 'layer:move', id: l.id, to: i - 1 }])}><span aria-hidden="true">↓</span></Tooltip>
              <Tooltip as={Button} text="Remove" size="sm" variant="ghost" className="arena-layer-tool" aria-label={`Remove ${l.name}`} disabled={layers.length === 1}
                onClick={() => send([{ op: 'layer:remove', id: l.id }])}><span aria-hidden="true">✕</span></Tooltip>
            </span>
          </li>
        ))}
      </ul>
      {picked && (
        <input
          key={picked.id} className="modal-input" aria-label="Layer name" defaultValue={picked.name}
          onBlur={e => { const name = e.target.value.trim(); if (name && name !== picked.name) send([{ op: 'layer:update', id: picked.id, name }]); }}
        />
      )}
      <Button size="sm" variant="outline" onClick={() => send([{ op: 'layer:add', id: crypto.randomUUID(), name: `Layer ${layers.length + 1}` }])}>Add Layer</Button>
    </section>
  );
}
