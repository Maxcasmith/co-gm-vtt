// Session triage never makes a nemesis on its own say-so: one it files that isn't on record goes through the nemesis
// gate (nemesis/gate.ts). Short of 15/20 it's written up as a person; at 15 or more it's a real nemesis, on record.
// A nemesis already on record is only written up — never counted as a return.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteCampaign, readEntity, readNemeses, writeCampaignFile, writeCharacter, writeNemeses, writeWorldMeta } from '@/storage.ts';
import { character } from '@/spells/fixture.ts';

const model = vi.hoisted(() => ({ yeses: 0, gateCalls: 0 }));
const answer = (prompt: string): string => {
  // The write-up first: it names the session analyst too (why the entity was picked out).
  if (prompt.includes('campaign knowledge base')) return '---\nname: The Grey Voice\n---\nA voice in the dark.\n===CASCADE===\ncascade: []';
  if (prompt.includes('session analyst')) {
    return 'touched: []\nnew:\n  - slug: the-grey-voice\n    type: nemesis\n    reason: "The unseen voice that seized Aria."';
  }
  if (prompt.includes('recurring nemesis')) {
    model.gateCalls++;
    return JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ q: i + 1, yes: i < model.yeses })));
  }
  return '';
};
vi.mock('@/providers/index.ts', async importOriginal => {
  const real = await importOriginal<typeof import('@/providers/index.ts')>();
  const adapter = { complete: async (p: string) => answer(p), chat: async () => '', validateKey: async () => true,
    stream: async (p: string, cb?: (t: string, done: boolean) => void) => { const r = answer(p); cb?.(r, false); return r; } };
  return { ...real, hasFeatureProvider: () => true, getFeatureProvider: () => adapter, getFeatureProviderOr: () => adapter };
});

const { processSession } = await import('@/session-processor/index.ts');

const SLUG = '__test-nemesis-triage__';
beforeEach(async () => {
  model.yeses = 0;
  model.gateCalls = 0;
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' });
  await writeCharacter(SLUG, 'fixture-aria', character('Aria') as never);
  await writeCampaignFile(SLUG, 'chat.json', JSON.stringify([{ text: 'A voice in your head: I have found you.', senderName: 'Game Master', timestamp: 1 }]));
});
afterAll(async () => { await deleteCampaign(SLUG).catch(() => {}); });

describe('a nemesis session triage files', () => {
  it('is written up as a person when it falls short of the gate', async () => {
    model.yeses = 14;
    const result = await processSession(SLUG);
    expect(model.gateCalls).toBe(1);
    expect(await readNemeses(SLUG)).toEqual([]);
    expect(result.created).toContain('npc/the-grey-voice');
    expect(await readEntity(SLUG, 'npc', 'the-grey-voice', ['notes'])).toContain('A voice in the dark.');
    expect(await readEntity(SLUG, 'nemesis', 'the-grey-voice')).toBeNull();
  });

  it('is a nemesis on record when it passes', async () => {
    model.yeses = 15;
    const result = await processSession(SLUG);
    expect((await readNemeses(SLUG)).map(n => n.id)).toEqual(['the-grey-voice']);
    expect(result.created).toContain('nemesis/the-grey-voice');
  });

  it('is only written up, never counted as a return, when already on record', async () => {
    await writeNemeses(SLUG, [{ id: 'the-grey-voice', name: 'The Grey Voice', boundTo: 'party', status: 'active', deathCount: 0, cooldownUntilSession: 0, createdAtSession: 0,
      statBlock: { id: 'x', name: 'The Grey Voice', cr: 1, hp: 10, ac: 12, speed: 30, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, attacks: [], creatureType: 'Fiend', size: 'Medium' } }]);
    await processSession(SLUG);
    expect(model.gateCalls).toBe(0);
    expect((await readNemeses(SLUG))[0]?.deathCount).toBe(0);
  });
});
