// The nemesis gate: an enemy an AI pass wants to make a nemesis answers 20 yes/no questions; the engine counts the
// yeses and makes it at 15 or more. A nemesis already on record coming back isn't asked. An unreadable reply makes none.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteCampaign, readCampaignFile, readNemeses, writeWorldMeta } from '@/storage.ts';

const model = vi.hoisted(() => ({ reply: '', calls: 0 }));
vi.mock('@/providers/index.ts', async importOriginal => {
  const real = await importOriginal<typeof import('@/providers/index.ts')>();
  const adapter = { complete: async () => model.reply, chat: async () => model.reply, validateKey: async () => true,
    stream: async (_p: string, cb?: (t: string, done: boolean) => void) => { model.calls++; cb?.(model.reply, false); return model.reply; } };
  return { ...real, hasFeatureProvider: () => true, getFeatureProvider: () => adapter };
});

const { NEMESIS_PASS, NEMESIS_QUESTIONS, buildGatePrompt, earnNemesis, parseGate } = await import('@/nemesis/gate.ts');

const SLUG = '__test-nemesis-gate__';
const answersWith = (yeses: number) => JSON.stringify(NEMESIS_QUESTIONS.map((_, i) => ({ q: i + 1, yes: i < yeses, ...(i < yeses ? { why: 'shown' } : {}) })));
const CANDIDATE = { name: 'Vask the Hollow', boundTo: 'Aria', detail: 'Escaped through the floor grate, swearing to return.' };
const EVIDENCE = [{ text: 'Vask snarls at Aria and drops through the grate.', senderName: 'Game Master', timestamp: 1 }];

beforeEach(async () => {
  model.reply = '';
  model.calls = 0;
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' });
});
afterAll(async () => { await deleteCampaign(SLUG).catch(() => {}); });

describe('the gate prompt and its answers', () => {
  it('asks all 20 questions about the one enemy, with the evidence', () => {
    const prompt = buildGatePrompt(CANDIDATE, EVIDENCE);
    expect(NEMESIS_QUESTIONS).toHaveLength(20);
    for (const q of NEMESIS_QUESTIONS) expect(prompt).toContain(q);
    expect(prompt).toContain('Vask the Hollow');
    expect(prompt).toContain('drops through the grate');
  });

  it('reads exactly one answer per question, and nothing less', () => {
    expect(parseGate(answersWith(16))?.filter(a => a.yes)).toHaveLength(16);
    expect(parseGate('```json\n' + answersWith(3) + '\n```')).toHaveLength(20);
    expect(parseGate(JSON.stringify([{ q: 1, yes: true }]))).toBeNull();
    expect(parseGate('not json')).toBeNull();
  });
});

describe('making a nemesis', () => {
  it(`makes one at ${NEMESIS_PASS} yeses, and keeps the decision`, async () => {
    model.reply = answersWith(NEMESIS_PASS);
    expect(await earnNemesis(SLUG, CANDIDATE, EVIDENCE, 'combat')).toBe(true);
    expect((await readNemeses(SLUG)).map(n => n.name)).toEqual(['Vask the Hollow']);
    const kept = JSON.parse((await readCampaignFile(SLUG, 'nemesis-gate.json'))!);
    expect(kept[0]).toMatchObject({ name: 'Vask the Hollow', source: 'combat', score: NEMESIS_PASS, passed: true });
    expect(kept[0].answers).toHaveLength(20);
  });

  it(`makes none at ${NEMESIS_PASS - 1}`, async () => {
    model.reply = answersWith(NEMESIS_PASS - 1);
    expect(await earnNemesis(SLUG, CANDIDATE, EVIDENCE, 'fled')).toBe(false);
    expect(await readNemeses(SLUG)).toEqual([]);
    expect(JSON.parse((await readCampaignFile(SLUG, 'nemesis-gate.json'))!)[0]).toMatchObject({ score: NEMESIS_PASS - 1, passed: false });
  });

  it('makes none from an unreadable reply', async () => {
    model.reply = 'He seems memorable, yes.';
    expect(await earnNemesis(SLUG, CANDIDATE, EVIDENCE, 'triage')).toBe(false);
    expect(await readNemeses(SLUG)).toEqual([]);
  });

  it('lets a nemesis already on record come back without asking again', async () => {
    model.reply = answersWith(20);
    await earnNemesis(SLUG, CANDIDATE, EVIDENCE, 'combat');
    model.reply = answersWith(0);
    model.calls = 0;
    expect(await earnNemesis(SLUG, CANDIDATE, EVIDENCE, 'fled')).toBe(true);
    expect(model.calls).toBe(0);
    expect((await readNemeses(SLUG))[0]?.deathCount).toBe(1);
  });
});
