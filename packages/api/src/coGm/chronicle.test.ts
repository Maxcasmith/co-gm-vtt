// The Chronicle (docs/CO-GM.md "Chronicle"): the GM reads the campaign's records as linked pages — people, factions,
// places, nemeses, heroes, quests and sessions — with the links worked out from what's on file, and what links back.
// Only the GM. Nothing is written.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, chronicleKey, type ChroniclePage, type ChronicleText, type GmNpcForm } from 'shared';
import { deleteCampaign, newQuest, upsertQuests, writeCampaignFile, writeCharacter, writeEntityPart, writeNemeses, writeWorldMeta } from '@/storage.ts';
import { renderFactionProfile, renderNpcProfile } from '@/worldProfiles.ts';
import { character } from '@/spells/fixture.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

const SLUG = '__test-chronicle__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const gm = () => request(appFrom('127.0.0.1'));
const away = () => request(appFrom('192.168.1.40'));
const url = (rest = '') => `/api/campaigns/${SLUG}/gm/chronicle${rest}`;
const page = async (rest: string) => (await gm().get(url(rest))).body as ChroniclePage;
const words = (t: ChronicleText) => t.map(p => (typeof p === 'string' ? p : p.name)).join('');
const linksOf = (p: ChroniclePage) => p.links.map(l => `${chronicleKey(l.ref)}:${l.why}`);
const backOf = (p: ChroniclePage) => p.backlinks.map(l => `${chronicleKey(l.ref)}:${l.why}`);

const npc: GmNpcForm = {
  name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: 'Ferrywoman', foundAt: 'reed-landing',
  personality: 'Careful.', motivation: 'Keep the ferry.', secret: 'Smuggles letters.', faction: 'The Lantern Guild', crossFactionTie: '', extra: '',
};

