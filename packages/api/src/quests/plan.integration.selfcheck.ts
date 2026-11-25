// A planned quest end to end on real storage, the model scripted (no LLM):
//   LLM_STUB=1 npx tsx src/quests/plan.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
//
// Large: taken → its goals and its questline's written first, then planned (a bad answer retried, leads and site
// placed hidden, a new witness who knows their piece, the offer as the questline's reward) → the narrator sees only
// investigation, with the goals → a 1000 gp haggle is capped → RUMOR lights the site (climax) → the dungeon there is
// linked to the quest and told its truth → the dungeon ends: the quest is done, XP paid, and the checker reads play —
// the choice and the villain's fate — and finds every goal met → the hand-in pays once, the giver and the town
// remember, the loose end becomes a hook. Also: walking out (failed, replaced), carrying on to a new site, a small
// quest, a quest with no plan (stub mode: nothing breaks, small XP), and no link when nothing fits.
import assert from 'node:assert';
import type { Character, Dungeon, Quest } from 'shared';
import { LLM_STUB, stubAdapter } from '@/providers/stub.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { deleteCampaign, emptyManifest, getCharacter, readEntity, readQuest, readQuestline, readQuestsById, readWorldMap, upsertQuestlines, upsertQuests, writeCharacter, writeEntityPart, writeManifest, writeWorldMap } from '@/storage.ts';
import { applyEffects } from '@/effects.ts';
import { processVdmResponse } from '@/tag-processor.ts';
import { addPlacesInside, buildWorldMap } from '@/worldMap.ts';
import { buildEntitySummaries } from '@/session-processor/index.ts';
import { registerDungeon, unregisterDungeon } from '@/state.ts';
import { planQuest, readPlan } from './plan.ts';
import { linkedQuestFor, onDungeonEnded, questContextFor, questXp } from './progress.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-quest-plan__';
const character = (name: string) => ({
  id: `fixture-${name.toLowerCase()}`, campaignId: SLUG, name, species: 'Human', background: 'Soldier', class: 'Fighter', level: 3,
  stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '',
  createdAt: new Date().toISOString(), currentHp: 30, maxHp: 30, xp: 0, inventory: [],
}) as unknown as Character;
const turn = async (text: string) => applyEffects(SLUG, (await processVdmResponse(text, stubAdapter)).effects, 'all');
async function waitFor(what: string, pred: () => Promise<boolean>): Promise<void> {
  for (const until = Date.now() + 5000; !(await pred());) {
    if (Date.now() > until) throw new Error(`timed out waiting for: ${what}`);
    await new Promise(r => setTimeout(r, 50));
  }
}

/** A model that answers each pass from a queue — the prompts it was given are kept for checking. */
function scripted(answers: { goals?: unknown[]; premise?: unknown[]; phases?: unknown[]; check?: unknown[]; judge?: unknown[] }) {
  const asked: string[] = [];
  const q = { goals: [...answers.goals ?? []], premise: [...answers.premise ?? []], phases: [...answers.phases ?? []], check: [...answers.check ?? []], judge: [...answers.judge ?? []] };
  const reply = (p: string) => {
    asked.push(p);
    // The goal judge passes every goal unless told otherwise.
    if (p.includes('You check the goals')) return JSON.stringify(q.judge.shift() ?? { goals: [...p.matchAll(/^(\d+)\. /gm)].map(m => ({ n: Number(m[1]), asked: true, checkable: true, settling: false })) });
    // The parts come one at a time — hook and leads, setback, resolution — each answered from the same scripted whole.
    if (p.includes('Write now: the hook')) return JSON.stringify(q.phases[0] ?? null);
    if (p.includes('Write now: the setback')) return JSON.stringify((q.phases[0] as { setback?: unknown } | undefined)?.setback ?? null);
    if (p.includes('Write now: the resolution')) return JSON.stringify((q.phases.shift() as { resolution?: unknown } | undefined)?.resolution ?? null);
    const kind = p.includes('decide what it is for') ? 'goals' : p.includes('Write its truth') ? 'premise' : p.includes('where its questline now stands') ? 'check' : null;
    return JSON.stringify(kind ? q[kind].shift() ?? null : null);
  };
  const a: StoryProviderAdapter = { complete: async p => reply(p), stream: async (p, on) => { const r = reply(p); on(r); return r; }, chat: async () => 'null', validateKey: async () => true };
  return { a, asked };
}

