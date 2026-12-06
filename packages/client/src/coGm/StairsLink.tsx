import { useEffect, useState } from 'react';
import type { ArenaOp, Dungeon, DungeonEntity } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The stairs picked. */
  item: DungeonEntity;
  /** The scene they're on. */
  map: Dungeon;
  /** Every scene. */
  arenas: { id: string; name: string }[];
  send: (ops: ArenaOp[]) => void;
}

/** The stairs on a scene: this one's from the map in hand, another's as saved. */
function useStairsOn(campaignId: string, platform: Platform, map: Dungeon, sceneId: string): DungeonEntity[] {
  const [far, setFar] = useState<Dungeon | null>(null);
  useEffect(() => {
    setFar(null);
    if (sceneId && sceneId !== map.id) void gmFetch<Dungeon>(campaignId, `arenas/${sceneId}`, platform).then(setFar, () => {});
  }, [campaignId, platform, map.id, sceneId]);
  const on = sceneId === map.id ? map : far;
  return (on?.entities ?? []).filter(e => e.type === 'stairs');
}

/** Where a stairs leads (docs/CO-GM.md, chunk 4c): paired with stairs on this scene or another — both sides know it —
 * or unpaired. A player taking them goes alone. */
export default function StairsLink({ campaignId, platform, item, map, arenas, send }: Props) {
  const [scene, setScene] = useState('');
  const [to, setTo] = useState('');
  const choices = useStairsOn(campaignId, platform, map, scene).filter(e => e.id !== item.id);
  const linkedScene = item.linkTo ? item.linkScene ?? map.id : '';
  const partner = useStairsOn(campaignId, platform, map, linkedScene).find(e => e.id === item.linkTo);
  const sceneName = (id: string) => (id === map.id ? map.name : arenas.find(a => a.id === id)?.name ?? 'another scene');

  return (
    <div className="gm-panel" aria-label="Stairs">
      {item.linkTo
        ? (
          <div className="gm-row">
            <p className="gm-hint">{`Leads to ${partner?.name ?? 'stairs'} on ${sceneName(linkedScene)}`}</p>
            <Button size="sm" variant="ghost" onClick={() => send([{ op: 'unlinkStairs', id: item.id }])}>Unlink</Button>
          </div>
        )
        : <p className="gm-hint">Leads nowhere yet.</p>}
      <label className="gm-row">Scene
        <select className="modal-input" aria-label="Leads to scene" value={scene} onChange={e => { setScene(e.target.value); setTo(''); }}>
          <option value="">Pick a scene</option>
          <option value={map.id}>{`This scene (${map.name})`}</option>
          {arenas.filter(a => a.id !== map.id).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      {scene && (
        <label className="gm-row">Stairs
          <select className="modal-input" aria-label="Leads to stairs" value={to} onChange={e => setTo(e.target.value)}>
            <option value="">{choices.length ? 'Pick the stairs' : 'No stairs there'}</option>
            {choices.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
      )}
      <Button size="sm" disabled={!scene || !to} onClick={() => send([{ op: 'linkStairs', id: item.id, toScene: scene, toId: to }])}>Link</Button>
    </div>
  );
}