beforeAll(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: 'The Fens', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await writeCharacter(SLUG, 'fixture-aria', character('Aria') as never);
  await writeEntityPart(SLUG, 'npc', 'odile-varn', 'profile', renderNpcProfile(npc));
  await writeEntityPart(SLUG, 'npc', 'odile-varn', 'current-state', '## Current State\nPoling the ferry across at dusk.\n');
  await writeEntityPart(SLUG, 'npc', 'odile-varn', 'relationships', '## Relationships\n- Aria: 60 — paid the toll fairly\n');
  await writeEntityPart(SLUG, 'npc', 'odile-varn', 'notes', [
    '---', 'type: npc', 'name: Odile Varn', 'beliefs:', '  - The river keeps its own accounts', 'connections:',
    '  - entity: the-grey-warden', '    type: nemesis', '    nature: fears him', 'last_updated: 2026-12-14', '---',
    'Keeps a ledger of every crossing.', '', '## DM Notes', '- Owes [[the-lantern-guild]] a favour.', '',
  ].join('\n'));
  await writeEntityPart(SLUG, 'faction', 'the-lantern-guild', 'profile', renderFactionProfile({ name: 'The Lantern Guild', description: 'Lamp-lighters.', region: '', seat: 'reed-landing', goals: '', methods: '', extra: '' }));
  await writeEntityPart(SLUG, 'location', 'reed-landing', 'profile', '# Reed Landing\nA jetty in the reeds.\n');
  await writeEntityPart(SLUG, 'location', 'old-chapel', 'profile', '# Old Chapel\nNobody links here.\n');
  await writeNemeses(SLUG, [{ id: 'the-grey-warden', name: 'The Grey Warden', boundTo: 'Aria', status: 'active', deathCount: 1, cooldownUntilSession: 0, createdAtSession: 0,
    statBlock: { id: 'w', name: 'The Grey Warden', cr: 3, hp: 40, ac: 15, speed: 30, stats: { str: 14, dex: 12, con: 14, int: 12, wis: 12, cha: 10 }, attacks: [], creatureType: 'Undead', size: 'Medium' } }]);
  await writeCampaignFile(SLUG, 'nemesis-gate.json', JSON.stringify([{ name: 'The Grey Warden', boundTo: 'Aria', source: 'combat', score: 16, passed: true, at: '2026-12-14',
    answers: Array.from({ length: 20 }, (_, i) => ({ q: i + 1, yes: i < 16, ...(i === 0 ? { why: 'fled into the fog' } : {}) })) }]));
  await upsertQuests(SLUG, [newQuest({ id: 'q-ledger', name: 'The Missing Ledger', description: 'Find the ferry ledger.', status: 'open', log: [{ date: '2026-12-14', text: 'Aria asked at the jetty.' }], addedAt: '2026-12-14', relatedNpc: 'odile-varn', relatedLocation: 'reed-landing' })]);
  await writeCampaignFile(SLUG, 'sessions/2026-12-14-001.json', JSON.stringify([
    { text: 'Odile Varn waves you aboard.', senderName: 'Game Master', timestamp: 1000 },
    { text: 'I pay the toll.', senderName: 'Aria', timestamp: 2000 },
  ]));
  await writeCampaignFile(SLUG, 'notes.json', JSON.stringify([
    { text: 'Aria crossed with Odile.', authorName: 'Virtual DM', timestamp: 3000 },
    { text: 'A player jotted this.', authorName: 'Aria', timestamp: 3000 },
  ]));
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('the chronicle', () => {
  it('is the GM\'s only', async () => {
    expect((await away().get(url())).status).toBe(403);
    expect((await away().get(url('/npc/odile-varn'))).status).toBe(403);
  });

  it('lists every page by kind, and the links between them', async () => {
    const index = (await gm().get(url())).body as { pages: { kind: string; id: string; name: string }[]; edges: { from: string; to: string; why: string }[] };
    expect(index.pages.map(chronicleKey)).toEqual([
      'npc/odile-varn', 'faction/the-lantern-guild', 'location/old-chapel', 'location/reed-landing', 'nemesis/the-grey-warden',
      'hero/fixture-aria', 'quest/q-ledger', 'session/2026-12-14-001',
    ]);
    expect(index.edges).toContainEqual({ from: 'npc/odile-varn', to: 'faction/the-lantern-guild', why: 'faction' });
    expect(index.edges.some(e => e.from === 'location/old-chapel' || e.to === 'location/old-chapel')).toBe(false);
  });

  it('shows a person\'s profile, state, feelings and notes, with her links and who links to her', async () => {
    const p = await page('/npc/odile-varn');
    // The profile's labelled lines are its facts, several to a line split apart, a place link read as its name.
    expect(p.facts).toEqual(expect.arrayContaining([['Role', 'Ferry keeper'], ['Race', 'Human'], ['Found at', 'Reed Landing'],
      ['Secret', 'Smuggles letters.'], ['Last updated', '2026-12-14']]));
    expect(p.sections.map(s => s.title)).toEqual(expect.arrayContaining(['Current State', 'Relationships', 'Beliefs', 'Notes', 'DM Notes']));
    const dm = p.sections.find(s => s.title === 'DM Notes')!.blocks[0]!;
    expect(dm.type === 'list' && dm.items[0]!.some(x => typeof x !== 'string' && x.id === 'the-lantern-guild')).toBe(true);
    expect(linksOf(p)).toEqual(expect.arrayContaining([
      'faction/the-lantern-guild:faction', 'location/reed-landing:found at', 'nemesis/the-grey-warden:connection', 'hero/fixture-aria:feelings',
    ]));
    expect(backOf(p)).toEqual(expect.arrayContaining(['quest/q-ledger:giver', 'session/2026-12-14-001:in this session']));
    expect(p.edit).toMatchObject({ kind: 'npc', id: 'odile-varn' });
  });

  it('shows a nemesis on record and why it passed the gate', async () => {
    const p = await page('/nemesis/the-grey-warden');
    expect(p.facts).toEqual(expect.arrayContaining([['Status', 'active'], ['Bound to', 'Aria'], ['Deaths', '1/3'], ['Gate', '16/20']]));
    expect(words(p.sections.find(s => s.title === 'Why it became a nemesis')!.blocks.flatMap(b => (b.type === 'list' ? b.items : [b.text]))[0]!)).toBe('Q1: fled into the fog');
    expect(linksOf(p)).toContain('hero/fixture-aria:bound to');
    expect(p.edit).toBeUndefined();
  });

  it('shows a quest, editable in the quest editor', async () => {
    const p = await page('/quest/q-ledger');
    expect(p.facts).toContainEqual(['Status', 'open']);
    expect(p.sections.map(s => s.title)).toEqual(['The job', 'Log']);
    expect(linksOf(p)).toEqual(expect.arrayContaining(['npc/odile-varn:giver', 'location/reed-landing:place']));
    expect(p.edit).toEqual({ kind: 'quest', id: 'q-ledger' });
  });

  it("shows a session's log and the Virtual DM's notes written when it ended", async () => {
    const p = await page('/session/2026-12-14-001');
    expect(p.ref.name).toBe('Session 2026-12-14 #1');
    expect(p.facts).toContainEqual(['Who spoke', 'Game Master, Aria']);
    const notes = p.sections.find(s => s.title === "The Virtual DM's notes")!.blocks[0]!;
    expect(notes.type === 'list' && notes.items.map(words)).toEqual(['Aria crossed with Odile.']);
    expect(linksOf(p)).toEqual(expect.arrayContaining(['npc/odile-varn:in this session', 'hero/fixture-aria:in this session']));
  });

  it('shows a hero, and who has feelings about them', async () => {
    const p = await page('/hero/fixture-aria');
    expect(p.ref.name).toBe('Aria');
    expect(backOf(p)).toEqual(expect.arrayContaining(['npc/odile-varn:feelings', 'nemesis/the-grey-warden:bound to']));
  });

  it('keeps a long marked-up line as prose, not a section title', async () => {
    const long = `### ${'The keeper moved the remains under the old steps and told nobody, not even the driver. '.repeat(2)}`;
    await writeEntityPart(SLUG, 'location', 'old-chapel', 'notes', `## DM Notes\n${long}\n`);
    const p = await page('/location/old-chapel');
    expect(p.sections.map(s => s.title)).toContain('DM Notes');
    expect(p.sections.every(s => s.title.length <= 60)).toBe(true);
  });

  it('has no page for something not on file', async () => {
    expect((await gm().get(url('/npc/nobody'))).status).toBe(404);
    expect((await gm().get(url('/spell/fireball'))).status).toBe(404);
  });
});
