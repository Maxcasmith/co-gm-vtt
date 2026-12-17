import { PROP_COVERS, type ArenaOp, type Dungeon, type DungeonEntity } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import StairsLink from './StairsLink.tsx';
import { quarterTurn } from './arenaGeometry.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  item: DungeonEntity;
  /** The scene the item is on. */
  map: Dungeon;
  /** Every scene: stairs can lead to one. */
  arenas: { id: string; name: string }[];
  send: (ops: ArenaOp[]) => void;
}

const COVER_NAMES: Record<string, string> = { none: 'None (flat)', half: 'Half', threeQuarters: 'Three-quarters (blocks)', total: 'Total (blocks, hides)' };
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

/** The selected item's properties, each change sent as it's made. */
export default function ArenaItemPanel({ campaignId, platform, item, map, arenas, send }: Props) {
  const update = (patch: Partial<DungeonEntity>) => send([{ op: 'update', id: item.id, patch }]);
  const num = (v: string) => (v === '' ? undefined : Number(v));
  const trap = item.trap;
  const damage = trap?.effects.find(e => e.type === 'damage') as { scaling?: { base?: string } } | undefined;

  return (
    <section className="gm-panel arena-item" aria-label={`Selected: ${item.name}`}>
      <h3 className="gm-panel-title">{item.name}</h3>
      {/* A person's name is changed on their own form. */}
      {item.type !== 'npc' && <input key={`${item.id}-name`} className="modal-input" aria-label="Name" defaultValue={item.name}
        onBlur={e => { const name = e.target.value.trim(); if (name && name !== item.name) update({ name }); }} />}
      {(item.type === 'npc' || (item.type === 'trap' && item.trap)) && (
        <label className="gm-row">
          <input type="checkbox" aria-label="Hidden" checked={!item.discovered} onChange={e => update({ discovered: !e.target.checked })} /> Hidden
        </label>
      )}
      {item.type === 'npc' && !item.known && <p className="gm-hint">Players see “Someone” until one of them knows this person.</p>}
      {item.type === 'object' && (
        <>
          <label className="gm-row">Cover
            <select className="modal-input" aria-label="Cover" value={item.cover ?? 'half'} onChange={e => update({ cover: e.target.value as DungeonEntity['cover'] })}>
              {PROP_COVERS.map(c => <option key={c} value={c}>{COVER_NAMES[c]}</option>)}
            </select>
          </label>
          <label className="gm-row">HP
            <input type="number" min={0} className="modal-input" aria-label="HP" defaultValue={item.hp ?? ''} onBlur={e => update({ hp: num(e.target.value) })} />
          </label>
          <label className="gm-row">Light (ft)
            <input type="number" min={0} step={5} className="modal-input" aria-label="Light (ft)" defaultValue={item.emission ?? 0} onBlur={e => update({ emission: num(e.target.value) || undefined })} />
          </label>
          <div className="gm-row">
            <Button size="sm" variant="outline" aria-label="Turn left" onClick={() => update(quarterTurn(item, -1))}>↺</Button>
            <Button size="sm" variant="outline" aria-label="Turn right" onClick={() => update(quarterTurn(item, 1))}>↻</Button>
            <span className="gm-hint">R / Shift+R</span>
          </div>
          {item.transform && (
            <label className="gm-row">Turn (°)
              <input type="number" step={15} className="modal-input" aria-label="Turn" value={Math.round(item.transform.rot)}
                onChange={e => update({ transform: { ...item.transform!, rot: Number(e.target.value) || 0 } })} />
            </label>
          )}
        </>
      )}
      {item.type === 'door' && (
        <label className="gm-row">State
          <select className="modal-input" aria-label="Door state" value={item.doorState ?? 'closed'} onChange={e => update({ doorState: e.target.value as DungeonEntity['doorState'] })}>
            {['open', 'closed', 'locked'].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      )}
      {item.type === 'trap' && trap && (
        <>
          <label className="gm-row">Spot DC
            <input type="number" className="modal-input" aria-label="Spot DC" defaultValue={item.hideDC ?? 15} onBlur={e => update({ hideDC: num(e.target.value) })} />
          </label>
          <label className="gm-row">Save
            <select className="modal-input" aria-label="Save" value={trap.save?.ability ?? 'dex'}
              onChange={e => update({ trap: { ...trap, save: { ability: e.target.value as never, dc: trap.save?.dc ?? 13, halfOnSave: true } } })}>
              {ABILITIES.map(a => <option key={a} value={a}>{a.toUpperCase()}</option>)}
            </select>
          </label>
          <label className="gm-row">Save DC
            <input type="number" className="modal-input" aria-label="Save DC" defaultValue={trap.save?.dc ?? 13}
              onBlur={e => update({ trap: { ...trap, save: { ability: trap.save?.ability ?? 'dex', dc: Number(e.target.value) || 13, halfOnSave: true } } })} />
          </label>
          <label className="gm-row">Damage
            <input className="modal-input" aria-label="Damage" defaultValue={damage?.scaling?.base ?? ''} placeholder="2d6"
              onBlur={e => update({ trap: { ...trap, effects: e.target.value.trim() ? [{ type: 'damage', damageType: 'Piercing', scaling: { mode: 'spell-slot', base: e.target.value.trim(), tiers: [] } }] as never : [] } })} />
          </label>
        </>
      )}
      {item.type === 'loot' && (
        <label className="gm-row">Contents
          <input className="modal-input" aria-label="Contents" defaultValue={(item.contents ?? []).join(', ')} placeholder="Rope, 20 gold"
            onBlur={e => update({ contents: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} />
        </label>
      )}
      {item.type === 'stairs' && <StairsLink campaignId={campaignId} platform={platform} item={item} map={map} arenas={arenas} send={send} />}
      <Button size="sm" variant="outline" color="danger" onClick={() => send([{ op: 'remove', id: item.id }])}>{item.type === 'npc' ? 'Remove' : 'Delete'}</Button>
    </section>
  );
}
