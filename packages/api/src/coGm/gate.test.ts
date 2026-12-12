import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_GROUPS_OFF, type AiGroup, type AppConfig, type WorldMeta } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { withUsageTags } from '@/usage.ts';
import { getFeatureProvider, hasFeatureProvider, imageFeatureOn } from '@/providers/index.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { AiOffError, clearGate, primeGate } from '@/coGm/gate.ts';

const FULL = '__test-cogm-gate-full__';
const COGM = '__test-cogm-gate-cogm__';

const config = {
  devSkipArt: false,
  workflows: [{ id: 'img', name: 'img', type: 'image', enabled: true, features: ['coverArt', 'npcFaces'] }],
} as unknown as AppConfig;

const base = (id: string): WorldMeta => ({ id, name: id, campaignDir: id, type: 'campaign' });
const coGmMeta = (ai: Partial<Record<AiGroup, boolean>> = {}, vdmTagged = false): WorldMeta =>
  ({ ...base(COGM), mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...ai }, vdmTagged } });
const inGame = <T>(cid: string, fn: () => T) => withUsageTags({ campaign: cid }, fn);

beforeEach(async () => {
  clearGate();
  await writeWorldMeta(FULL, base(FULL));
  await writeWorldMeta(COGM, coGmMeta());
});
afterAll(async () => {
  await deleteCampaign(FULL).catch(() => {});
  await deleteCampaign(COGM).catch(() => {});
});

describe('gate: full-AI games are untouched', () => {
  it('runs every text feature', async () => {
    expect(inGame(FULL, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(true);
    await expect(inGame(FULL, () => getFeatureProvider(config, 'dmChatResponse').complete('x'))).resolves.toBeTypeOf('string');
  });
  it('runs image features the config ticks', () => {
    expect(inGame(FULL, () => imageFeatureOn(config, 'coverArt'))).toBe(true);
    expect(inGame(FULL, () => imageFeatureOn(config, 'tilesets'))).toBe(false);
  });
  it('runs calls made outside any game (admin tools, compendium)', async () => {
    expect(hasFeatureProvider(config, 'compendium')).toBe(true);
    await expect(getFeatureProvider(config, 'compendium').complete('x')).resolves.toBeTypeOf('string');
  });
});

describe('gate: co-GM games', () => {
  it('blocks every feature with every switch off', async () => {
    await primeGate();
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(false);
    expect(inGame(COGM, () => imageFeatureOn(config, 'coverArt'))).toBe(false);
  });
  it('hands out a provider that refuses, so an eager fallback argument never throws', async () => {
    await primeGate();
    const dm = inGame(COGM, () => getFeatureProvider(config, 'dmChatResponse'));
    await expect(inGame(COGM, () => dm.complete('x'))).rejects.toBeInstanceOf(AiOffError);
    await expect(inGame(COGM, () => dm.chat('sys', []))).rejects.toBeInstanceOf(AiOffError);
    await expect(inGame(COGM, () => dm.stream('x', () => {}))).rejects.toBeInstanceOf(AiOffError);
  });
  it('never reaches the model when blocked', async () => {
    await primeGate();
    const spy = vi.spyOn(stubAdapter, 'complete');
    await inGame(COGM, () => getFeatureProvider(config, 'sessionTriage').complete('x')).catch(() => {});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('runs only the groups switched on', async () => {
    await writeWorldMeta(COGM, coGmMeta({ narration: true, images: true }));
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(true);
    expect(inGame(COGM, () => hasFeatureProvider(config, 'sessionTriage'))).toBe(false);
    expect(inGame(COGM, () => imageFeatureOn(config, 'npcFaces'))).toBe(true);
    await expect(inGame(COGM, () => getFeatureProvider(config, 'dmChatResponse').complete('x'))).resolves.toBeTypeOf('string');
  });
  it('runs the Discord transcript strip with Session Notes (triage) only', async () => {
    await writeWorldMeta(COGM, coGmMeta({ narration: true }));
    expect(inGame(COGM, () => hasFeatureProvider(config, 'transcriptStrip'))).toBe(false);
    await writeWorldMeta(COGM, coGmMeta({ triage: true }));
    expect(inGame(COGM, () => hasFeatureProvider(config, 'transcriptStrip'))).toBe(true);
  });
  it('runs everything while the VDM is tagged in', async () => {
    await writeWorldMeta(COGM, coGmMeta({}, true));
    expect(inGame(COGM, () => hasFeatureProvider(config, 'sessionTriage'))).toBe(true);
    expect(inGame(COGM, () => imageFeatureOn(config, 'coverArt'))).toBe(true);
  });
  it('goes back to the switches when the VDM tags out', async () => {
    await writeWorldMeta(COGM, coGmMeta({ recaps: true }, true));
    await writeWorldMeta(COGM, coGmMeta({ recaps: true }, false));
    expect(inGame(COGM, () => hasFeatureProvider(config, 'sessionRecap'))).toBe(true);
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(false);
  });
  it('does not leak one game\'s switches into another', async () => {
    await primeGate();
    expect(inGame(FULL, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(true);
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(false);
  });
});

describe('gate: cache', () => {
  it('learns a co-GM game from disk at boot (primeGate)', async () => {
    clearGate(); // as after a restart: on disk, not yet in memory
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(true); // nothing known yet: treated as full AI
    await primeGate();
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(false);
  });
  it('follows writeWorldMeta without a re-prime', async () => {
    await primeGate();
    await writeWorldMeta(COGM, coGmMeta({ narration: true }));
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(true);
    await writeWorldMeta(COGM, coGmMeta());
    expect(inGame(COGM, () => hasFeatureProvider(config, 'dmChatResponse'))).toBe(false);
  });
});

describe('gate: refusals are not errors', () => {
  it('logError skips an AiOffError and still logs everything else', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const { logError } = await import('@/logger.ts');
    const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/logs', `${new Date().toISOString().slice(0, 10)}.log`);
    const read = () => { try { return readFileSync(file, 'utf-8'); } catch { return ''; } };
    const before = read();
    logError('gate.test', new AiOffError('dmChatResponse'));
    expect(read()).toBe(before);
    logError('gate.test', new Error('a real failure'));
    expect(read().slice(before.length)).toContain('a real failure');
  });
});

describe('gate: backstop at call time', () => {
  it('refuses a call when the cache is stale (game switched off after the provider was taken)', async () => {
    await writeWorldMeta(COGM, coGmMeta({ narration: true }));
    const dm = inGame(COGM, () => getFeatureProvider(config, 'dmChatResponse'));
    await writeWorldMeta(COGM, coGmMeta());
    clearGate(); // even with nothing cached, the call reads the game's own settings
    const spy = vi.spyOn(stubAdapter, 'complete');
    await expect(inGame(COGM, () => dm.complete('x'))).rejects.toBeInstanceOf(AiOffError);
    await expect(inGame(COGM, () => dm.chat('sys', []))).rejects.toBeInstanceOf(AiOffError);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('lets a full-AI game\'s call through', async () => {
    const dm = inGame(FULL, () => getFeatureProvider(config, 'dmChatResponse'));
    await expect(inGame(FULL, () => dm.complete('x'))).resolves.toBeTypeOf('string');
  });
});
