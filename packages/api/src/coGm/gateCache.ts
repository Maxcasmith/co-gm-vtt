import type { WorldMeta } from 'shared';

// Co-GM games' AI settings, by campaign, for the sync checks in providers/index.ts (coGm/gate.ts). Kept apart from
// gate.ts so storage.ts can feed it on every world.json write without importing storage back. Full-AI games aren't
// stored: a game missing here reads as full AI, so every co-GM game is loaded at boot (primeGate).
const settings = new Map<string, Pick<WorldMeta, 'mode' | 'gm'>>();

export function rememberMeta(cid: string, meta: WorldMeta | null): void {
  if (meta?.mode === 'co-gm') settings.set(cid, { mode: meta.mode, ...(meta.gm ? { gm: meta.gm } : {}) });
  else settings.delete(cid);
}

export const cachedMeta = (cid: string) => settings.get(cid) ?? null;

/** Whether a human runs `cid`'s table right now: a co-GM game whose VDM isn't tagged in. Creature turns wait on them,
 * and they say how a roll went (no DC is guessed for one). */
export function humanGmAtTable(cid: string): boolean {
  const meta = cachedMeta(cid);
  return meta?.mode === 'co-gm' && !!meta.gm && !meta.gm.vdmTagged;
}

/** Test helper: forget every game. */
export function clearGate(): void {
  settings.clear();
}
