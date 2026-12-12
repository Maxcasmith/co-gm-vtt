// Voice triage (docs/CO-GM.md "Discord bot"): the call's lines go into the session's chat log by time before triage
// reads it, and a record pass writes what live DM tags would have during a text session — NPC memory, feelings,
// quest progress, places, rumours, events — never rewards: no item, coin or XP, and no quest closed.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, purseCp, type ChatPayload, type WorldMeta } from 'shared';
import { deleteCampaign, getCharacter, newQuest, readChatLog, readEntity, readQuest, upsertQuests, writeCampaignFile, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { character } from '@/spells/fixture.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { aroundMentions, buildRecordPrompt, mergeVoice, recordVoice, recordsOnly } from '@/discord/voiceTriage.ts';

const SLUG = '__test-voice-triage__';
const base: WorldMeta = { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' };
const saying = (reply: string): StoryProviderAdapter => ({
  complete: async () => reply, stream: async (_p, cb) => { cb?.(reply, false); return reply; }, chat: async () => reply, validateKey: async () => true,
});

beforeEach(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, base);
  await writeCharacter(SLUG, 'fixture-aria', character('Aria') as never);
});
afterAll(async () => { await deleteCampaign(SLUG).catch(() => {}); });

describe('merging the call into the chat log', () => {
  it('puts each spoken line in by when it was said, under who said it', async () => {
    const typed: ChatPayload = { text: 'Aria rolls a 14 on Persuasion', senderName: 'System', timestamp: 5 };
    await writeCampaignFile(SLUG, 'chat.json', JSON.stringify([typed]));
    await mergeVoice(SLUG, [{ who: 'Aria', text: 'Two silver, final offer.', at: 3 }, { who: 'Game Master', text: 'She takes it.', at: 8 }]);
    expect((await readChatLog(SLUG)).map(m => [m.timestamp, m.senderName, m.text])).toEqual([
      [3, 'Aria', 'Two silver, final offer.'],
      [5, 'System', 'Aria rolls a 14 on Persuasion'],
      [8, 'Game Master', 'She takes it.'],
    ]);
  });

  it('keeps every line as said when Session Notes is off in a co-GM game', async () => {
    await writeWorldMeta(SLUG, { ...base, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
    await mergeVoice(SLUG, [{ who: 'Aria', text: 'anyone want tea', at: 1 }]);
    expect((await readChatLog(SLUG)).map(m => m.text)).toEqual(['anyone want tea']);
  });
});

describe('the record pass', () => {
  it('keeps record tags only: no rewards, no closing a quest, no moving the clock', () => {
    const effects: TagEffect[] = [
      { type: 'npc_rel', npcName: 'Hesk', character: 'Aria', delta: 10, note: 'fair' },
      { type: 'quest_update', id: 'q', entry: 'Agreed to look.' },
      { type: 'rumor', locationName: 'The Toll-House' },
      { type: 'currency_add', player: 'Aria', denom: 'gold', amount: 50 },
      { type: 'inventory_add', player: 'Aria', items: [] },
      { type: 'quest_resolve', id: 'q' },
      { type: 'quest_handin', id: 'q' },
      { type: 'clock', secs: 3600 },
      { type: 'combat_init', combatants: ['Wolf'] },
    ];
    expect(recordsOnly(effects).map(e => e.type)).toEqual(['npc_rel', 'quest_update', 'rumor']);
  });

  it('tells the model who the heroes are and which quests and events are open', () => {
    const prompt = buildRecordPrompt({ transcript: '[Aria]: hi', heroes: ['Aria'], quests: ['q-ferry: The Ferry Toll'], hooks: ['q-mill: The Mill'], events: ['ev-1: A buyer comes'] });
    for (const bit of ['Aria', 'q-ferry: The Ferry Toll', 'q-mill: The Mill', 'ev-1: A buyer comes', '[[NPC_REL:', '[[QUEST_UPDATE:']) expect(prompt).toContain(bit);
    expect(prompt).not.toContain('CURRENCY_ADD');
  });

  it('writes feelings and quest progress, and pays nothing', async () => {
    await upsertQuests(SLUG, [newQuest({ id: 'q-ferry', name: 'The Ferry Toll', description: '- Pay the toll.', status: 'open', log: [], addedAt: '2026-12-12' })]);
    const before = purseCp((await getCharacter(SLUG, 'fixture-aria'))!);
    await recordVoice(SLUG, '[Aria]: We will look at the toll-house.', saying(
      '[[NPC_REL:Hesk Duul|Aria|+10|haggled fairly]] [[QUEST_UPDATE:q-ferry|Promised to look in on the toll-house.]] [[CURRENCY_ADD:Aria:50:gold]] [[QUEST_RESOLVE:q-ferry]]'));
    expect(await readEntity(SLUG, 'npc', 'hesk-duul', ['relationships'])).toContain('Aria: 60');
    const quest = await readQuest(SLUG, 'q-ferry');
    expect(quest?.status).toBe('open');
    expect(quest?.log.map(l => l.text)).toContain('Promised to look in on the toll-house.');
    expect(purseCp((await getCharacter(SLUG, 'fixture-aria'))!)).toEqual(before);
  });
});

describe('what an NPC remembers from the call', () => {
  it('reads the lines around where they come up, not the last minutes of the session', () => {
    const log = Array.from({ length: 40 }, (_, i) => ({ text: i === 10 ? 'Hesk shrugs.' : `line ${i}`, senderName: 'Aria', timestamp: i }));
    const near = aroundMentions(log, 'Hesk Duul');
    expect(near.map(m => m.timestamp)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  });
});

describe('session-end triage with a call', () => {
  it('reads the call with the chat, and the archived session keeps it for the next recap', async () => {
    const { processSession } = await import('@/session-processor/index.ts');
    const { getTextStore } = await import('@/storage/index.ts');
    const { campaignDir } = await import('@/storage.ts');
    await writeCampaignFile(SLUG, 'chat.json', JSON.stringify([{ text: 'Welcome back.', senderName: 'System', timestamp: 1 }]));
    await processSession(SLUG, [{ who: 'Aria', text: 'I knock on the toll-house door.', at: 2 }]);
    expect(await readChatLog(SLUG)).toEqual([]);
    const dir = `${campaignDir(SLUG)}/sessions`;
    const [file] = await getTextStore().list(dir);
    expect(await getTextStore().get(`${dir}/${file}`)).toContain('I knock on the toll-house door.');
  });
});
