import type { PlotHook, PuzzleTemplate } from 'shared';
import type { PoolCall } from './PoolEditor.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How the plot hook pool reads in PoolEditor — the same in Admin → Plot Hooks and the GM's catalog. */
export const PLOT_HOOK_VIEW = {
  noun: 'plot hook', title: 'Plot Hook Pool', sigil: '📜', newLabel: 'New arc', emptyText: 'No plot hooks yet.',
  intro: 'Write an arc as you\'d tell it — the VDM normalizes it into a reusable skeleton, then picks and reflavors from this pool during play.',
  placeholder: 'e.g. The party is sent with the kingsguard to protect a village from intruders. The kingsguard burn it down to blame the intruders...',
  counts: (hook: PlotHook) => `${plural(hook.beats.length, 'beat')} · ${plural(hook.usedIn.length, 'use')}`,
  details: (hook: PlotHook) => (
    <>
      {hook.tags.length > 0 && <p className="modal-hint"><strong>Tags:</strong> {hook.tags.join(', ')}</p>}
      {hook.structuralRequirements.length > 0 && <p className="modal-hint"><strong>Needs:</strong> {hook.structuralRequirements.join('; ')}</p>}
      <ol className="plot-hook-beats">{hook.beats.map(beat => <li key={beat.order}>{beat.function}</li>)}</ol>
    </>
  ),
};

/** How the puzzle pool reads in PoolEditor — the same in Admin → Puzzles and the GM's catalog. */
export const PUZZLE_VIEW = {
  noun: 'puzzle', title: 'Puzzle Pool', sigil: '🧩', newLabel: 'New puzzle', emptyText: 'No puzzles yet.',
  intro: 'Write a puzzle you ran, as you\'d tell it — the setting, what barred the way, the clues and where they hid, the answer, what a wrong one cost. It\'s stripped into a reusable template, and dungeon generation picks from this pool and dresses it for each place.',
  placeholder: 'e.g. A barred way, a mechanism beside it, clues hidden in other rooms that explain it, and what a wrong guess cost...',
  counts: (t: PuzzleTemplate) => `${t.difficulty} · ${plural(t.layers.length, 'layer')} · ${plural(t.usedIn.length, 'use')}`,
  details: (t: PuzzleTemplate) => (
    <>
      {t.builderRole && <p className="modal-hint"><strong>Built by:</strong> {t.builderRole}</p>}
      <ol className="plot-hook-beats">
        {t.layers.map(layer => (
          <li key={layer.order}>
            <strong>{layer.role} · {layer.shape} · {layer.stakes}</strong> — {layer.function}
            {layer.clueRoles.length > 0 && <> <em>Clues: {layer.clueRoles.join('; ')}</em></>}
          </li>
        ))}
      </ol>
    </>
  ),
};

/** The shared pool's admin routes (api routes/admin.ts). */
export const adminPoolCall = (adminToken: string, pool: 'plot-hooks' | 'puzzle-templates'): PoolCall => async (path, method, body) => {
  const r = await fetch(`${API}/api/admin/${pool}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...adminTokenHeader(adminToken) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `${pool}: ${r.status}`);
  return r.json();
};
