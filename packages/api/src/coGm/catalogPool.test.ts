// A co-GM game's own copy of the plot hook and puzzle pools (docs/CO-GM.md, chunk 5a): same files, same shape, kept in
// the game's folder once its GM changes anything, so a GM never edits the pool every other game shares. The VDM reads
// the game's copy when tagged in; a game with no copy (every full-AI game) reads the shared pool as before.
import { afterAll, describe, expect, it } from 'vitest';
import type { PlotHook, PuzzleTemplate } from 'shared';
import { deleteCampaign, readCampaignFile, readPlotHooks, readPuzzleTemplates } from '@/storage.ts';
import { gamePlotHooks, markPlotHookUsed, saveGamePlotHooks } from '@/plotHookPool.ts';
import { gamePuzzles, markPuzzleUsed, saveGamePuzzles } from '@/dungeon/puzzlePool.ts';

const SLUG = '__selfcheck-catalog-pool__';
afterAll(() => deleteCampaign(SLUG));

const hook = (id: string): PlotHook => ({ id, title: id, rawText: id, tags: [], structuralRequirements: [], beats: [], createdAt: '2026-12-04', usedIn: [] });
const puzzle = (id: string): PuzzleTemplate => ({ id, title: id, rawText: id, builderRole: '', difficulty: 'medium', layers: [], createdAt: '2026-12-04', usedIn: [] });

describe("a game's plot hooks", () => {
  it('are the shared pool until the GM saves', async () => {
    expect(await gamePlotHooks(SLUG)).toEqual(await readPlotHooks());
  });

  it("are the game's own once saved, and the shared pool is left alone", async () => {
    const shared = await readPlotHooks();
    await saveGamePlotHooks(SLUG, [hook('mine')]);
    expect((await gamePlotHooks(SLUG)).map(h => h.id)).toEqual(['mine']);
    expect(await readPlotHooks()).toEqual(shared);
    expect(JSON.parse((await readCampaignFile(SLUG, 'plot-hooks.json'))!)).toHaveLength(1);
  });

  it("are marked used in the game's copy when it has one", async () => {
    const shared = await readPlotHooks();
    await markPlotHookUsed('mine', SLUG);
    expect((await gamePlotHooks(SLUG))[0]!.usedIn.map(u => u.campaignId)).toEqual([SLUG]);
    expect(await readPlotHooks()).toEqual(shared);
  });
});

describe("a game's puzzles", () => {
  it('are the shared pool until saved, then its own, marked used there', async () => {
    expect(await gamePuzzles(SLUG)).toEqual(await readPuzzleTemplates());
    const shared = await readPuzzleTemplates();
    await saveGamePuzzles(SLUG, [puzzle('lock')]);
    await markPuzzleUsed('lock', SLUG);
    expect((await gamePuzzles(SLUG)).map(p => [p.id, p.usedIn.length])).toEqual([['lock', 1]]);
    expect(await readPuzzleTemplates()).toEqual(shared);
  });
});