const GOALS = { shape: 'rescue', needs: 'a dangerous place', goals: ['The shepherd is free', 'The herd is out of the thief\'s hands'], questlineName: 'The Lost Herd', questlineGoals: ['The shepherd is home alive', 'The herd is back in Ashby'] };
const PREMISE = {
  truth: 'A cattle thief named Garrow has been driving the village herd into the Sunken Barrow at night. He sells them to drovers on the far road. The shepherd who saw him is held in the barrow.',
  giverBelieves: 'The reeve thinks wolves scattered the herd into the hills.',
  twistWho: 'the giver', twist: 'The reeve sold Garrow the gate key.',
  stakes: 'Without the herd the village starves by midwinter.', wants: 'Find the missing shepherd and the herd.',
  offer: '15 gp', canPay: '25 gp', site: { name: 'The Sunken Barrow', brief: 'An old grave mound, its stones fallen in.', hint: '' },
  villain: { name: 'Garrow', what: 'A cattle thief who keeps the shepherd quiet.', canFight: true },
};
const PHASES = {
  hook: 'The village pens stand open and empty, gate chains cut clean.',
  leads: [
    { kind: 'trace', who: 'cut chains and hoof prints', where: 'The Sunken Barrow', inTown: false, hint: 'two miles west', tells: 'The prints lead west to The Sunken Barrow.' },
    { kind: 'witness', who: 'Nell the goose girl', where: 'The Goose Green', inTown: true, hint: '', tells: 'She saw torches moving toward The Sunken Barrow at midnight.' },
    { kind: 'informant', who: 'a drover at the crossroads', where: 'Drover\'s Cross', inTown: false, hint: 'half a day south', tells: 'He bought cheap cattle from a man called Garrow.' },
  ],
  setback: { twistWho: 'the giver', twist: 'The reeve sold Garrow the gate key.', clue: 'The cut chains were cut after the gate was opened.', choice: { question: 'Do you let Garrow go for the herd, or take him in?', options: [{ choice: 'Let Garrow go', cost: 'He will steal again elsewhere.' }, { choice: 'Take Garrow in', cost: 'He drives the herd off a cliff first.' }] } },
  resolution: { remembered: 'They brought the herd and the shepherd home.', looseEnd: { name: 'Garrow Rides Again', description: 'Garrow is stealing herds in the next valley.', needsVillainFree: true } },
};

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  const map = buildWorldMap('quest-seed', [{ slug: 'downs', name: 'Downs', grid: { col: 1, row: 1 }, places: [{ slug: 'ashby', name: 'Ashby', kind: 'settlement', hint: 'heart' }] }] as never, 'ashby', 0);
  const town = map.locations.ashby!.hex;
  map.locations['the-sunken-barrow'] = { name: 'The Sunken Barrow', hex: { q: town.q + 3, r: town.r }, kind: 'site', known: false, revealed: false, aliases: [] };
  addPlacesInside(map, 'ashby', [{ slug: 'the-plough', name: 'The Plough' }]);
  map.locations.ashby!.visitedAt = 0;
  await writeWorldMap(SLUG, map);
  await writeEntityPart(SLUG, 'location', 'ashby', 'profile', '# Ashby\n\nA hill village of sheep pens and one inn.\n');
  await writeEntityPart(SLUG, 'location', 'the-plough', 'profile', '# The Plough\n\n## DM Notes\n**Kind:** inn | **In:** [[ashby]]\n**People here:** [[reeve-maud]]\n');
  await writeEntityPart(SLUG, 'npc', 'reeve-maud', 'profile', '# Reeve Maud\n\n**Found at:** [[the-plough]]\nThe village reeve, worried sick.\n');
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: ['reeve-maud'] });
  for (const n of ['Aria', 'Bex']) await writeCharacter(SLUG, `fixture-${n.toLowerCase()}`, character(n));
  const quest: Quest = { id: 'the-lost-herd', name: 'The Lost Herd', description: 'The reeve wants the herd and its shepherd found.', status: 'open', log: [], addedAt: '2026-11-06', relatedNpc: 'reeve-maud', relatedLocation: 'the-sunken-barrow', questlineId: 'ql-the-lost-herd', goals: [] };
  await upsertQuests(SLUG, [quest]);

  // ── Planned: what it's for first; the first truth is greedy and sent back; the second stands ──
  const s1 = scripted({
    goals: [{ ...GOALS, questlineGoals: ['The shepherd is home alive', 'The reeve sleeps easy again'] }, GOALS], premise: [{ ...PREMISE, canPay: '5000 gp' }, PREMISE], phases: [PHASES],
    judge: [{ goals: [{ n: 1, asked: true, checkable: true, settling: false }, { n: 2, asked: true, checkable: true, settling: false }, { n: 3, asked: true, checkable: true, settling: false }, { n: 4, asked: false, checkable: false, settling: false, why: 'a mood, and more than was asked' }] }],
  });
  const plan = await planQuest(SLUG, 'the-lost-herd', null, s1.a);
  assert.ok(plan, 'planned');
  assert.ok(s1.asked[0]!.includes('decide what it is for') && s1.asked[0]!.includes('## Shape'), 'the goals come first, with every shape offered');
  assert.ok(s1.asked[1]!.includes('You check the goals') && s1.asked[1]!.includes('The reeve sleeps easy again'), 'then the judge reads them');
  assert.ok(s1.asked[2]!.includes('Your last goals were sent back') && s1.asked[2]!.includes('can\'t be checked from play'), 'a goal the judge fails goes back with its reason');
  s1.asked.splice(0, 4);
  assert.ok(s1.asked[0]!.includes('The shepherd is free') && s1.asked[0]!.includes('The herd is back in Ashby'), 'the truth is written towards the goals');
  assert.ok(s1.asked[1]!.includes('Your last answer was unusable') && s1.asked[1]!.includes('at most 600 gp'), 'the retry names the gap');
  assert.strictEqual(plan!.size, 'large', 'a wilderness site makes it large');
  assert.strictEqual(plan!.shape, 'rescue', 'the shape the goals pass picked is kept');
  assert.ok(s1.asked[2]!.includes('rescue — bring back') && s1.asked[2]!.includes('Done when: The shepherd is free'), 'the parts are told the shape and the goals');
  assert.strictEqual(plan!.site?.slug, 'the-sunken-barrow', 'the existing site, not a new one');
  assert.strictEqual(plan!.stage, 'investigation');
  assert.ok(s1.asked[0]!.includes('The Sunken Barrow') && s1.asked[0]!.includes('Reeve Maud'), 'the truth is written from the site and the giver');
  assert.ok(s1.asked[2]!.includes('The Plough (a place)') && s1.asked[2]!.includes('reeve maud (a person)'), 'the parts are offered the town to reuse');
  const m2 = (await readWorldMap(SLUG))!;
  assert.strictEqual(m2.locations['the-goose-green']?.parent, 'ashby', 'an in-town lead is a place in the town');
  assert.ok(m2.locations['drover-s-cross'] && !m2.locations['drover-s-cross'].revealed && m2.locations['drover-s-cross'].concealed, 'a lead outside is on the map, hidden');
  assert.ok(m2.locations['drover-s-cross']!.hex.r > town.r, 'placed along its hint: south of town');
  assert.match((await readEntity(SLUG, 'npc', 'nell-the-goose-girl', ['background'])) ?? '', /torches moving/, 'the witness knows her piece');
  assert.strictEqual(plan!.leads.find(l => l.kind === 'witness')?.npc, 'nell-the-goose-girl');
  assert.deepStrictEqual((await readQuest(SLUG, 'the-lost-herd'))?.goals.map(g => g.text), GOALS.goals, 'the quest has its goals');
  const line = (await readQuestline(SLUG, 'ql-the-lost-herd'))!;
  assert.deepStrictEqual([line.status, line.name, line.goals.map(g => g.text), line.resolver?.id], ['active', 'The Lost Herd', GOALS.questlineGoals, 'reeve-maud'], 'its questline is under way, with its own goals, settled by the reeve');
  assert.deepStrictEqual([line.reward?.coin, line.canPay], [{ denom: 'gold', amount: 15 }, { denom: 'gold', amount: 25 }], 'the offer is what the hand-in pays; the purse caps it');
  assert.strictEqual(await planQuest(SLUG, 'the-lost-herd', null, s1.a), null, 'planned once');

  // ── The narrator sees investigation only ──
  let dm = await buildEntitySummaries(SLUG);
  assert.ok(dm.includes('Nell the goose girl') && dm.includes('[[RUMOR:') && dm.includes('up to 25 gold'), 'leads, how to light a place, the haggle');
  assert.ok(dm.includes('The shepherd is free') && dm.includes('[[QUEST_FAIL:the-lost-herd|'), 'the quest\'s goals, and how it can fail');
  assert.ok(!dm.includes('cattle thief named Garrow'), 'never the truth');

  // ── Haggled to a thousand: capped at the purse ──
  await turn('Fine, fine.[[QUEST_REWARD:the-lost-herd|1000 gp]]');
  assert.deepStrictEqual((await readQuestline(SLUG, 'ql-the-lost-herd'))?.reward?.coin, { denom: 'gold', amount: 25 }, 'a thousand gold is all they have: 25');

  // ── Told where: the climax ──
  await turn('Nell points west.[[RUMOR:The Sunken Barrow:two miles west]]');
  dm = await buildEntitySummaries(SLUG);
  assert.strictEqual((await readPlan(SLUG, 'the-lost-herd'))?.stage, 'climax', 'the site lit moves it on');
  assert.ok(dm.includes('[[DUNGEON_GEN:The Sunken Barrow:') && !dm.includes('Nell the goose girl'), 'the way in, the leads done');
  assert.match((await readQuest(SLUG, 'the-lost-herd'))!.log.at(-1)!.text, /Found out where: The Sunken Barrow/);

  // ── The dungeon there is for this quest ──
  assert.strictEqual((await linkedQuestFor(SLUG, 'the-sunken-barrow'))?.id, 'the-lost-herd', 'linked by its plan');
  assert.match(await questContextFor(SLUG, quest), /cattle thief named Garrow/, 'and the dungeon is built on its truth');
  assert.strictEqual(await linkedQuestFor(SLUG, 'nowhere'), null, 'no quest, no link');
  // A dungeon named for a part of the site ("… cellar", its own slug) opened where the party stands at the site is the
  // quest's too (veyr-c3 2026-11-24: the Weigh House cellar wrote its own copy of Oren's job, and his hand-in dropped).
  assert.strictEqual((await linkedQuestFor(SLUG, 'the-sunken-barrow-crypt', 'the-sunken-barrow'))?.id, 'the-lost-herd', 'linked by where the party stands');
  assert.strictEqual(await linkedQuestFor(SLUG, 'the-sunken-barrow-crypt', 'nowhere'), null, 'standing elsewhere, no link');
  // Inside, its strand open: the dungeon's to end.
  const strand = (id: string, name: string, extra: Record<string, unknown>) => ({ id, name, premise: '', stakes: '', revealed: true, source: 'dungeon', questIds: [], goals: [], ...extra });
  const inside = { id: 'd1', name: 'The Sunken Barrow', questlines: [strand('main', 'The Lost Herd', { parentQuestId: 'the-lost-herd', status: 'active' })] } as unknown as Dungeon;
  registerDungeon(SLUG, inside);
  await turn('[[QUEST_RESOLVE:the-lost-herd]][[QUEST_FAIL:the-lost-herd|x]]');
  assert.strictEqual((await readQuest(SLUG, 'the-lost-herd'))?.status, 'open', 'inside, the narrator can\'t close or fail it');
  unregisterDungeon(SLUG, 'd1');

  // ── Out again: the quest is done; the checker reads play and finds the questline's goals met ──
  const dungeon = { id: 'd1', name: 'The Sunken Barrow', questlines: [strand('main', 'The Lost Herd', { parentQuestId: 'the-lost-herd', status: 'complete', outcome: 'The shepherd was freed and walked home with the herd; Garrow fled.' }), strand('side', 'The Barrow King', { status: 'complete', outcome: 'Laid to rest.' })] } as unknown as Dungeon;
  const s2 = scripted({ check: [{ goals: [
    { id: 'lg1', status: 'met', evidence: 'The shepherd walked home with them.' }, { id: 'lg2', status: 'met', evidence: 'The herd is back in its pens.' },
    { id: 'g1', status: 'met', evidence: 'Freed from the barrow.' }, { id: 'g2', status: 'met', evidence: 'Garrow fled without them.' },
  ], choice: 'let garrow go', villainEscaped: true }] });
  const after = await onDungeonEnded(SLUG, (await readQuest(SLUG, 'the-lost-herd'))!, dungeon, s2.a);
  assert.strictEqual(after.status, 'resolved', 'the quest is done');
  const xp = questXp({ size: 'large', level: 3 });
  assert.strictEqual(xp, 900, 'large at level 3: half of 1800');
  await waitFor('quest XP', async () => (await getCharacter(SLUG, 'fixture-aria'))?.xp === xp && (await getCharacter(SLUG, 'fixture-bex'))?.xp === xp);
  await waitFor('the checker', async () => (await readQuestline(SLUG, 'ql-the-lost-herd'))?.status === 'complete');
  assert.ok(s2.asked[0]!.includes('The Barrow King: Laid to rest.'), 'every strand inside is read');
  const p3 = (await readPlan(SLUG, 'the-lost-herd'))!;
  assert.deepStrictEqual([p3.choice, p3.villainEscaped], ['Let Garrow go', true], 'the choice and Garrow\'s fate, from play');
  dm = await buildEntitySummaries(SLUG);
  assert.ok(dm.includes('Ready to hand in') && dm.includes('[[QUEST_HANDIN:ql-the-lost-herd]]'), 'the narrator is told to hand it in, the reeve being here');

  // ── Handed in: paid once, remembered, a loose end ──
  await turn('Maud weeps.[[QUEST_HANDIN:ql-the-lost-herd]]');
  await waitFor('the loose end', async () => (await readQuestsById(SLUG, ['the-lost-herd-after'])).length === 1);
  const aria = (await getCharacter(SLUG, 'fixture-aria'))!, bex = (await getCharacter(SLUG, 'fixture-bex'))!;
  assert.deepStrictEqual([aria.gold, bex.gold], [13, 12], 'the capped 25 gold, split');
  assert.strictEqual((await readQuestline(SLUG, 'ql-the-lost-herd'))?.status, 'resolved', 'resolved');
  const follow = (await readQuestsById(SLUG, ['the-lost-herd-after']))[0]!;
  assert.deepStrictEqual([follow.status, follow.relatedNpc, follow.relatedLocation, (await readQuestline(SLUG, follow.questlineId))?.source], ['undiscovered', 'garrow', 'ashby', 'loose-end'], 'Garrow got away: his next job is a hook in Ashby, a questline of its own');
  assert.match((await readEntity(SLUG, 'npc', 'reeve-maud', ['relationships'])) ?? '', /aria/i, 'the reeve thinks better of them');
  assert.match((await readEntity(SLUG, 'location', 'ashby', ['notes'])) ?? '', /Remembered: They brought the herd/, 'the village remembers');
  await turn('[[QUEST_HANDIN:ql-the-lost-herd]][[QUEST_RESOLVE:the-lost-herd]]');
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual((await getCharacter(SLUG, 'fixture-aria'))?.xp, xp, 'never twice');
  assert.strictEqual((await getCharacter(SLUG, 'fixture-aria'))?.gold, aria.gold, 'never paid twice');

  // ── Walked out: the quest fails; its goals still stand, so another way at them opens ──
  await upsertQuests(SLUG, [{ ...quest, id: 'walked-out', name: 'Clear the Barrow', questlineId: 'ql-walked', goals: [{ id: 'g1', text: 'The barrow is empty of thieves', status: 'open' }] }]);
  const wl = (await readQuestline(SLUG, 'ql-walked'))!;
  await upsertQuestlines(SLUG, [{ ...wl, status: 'active', goals: [{ id: 'lg1', text: 'The herd is back in Ashby', status: 'open' }] }]);
  const left = await onDungeonEnded(SLUG, (await readQuest(SLUG, 'walked-out'))!, { id: 'd2', name: 'The Sunken Barrow', questlines: [strand('w', 'x', { parentQuestId: 'walked-out', status: 'lost', outcome: 'Party abandoned mission' })] } as unknown as Dungeon,
    scripted({ check: [{ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'open' }], next: { name: 'Back Into the Barrow', description: 'The thieves moved the herd deeper in; go back for it.', goals: ['The herd is out of the barrow'] } }] }).a);
  assert.strictEqual(left.status, 'failed', 'walked out: failed');
  await waitFor('the replacement', async () => (await readQuest(SLUG, 'back-into-the-barrow'))?.status === 'open');
  assert.deepStrictEqual((await readQuestline(SLUG, 'ql-walked'))?.questIds, ['walked-out', 'back-into-the-barrow'], 'the same questline, another way at its goal');

  // ── It carries on somewhere else: the next quest is at a new site, on the map and known ──
  await upsertQuests(SLUG, [{ ...quest, id: 'chained', questlineId: 'ql-chained', goals: [{ id: 'g1', text: 'The thief is found', status: 'open' }] }]);
  const cl = (await readQuestline(SLUG, 'ql-chained'))!;
  await upsertQuestlines(SLUG, [{ ...cl, status: 'active', goals: [{ id: 'lg1', text: 'The herd is back in Ashby', status: 'open' }] }]);
  await onDungeonEnded(SLUG, (await readQuest(SLUG, 'chained'))!, { id: 'd3', name: 'X', questlines: [strand('c', 'x', { parentQuestId: 'chained', status: 'complete', outcome: 'A bill of sale names the Salt Caves.' })] } as unknown as Dungeon,
    scripted({ check: [{ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'A bill of sale names the buyer.' }], next: { name: 'Follow the Herd to the Salt Caves', description: 'The herd went on to the Salt Caves.', goals: ['The herd is out of the Salt Caves'], site: { name: 'The Salt Caves', hint: 'a day north', brief: 'Caves under the salt flats.' } } }] }).a);
  await waitFor('the next quest', async () => !!(await readQuest(SLUG, 'follow-the-herd-to-the-salt-caves')));
  assert.strictEqual((await readQuest(SLUG, 'follow-the-herd-to-the-salt-caves'))?.relatedLocation, 'the-salt-caves', 'it carries on to a new site');
  assert.strictEqual((await readWorldMap(SLUG))!.locations['the-salt-caves']?.revealed, true, 'on the map, known');

  // ── A small quest: what its goals need is a scene — no leads, straight to the task ──
  await upsertQuests(SLUG, [{ ...quest, id: 'mend-the-fence', name: 'Mend the Fence', relatedLocation: 'the-plough', questlineId: 'ql-mend-the-fence', goals: [] }]);
  const sp = await planQuest(SLUG, 'mend-the-fence', null, scripted({ goals: [{ ...GOALS, shape: 'defend', needs: 'a scene', goals: ['The fence stands'], questlineGoals: ['The fence stands'] }], premise: [{ ...PREMISE, site: null, villain: null, offer: '2 gp', canPay: '3 gp' }], phases: [PHASES] }).a);
  assert.deepStrictEqual([sp?.size, sp?.stage, sp?.leads.length, sp?.setback], ['small', 'resolution', 0, undefined], 'small: straight to the task');

  // ── Unplanned (the stub model gives no plan): nothing breaks, small XP at the party's level, the job done ──
  await turn('[[QUEST_ADD:stray-dog|The Stray Dog|Find the inn dog.]]');
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual(await readPlan(SLUG, 'stray-dog'), null, 'no plan when the model gives none');
  const before = (await getCharacter(SLUG, 'fixture-aria'))!.xp ?? 0;
  await turn('[[QUEST_RESOLVE:stray-dog]]');
  await waitFor('small XP', async () => (await getCharacter(SLUG, 'fixture-aria'))?.xp === before + questXp({ size: 'small', level: 3 }));
  await waitFor('the one-off complete', async () => (await readQuestline(SLUG, 'ql-stray-dog'))?.status === 'complete');
  assert.strictEqual((await linkedQuestFor(SLUG, 'the-plough'))?.id, 'mend-the-fence', 'an unplanned link falls back to the quest\'s own place');
}

main()
  .then(() => { console.info('quest plan integration selfcheck passed'); })
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
