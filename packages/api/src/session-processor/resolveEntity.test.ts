// An entity's session-end write-up (entitySummaries.ts resolveEntity) reads the session lines about it. Triage often
// files an entity under a name nobody said ("rotting shop" for "an old shop"): then the write-up reads the session with
// triage's reason why, instead of nothing, so it doesn't write that the entity was never seen. An entity only pulled in
// through a connected one (a cascade, no reason) still gets no lines.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatPayload } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { resolveEntity } from '@/session-processor/entitySummaries.ts';

const SLUG = '__test-resolve-entity__';
const LOG: ChatPayload[] = [
  { text: 'You walk into a dusty curio store.', senderName: 'Game Master', timestamp: 1 },
  { text: 'I search the counter.', senderName: 'Aria', timestamp: 2 },
  { text: 'A clerk in a grey coat watches you.', senderName: 'Game Master', timestamp: 3 },
];

let prompts: string[] = [];
const capturing: StoryProviderAdapter = {
  complete: async () => '', chat: async () => '', validateKey: async () => true,
  stream: async (p, cb) => { prompts.push(p); const r = '---\nname: x\n---\nNotes.\n===CASCADE===\ncascade: []'; cb?.(r, false); return r; },
};

beforeEach(async () => {
  prompts = [];
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' });
});
afterAll(async () => { await deleteCampaign(SLUG).catch(() => {}); });

describe("an entity's write-up", () => {
  it('reads the lines that name it, when the log names it', async () => {
    await resolveEntity(SLUG, 'location', 'dusty-curio-store', LOG, ['Aria'], '2026-12-14', capturing, 'Aria searched it.');
    expect(prompts[0]).toContain('You walk into a dusty curio store.');
    expect(prompts[0]).not.toContain('I search the counter.');
    expect(prompts[0]).not.toContain('never calls it');
  });

  it("reads the session with triage's reason, when the log never says its name", async () => {
    await resolveEntity(SLUG, 'location', 'shabby-antique-den', LOG, ['Aria'], '2026-12-14', capturing, 'The store Aria searched.');
    expect(prompts[0]).toContain('never calls it "shabby antique den" word for word');
    expect(prompts[0]).toContain('The store Aria searched.');
    for (const m of LOG) expect(prompts[0]).toContain(m.text);
    expect(prompts[0]).not.toContain('no direct mentions');
  });

  it('reads only the lines around its words in a long session', async () => {
    const long: ChatPayload[] = Array.from({ length: 400 }, (_, i) => ({ text: i === 200 ? 'The clerk polishes a lantern.' : `filler ${i}`, senderName: 'Game Master', timestamp: i }));
    await resolveEntity(SLUG, 'npc', 'grey-coated-shopkeep', long, ['Aria'], '2026-12-14', capturing, 'The clerk who watched Aria.');
    expect(prompts[0]).toContain('The clerk polishes a lantern.');
    expect(prompts[0]).toContain('filler 196');
    expect(prompts[0]).not.toContain('filler 100');
  });

  it('gets no lines when only a connected entity pulled it in', async () => {
    await resolveEntity(SLUG, 'faction', 'merchant-league', LOG, ['Aria'], '2026-12-14', capturing);
    expect(prompts[0]).toContain('no direct mentions');
  });
});
