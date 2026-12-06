import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import type { AiFeature, PlotHook, PuzzleTemplate } from 'shared';
import { gmOnly } from './owner.ts';
import { aiOnFor } from './gate.ts';
import { gamePlotHooks, normalizePlotHook, saveGamePlotHooks } from '../plotHookPool.ts';
import { gamePuzzles, normalizePuzzle, saveGamePuzzles } from '../dungeon/puzzlePool.ts';
import { withUsageTags } from '../usage.ts';
import { parsePageParams } from '../utils/pagination.ts';
import { logError } from '../logger.ts';

// The GM's catalog (docs/CO-GM.md, chunk 5a): Admin → Plot Hooks and Admin → Puzzles for one game — the same prose in,
// the same normalizing model call, the same shape out — kept in the game's own copy of each pool (plotHookPool.ts,
// dungeon/puzzlePool.ts), which the VDM reads when tagged in. The call runs as the game's, under its switches.

type Entry = PlotHook | PuzzleTemplate;
interface Pool<T extends Entry> {
  path: string;
  feature: AiFeature;
  off: string;
  read: (cid: string) => Promise<T[]>;
  save: (cid: string, all: T[]) => Promise<void>;
  normalize: (rawText: string) => Promise<Omit<T, 'id' | 'rawText' | 'createdAt' | 'usedIn'>>;
  missing: string;
}

const POOLS = [
  { path: 'plot-hooks', feature: 'plotHookNormalize', off: 'AI is off for World Building in this game', read: gamePlotHooks, save: saveGamePlotHooks, normalize: normalizePlotHook, missing: 'Plot hook not found' } satisfies Pool<PlotHook>,
  { path: 'puzzle-templates', feature: 'puzzleNormalize', off: 'AI is off for Dungeons in this game', read: gamePuzzles, save: saveGamePuzzles, normalize: normalizePuzzle, missing: 'Puzzle not found' } satisfies Pool<PuzzleTemplate>,
];

const NOT_GM = "Only this game's GM can keep its catalog";

function register<T extends Entry>(router: Router, pool: Pool<T>): void {
  const base = `/:id/gm/${pool.path}`;
  /** The prose, normalized as the game's own call — or why not. */
  const normalized = async (cid: string, rawText: unknown): Promise<{ error: string; status: number } | Awaited<ReturnType<Pool<T>['normalize']>>> => {
    if (typeof rawText !== 'string' || !rawText.trim()) return { error: 'rawText is required', status: 400 };
    if (!aiOnFor(cid, pool.feature)) return { error: pool.off, status: 400 };
    return withUsageTags({ campaign: cid }, () => pool.normalize(rawText));
  };
  const failed = (x: object): x is { error: string; status: number } => 'error' in x && 'status' in x;

  router.get(base, async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const { page, pageSize } = parsePageParams(req, 10);
    const all = (await pool.read(cid)).slice().reverse(); // newest first, as the admin pool lists
    res.json({ items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length });
  });

  router.post(base, async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const rawText = req.body?.rawText as unknown;
    try {
      const got = await normalized(cid, rawText);
      if (failed(got)) { res.status(got.status).json({ error: got.error }); return; }
      const entry = { id: randomUUID(), rawText, ...got, createdAt: new Date().toISOString(), usedIn: [] } as unknown as T;
      await pool.save(cid, [...await pool.read(cid), entry]);
      res.json(entry);
    } catch (err) {
      logError(`coGm/catalogRoutes:create ${pool.path}`, err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Normalization failed' });
    }
  });

  // Re-normalizes the (possibly edited) prose — id, createdAt and usedIn survive untouched.
  router.put(`${base}/:entryId`, async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const all = await pool.read(cid);
      const existing = all.find(e => e.id === req.params.entryId);
      if (!existing) { res.status(404).json({ error: pool.missing }); return; }
      const rawText = req.body?.rawText as unknown;
      const got = await normalized(cid, rawText);
      if (failed(got)) { res.status(got.status).json({ error: got.error }); return; }
      const updated = { ...existing, rawText, ...got } as T;
      await pool.save(cid, all.map(e => e.id === updated.id ? updated : e));
      res.json(updated);
    } catch (err) {
      logError(`coGm/catalogRoutes:update ${pool.path}`, err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Normalization failed' });
    }
  });

  router.delete(`${base}/:entryId`, async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    await pool.save(cid, (await pool.read(cid)).filter(e => e.id !== req.params.entryId));
    res.json({ ok: true });
  });
}

export function registerCatalogRoutes(router: Router): void {
  register(router, POOLS[0] as Pool<PlotHook>);
  register(router, POOLS[1] as Pool<PuzzleTemplate>);
}
