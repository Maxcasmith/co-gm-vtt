import { useState } from 'react';
import type { GmScenes, GroupColor } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  /** gm:scenes: every scene, and where each group is. */
  board: GmScenes;
  send: (event: 'gm:scene:table', payload: { track: GroupColor; sceneId: string | null }) => void;
}

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function GroupRow({ track, at, connected, board, send }: { track: GroupColor; at: string | null; connected: string[] } & Props) {
  const [pick, setPick] = useState('');
  const name = (id: string) => board.scenes.find(s => s.id === id)?.name ?? id;
  const group = title(track);
  const others = board.scenes.filter(s => s.id !== at && !connected.includes(s.id));
  return (
    <li className="gm-panel">
      <div className="gm-row">
        <p className="gm-hint">{at ? `${group} is on ${name(at)}` : `${group} is off the table`}</p>
        {/* The same scene again: shown to the GM, anyone missing from it stood back on it. */}
        {at && <Button size="sm" variant="ghost" onClick={() => send('gm:scene:table', { track, sceneId: at })}>{`Show ${group}'s scene`}</Button>}
      </div>
      <div className="gm-row">
        <select className="modal-input" aria-label={`Scene for ${group}`} value={pick} onChange={e => setPick(e.target.value)}>
          <option value="">Pick a scene</option>
          {connected.length > 0 && <optgroup label="Connected">{connected.map(id => <option key={id} value={id}>{name(id)}</option>)}</optgroup>}
          <optgroup label="All">{others.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
        </select>
        <Button size="sm" disabled={!pick || pick === at} onClick={() => { send('gm:scene:table', { track, sceneId: pick }); setPick(''); }}>{`Take ${group} here`}</Button>
        <Button size="sm" variant="outline" disabled={!at} onClick={() => send('gm:scene:table', { track, sceneId: null })}>{`Take ${group} off the scene`}</Button>
      </div>
    </li>
  );
}

/** The GM's scene picker (docs/CO-GM.md, chunk 4c): where each group is, and taking it onto any scene — those connected
 * to where it is (by stairs, or the scene of the place it's at) first — or off the table. */
export default function ScenePicker({ board, send }: Props) {
  return (
    <section className="gm-panel" aria-label="Scenes on the table">
      <h3 className="gm-panel-title">Scenes</h3>
      {!board.scenes.length && <p className="gm-hint">Make a scene in the editor first.</p>}
      <ul className="gm-world-list">
        {(Object.entries(board.groups) as [GroupColor, { at: string | null; connected: string[] }][]).map(([track, g]) => (
          <GroupRow key={track} track={track} at={g.at} connected={g.connected} board={board} send={send} />
        ))}
      </ul>
    </section>
  );
}
