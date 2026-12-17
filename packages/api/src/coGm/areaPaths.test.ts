// One area of AI switched off inside a section that's on (docs/CO-GM.md, AI sections and areas): its own calls stop, with
// no fallback to another model, and its neighbours' still run.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_GROUPS, type AiArea, type AiGroup, type Dungeon, type WorldMeta } from 'shared';
import { appendChatLog, deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { withUsageTags } from '@/usage.ts';
import { writeWorldPart } from '@/coGm/worldAi.ts';
import { writeGmQuest } from '@/coGm/questAi.ts';
import { buildArena } from '@/coGm/arenaAi.ts';
import { writeEncounter } from '@/coGm/encounterAi.ts';
import { compileClimax } from '@/dungeon/climax.ts';
import { writePuzzle } from '@/dungeon/puzzleStage.ts';
import { directDungeon } from '@/session-processor/director.ts';
import { adaptDungeon } from '@/session-processor/adaptation.ts';
import { digestNpc } from '@/session-processor/npcMemory.ts';

const SLUG = '__test-ai-areas__';
const ALL_ON = Object.fromEntries(AI_GROUPS.map(g => [g, true])) as Record<AiGroup, boolean>;
const off = (...aiOff: AiArea[]) => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: ALL_ON, aiOff, vdmTagged: false } } as WorldMeta);
let calls: () => number;

beforeEach(() => {
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete').mockResolvedValue('{}'), vi.spyOn(stubAdapter, 'stream').mockResolvedValue('{}')];
  calls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('the editors\' helpers', () => {
  const write = (kind: string) => writeWorldPart(SLUG, { kind, part: 'whole', idea: 'someone or somewhere new' });
  it.each([['npc', 'npcs', 'NPCs'], ['faction', 'factions', 'Factions'], ['location', 'places', 'Places']] as const)('%s is behind its own area alone', async (kind, area, name) => {
    await off(area);
    await expect(write(kind)).rejects.toThrow(`AI is off for ${name} in this game`);
    expect(calls()).toBe(0);
    for (const other of ['npc', 'faction', 'location'].filter(k => k !== kind)) await expect(write(other)).rejects.toThrow('nothing usable');
    expect(calls()).toBeGreaterThan(0);
  });
  it('quests, scenes and encounters each refuse by name', async () => {
    await off('quests', 'scenes', 'encounters');
    await expect(writeGmQuest(SLUG, { idea: 'a missing ferry' })).rejects.toThrow('AI is off for Quests and Plot Hooks in this game');
    await expect(buildArena(SLUG, 'a mill by a river', 12, 10)).rejects.toThrow('AI is off for Scenes in this game');
    await expect(writeEncounter(SLUG, {} as never)).rejects.toThrow('AI is off for Encounters and Bosses in this game');
    expect(calls()).toBe(0);
  });
  it('a scene still builds with Dungeon Building off', async () => {
    await off('dungeonBuilding');
    await expect(buildArena(SLUG, 'a mill by a river', 12, 10)).rejects.toThrow('no ground to build on'); // asked, and the stub gave none
    expect(calls()).toBeGreaterThan(0);
  });
});

describe('the dungeon at play', () => {
  const dungeon = () => ({ id: 'd1', name: 'The Weir', rooms: [], entities: [], questlines: [{ id: 'q', name: 'q', status: 'open' }], story: { truths: [], forces: [], assets: [], changes: [] } }) as unknown as Dungeon;
  it('Running the Dungeon off: no Director and no adaptation', async () => {
    await off('dungeonRunning');
    expect(await directDungeon(SLUG, dungeon(), ['Aria'], [], stubAdapter, true)).toEqual([]);
    expect((await adaptDungeon(SLUG, dungeon(), 'a goal', [], stubAdapter)).lines).toEqual([]);
    expect(calls()).toBe(0);
  });
  it('Running the Dungeon off: the climax settles without a model, so nobody waits on it', async () => {
    await off('dungeonRunning');
    const d = dungeon();
    await withUsageTags({ campaign: SLUG }, () => compileClimax(SLUG, d));
    expect(d.climax?.failed).toBe(true);
    expect(calls()).toBe(0);
  });
  it('Puzzles off: the place is built without one', async () => {
    await off('puzzles');
    const none = {} as never;
    expect(await writePuzzle(none, none, [], [], [], none, stubAdapter, () => {}, () => {}, SLUG)).toBeNull();
    expect(calls()).toBe(0);
  });
});

describe('session notes', () => {
  it('NPC Memories off: nobody is remembered, with Filing the Session still on', async () => {
    await appendChatLog(SLUG, { text: 'Two silver, final offer.', senderName: 'Aria', timestamp: 5 });
    const digest = () => withUsageTags({ campaign: SLUG }, () => digestNpc(SLUG, 'hesk', 'Hesk', ['Aria'], 'all').catch(() => {}));
    await off('npcMemories');
    await digest();
    expect(calls()).toBe(0);
    await off('sessionFiling');
    await digest();
    expect(calls()).toBeGreaterThan(0);
  });
});
