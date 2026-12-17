import { useEffect, type ComponentProps } from 'react';
import type { ArenaOp, Dungeon } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import type { ArenaTool } from './arenaPress.ts';
import { quarterTurn } from './arenaGeometry.ts';
import type { ArenaEditorApi } from './useArenaEditor.ts';
import ArenaLayers from './ArenaLayers.tsx';
import ArenaPalette from './ArenaPalette.tsx';
import ArenaItemPanel from './ArenaItemPanel.tsx';
import ArenaLibrary, { type LibraryArena } from './ArenaLibrary.tsx';
import ArenaAiHelpers from './ArenaAiHelpers.tsx';

/** Each tool as a square icon, as the World Map's: its name is its tooltip and accessible name. */
const TOOLS: { tool: ArenaTool; label: string; icon: string }[] = [
  { tool: 'select', label: 'Select', icon: '↖' }, { tool: 'paint', label: 'Paint', icon: '▦' }, { tool: 'erase', label: 'Erase', icon: '⌫' },
  { tool: 'prop', label: 'Prop', icon: '⚱' }, { tool: 'image', label: 'Image', icon: '▣' }, { tool: 'light', label: 'Light', icon: '☀' },
  { tool: 'door', label: 'Door', icon: '▯' }, { tool: 'trap', label: 'Trap', icon: '⚠' }, { tool: 'loot', label: 'Loot', icon: '◆' },
  { tool: 'stairs', label: 'Stairs', icon: '☰' },
];

interface Props {
  campaignId: string;
  platform: Platform;
  map: Dungeon;
  editor: ArenaEditorApi;
  send: (ops: ArenaOp[]) => void;
  /** Ctrl+Z: the map's last edit undone (the server keeps what it was). */
  onUndo: () => void;
  arenas: LibraryArena[];
  offTable: boolean;
  library: Omit<ComponentProps<typeof ArenaLibrary>, 'map' | 'offTable'>;
  ai: ComponentProps<typeof ArenaAiHelpers>;
}

/** The scene editor's side panel, the Scenes tab's sidebar (docs/CO-GM.md, chunks 2b and 4c). Presses on the map go to
 * `editor.onPress` (GmMap). */
export default function ArenaEditor({ campaignId, platform, map, editor, send, onUndo, arenas, offTable, library, ai }: Props) {
  const { state, set, selected } = editor;
  // Ctrl+Z (Cmd+Z) undoes the scene's last edit, as on the world and town maps; Delete (or Backspace) removes the picked
  // item; R turns a picked prop a quarter clockwise, Shift+R back. Not while typing; a checkbox isn't typing, and keeps
  // the focus through presses on the map.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); onUndo(); }
      else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && selected?.type === 'object') {
        e.preventDefault();
        send([{ op: 'update', id: selected.id, patch: quarterTurn(selected, e.shiftKey ? -1 : 1) }]);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault();
        send([{ op: 'remove', id: selected.id }]);
        set({ selectedId: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onUndo, selected, send, set]);
  return (
    <section className="gm-panel arena-editor" aria-label="Scene editor">
      <h2 className="gm-panel-title">Editing: {map.name}</h2>
      <div className="gm-icon-tools" role="toolbar" aria-label="Tools">
        {TOOLS.map(t => (
          <Tooltip as={Button} key={t.tool} text={t.label} aria-label={t.label} size="sm" variant={state.tool === t.tool ? 'fill' : 'outline'} className="gm-icon-tool"
            aria-pressed={state.tool === t.tool} onClick={() => set({ tool: t.tool })}><span aria-hidden="true">{t.icon}</span></Tooltip>
        ))}
      </div>
      <div className="gm-row">
        <label className="gm-check"><input type="checkbox" checked={state.snap} onChange={e => set({ snap: e.target.checked })} /> Snap to grid</label>
        {state.snap && <span className="gm-hint">Hold Shift for freehand</span>}
      </div>
      {!map.width && <p className="gm-hint">An empty scene: pick a tile and paint anywhere on the map. It grows as you draw, and trims back as you erase.</p>}
      <ArenaPalette campaignId={campaignId} platform={platform} state={state} set={set} />
      {selected && <ArenaItemPanel key={selected.id} campaignId={campaignId} platform={platform} item={selected} map={map} arenas={arenas} send={send} />}
      <ArenaLayers map={map} layerId={state.layerId} onPick={layerId => set({ layerId })} send={send} />
      <section className="gm-panel" aria-label="Lighting">
        <label className="gm-row">Light level
          <input type="range" min={0} max={1} step={0.05} aria-label="Light level" value={map.illumination ?? 1}
            onChange={e => send([{ op: 'illumination', value: Number(e.target.value) }])} />
        </label>
        {(map.pointLights ?? []).map((l, i) => (
          <div key={`${l.gx},${l.gy},${i}`} className="gm-row">
            <span>Light at {l.gx}, {l.gy} ({l.rangeFt} ft)</span>
            <Button size="sm" variant="ghost" aria-label={`Remove light at ${l.gx}, ${l.gy}`} onClick={() => send([{ op: 'light:remove', index: i }])}>✕</Button>
          </div>
        ))}
      </section>
      <ArenaAiHelpers {...ai} />
      <ArenaLibrary map={map} offTable={offTable} {...library} />
    </section>
  );
}
