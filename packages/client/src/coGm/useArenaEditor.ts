import { useCallback, useRef, useState } from 'react';
import { BASE_LAYER, type ArenaOp, type Dungeon } from 'shared';
import type { Pt } from './arenaGeometry.ts';
import { endGesture, moveGesture, startGesture, type EditorState, type Preview } from './arenaPress.ts';
import { useHeld } from './useHeld.ts';

/** Turns a pointer's client position into cells on the map. */
export type ToCell = (clientX: number, clientY: number) => Pt;

/** The arena editor's state for `map`: the tool, layer and picks, what's selected, and the drag in progress. `onPress`
 * is what the map calls on a left press; the drag is followed on the window until release, then `send`s its ops. Snap to
 * grid is held per game (useHeld). */
export function useArenaEditor(campaignId: string, map: Dungeon | null, send: (ops: ArenaOp[]) => void) {
  const [snap, setSnap] = useHeld(campaignId, 'scenes:snap', false);
  const [state, setState] = useState<Omit<EditorState, 'snap'>>({ tool: 'select', layerId: BASE_LAYER, selectedId: null, tile: null, prop: null, image: null });
  const [preview, setPreview] = useState<Preview | null>(null);
  // The picked layer, while the map still has it; else the top one (a map with none paints on its base, made on first edit).
  const layerId = map?.layers?.some(l => l.id === state.layerId) ? state.layerId : (map?.layers?.at(-1)?.id ?? BASE_LAYER);
  const current: EditorState = { ...state, snap, layerId, selectedId: map?.entities.some(e => e.id === state.selectedId) ? state.selectedId : null };
  const latest = useRef({ map, current, send });
  latest.current = { map, current, send };

  const onPress = useCallback((at: Pt, toCell: ToCell) => {
    const { map: m, current: s } = latest.current;
    if (!m) return;
    let g = startGesture(m, s, at);
    setPreview(g.preview);
    const move = (e: MouseEvent) => { g = moveGesture(g, toCell(e.clientX, e.clientY), e.shiftKey); setPreview(g.preview); };
    // Shift pressed or let go with the mouse still: the preview follows at once.
    const shift = (e: KeyboardEvent) => { if (e.key === 'Shift') { g = moveGesture(g, g.last, e.type === 'keydown'); setPreview(g.preview); } };
    const up = (e: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('keydown', shift);
      window.removeEventListener('keyup', shift);
      g = moveGesture(g, toCell(e.clientX, e.clientY), e.shiftKey);
      const { ops, selectedId } = endGesture(g);
      setPreview(null);
      setState(prev => ({ ...prev, selectedId }));
      if (ops.length) latest.current.send(ops);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('keydown', shift);
    window.addEventListener('keyup', shift);
    window.addEventListener('mouseup', up, { once: true });
  }, []);

  const set = useCallback(({ snap: nextSnap, ...patch }: Partial<EditorState>) => {
    if (nextSnap !== undefined) setSnap(nextSnap);
    setState(prev => ({ ...prev, ...patch }));
  }, [setSnap]);
  const selected = current.selectedId ? map?.entities.find(e => e.id === current.selectedId) : undefined;
  return { state: current, set, preview, onPress, selected };
}

export type ArenaEditorApi = ReturnType<typeof useArenaEditor>;
