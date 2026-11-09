// A planned quest end to end on real storage, the model scripted (no LLM):
//   LLM_STUB=1 npx tsx src/quests/plan.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
//
// Large: taken → planned (a bad answer retried, leads and site placed hidden, a new witness who knows their piece,
// the offer as the reward) → the narrator sees only investigation → a 1000 gp haggle is capped → RUMOR lights the site
// (climax) → the dungeon there is linked to the quest and told its truth → the dungeon ends and the quest becomes its
// next step, the choice and the villain's fate read from play → QUEST_RESOLVE pays once, XP once, the giver and the
// town remember, the loose end becomes a hook. Also: walking out, a chain and its cap, a small quest, a quest with
// no plan (stub mode: nothing breaks, small XP), and no link when nothing fits.
import assert from 'node:assert';
import type { Character, Dungeon, Quest } from 'shared';
import { LLM_STUB, stubAdapter } from '@/providers/stub.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { deleteCampaign, emptyManifest, getCharacter, readEntity, readQuest, readQuestsById, readWorldMap, upsertQuests, writeCharacter, writeEntityPart, writeManifest, writeWorldMap } from '@/storage.ts';
import { applyEffects } from '@/effects.ts';
import { processVdmResponse } from '@/tag-processor.ts';
import { addPlacesInside, buildWorldMap } from '@/worldMap.ts';
import { buildEntitySummaries } from '@/session-processor/index.ts';
import { planQuest, readPlan, writePlan } from './plan.ts';
import { linkedQuestFor, onDungeonEnded, questContextFor, questXp, settleQuest } from './progress.ts';
import { sizeFor } from './planTypes.ts';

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
function scripted(answers: { premise?: unknown[]; phases?: unknown[]; outcome?: unknown[] }) {
  const asked: string[] = [];
  const q = { premise: [...answers.premise ?? []], phases: [...answers.phases ?? []], outcome: [...answers.outcome ?? []] };
  const reply = (p: string) => {
    asked.push(p);
    // The parts come one at a time — hook and leads, setback, resolution — each answered from the same scripted whole.
    if (p.includes('Write now: the hook')) return JSON.stringify(q.phases[0] ?? null);
    if (p.includes('Write now: the setback')) return JSON.stringify((q.phases[0] as { setback?: unknown } | undefined)?.setback ?? null);
    if (p.includes('Write now: the resolution')) return JSON.stringify((q.phases.shift() as { resolution?: unknown } | undefined)?.resolution ?? null);
    const kind = p.includes('Write its truth') ? 'premise' : p.includes('quest log') ? 'outcome' : null;
    return JSON.stringify(kind ? q[kind].shift() ?? null : null);
  };
  const a: StoryProviderAdapter = { complete: async p => reply(p), stream: async (p, on) => { const r = reply(p); on(r); return r; }, chat: async () => 'null', validateKey: async () => true };
  return { a, asked };
}

const PREMISE = {
  shape: 'rescue',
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
  resolution: { next: { name: 'Bring the shepherd home', description: 'Take the shepherd back to the village.' }, remembered: 'They brought the herd and the shepherd home.', looseEnd: { name: 'Garrow Rides Again', description: 'Garrow is stealing herds in the next valley.', needsVillainFree: true } },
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
  const quest: Quest = { id: 'the-lost-herd', name: 'The Lost Herd', description: 'The reeve wants the herd and its shepherd found.', status: 'open', log: [], addedAt: '2026-11-06', relatedNpc: 'reeve-maud', relatedLocation: 'the-sunken-barrow' };
  await upsertQuests(SLUG, [quest]);

  // ── Planned: the first truth is greedy and sent back; the second stands ──
  const s1 = scripted({ premise: [{ ...PREMISE, canPay: '5000 gp' }, PREMISE], phases: [PHASES] });
  const plan = await planQuest(SLUG, 'the-lost-herd', null, s1.a);
  assert.ok(plan, 'planned');
  assert.ok(s1.asked[1]!.includes('Your last answer was unusable') && s1.asked[1]!.includes('at most 600 gp'), 'the retry names the gap');
  assert.strictEqual(plan!.size, 'large', 'a wilderness site makes it large');
  assert.strictEqual(plan!.shape, 'rescue', 'the shape the truth picked is kept');
  assert.ok(s1.asked[0]!.includes('## Shape') && s1.asked[2]!.includes('rescue — bring back'), 'every shape is offered, and the parts are told the one picked');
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
  assert.deepStrictEqual((await readQuest(SLUG, 'the-lost-herd'))?.reward?.coin, { denom: 'gold', amount: 15 }, 'the offer is the reward');
  assert.strictEqual(await planQuest(SLUG, 'the-lost-herd', null, s1.a), null, 'planned once');

  // ── The narrator sees investigation only ──
  let dm = await buildEntitySummaries(SLUG);
  assert.ok(dm.includes('Nell the goose girl') && dm.includes('[[RUMOR:') && dm.includes('up to 25 gold'), 'leads, how to light a place, the haggle');
  assert.ok(!dm.includes('cattle thief named Garrow') && !dm.includes('Bring the shepherd home'), 'never the truth, never what comes next');

  // ── Haggled to a thousand: capped at the purse ──
  await turn('Fine, fine.[[QUEST_REWARD:the-lost-herd|1000 gp]]');
  assert.deepStrictEqual((await readQuest(SLUG, 'the-lost-herd'))?.reward?.coin, { denom: 'gold', amount: 25 }, 'a thousand gold is all they have: 25');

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
  await upsertQuests(SLUG, [{ ...(await readQuest(SLUG, 'the-lost-herd'))!, threadId: 'main' }]);
  await turn('[[QUEST_RESOLVE:the-lost-herd]]');
  assert.strictEqual((await readQuest(SLUG, 'the-lost-herd'))?.status, 'open', 'inside, the narrator can\'t close it');

  // ── Out again: the quest becomes its next step ──
  const dungeon = { id: 'd1', name: 'The Sunken Barrow', threads: [{ id: 'main', name: 'The Lost Herd', campaignQuestId: 'the-lost-herd', status: 'resolved', outcome: 'The shepherd was freed and Garrow fled with two cows.' }, { id: 'side', name: 'The Barrow King', status: 'resolved', outcome: 'Laid to rest.' }] } as unknown as Dungeon;
  const s2 = scripted({ outcome: [{ name: 'Bring the shepherd home', description: 'Walk the shepherd back to Ashby.', log: 'They freed the shepherd; Garrow ran.', choice: 'let garrow go', villainEscaped: true, goTo: null }] });
  const after = await onDungeonEnded(SLUG, (await readQuest(SLUG, 'the-lost-herd'))!, dungeon, s2.a);
  await upsertQuests(SLUG, [after]);
  assert.ok(s2.asked[0]!.includes('The Barrow King: Laid to rest.'), 'every strand inside is read');
  assert.strictEqual(after.status, 'open', 'not over — changed');
  assert.strictEqual(after.name, 'Bring the shepherd home');
  assert.ok(!after.threadId && !after.condition, 'free of the dungeon, so its sign-off lands');
  const p3 = (await readPlan(SLUG, 'the-lost-herd'))!;
  assert.deepStrictEqual([p3.stage, p3.chain, p3.choice, p3.villainEscaped], ['resolution', 1, 'Let Garrow go', true], 'the choice and Garrow\'s fate, from play');
  dm = await buildEntitySummaries(SLUG);
  assert.ok(dm.includes('[[QUEST_RESOLVE:the-lost-herd]]') && !dm.includes('The hard choice'), 'the sign-off, the choice behind them');

  // ── Signed off: paid once, XP once, remembered, a loose end ──
  await turn('Maud weeps.[[QUEST_RESOLVE:the-lost-herd]]');
  const xp = questXp({ size: 'large', level: 3 });
  await waitFor('quest XP', async () => (await getCharacter(SLUG, 'fixture-aria'))?.xp === xp);
  await waitFor('the loose end', async () => (await readQuestsById(SLUG, ['the-lost-herd-after'])).length === 1);
  const aria = (await getCharacter(SLUG, 'fixture-aria'))!, bex = (await getCharacter(SLUG, 'fixture-bex'))!;
  assert.strictEqual(xp, 900, 'large at level 3: half of 1800');
  assert.strictEqual(bex.xp, xp, 'each hero earns it');
  assert.deepStrictEqual([aria.gold, bex.gold], [13, 12], 'the capped 25 gold, split');
  const follow = (await readQuestsById(SLUG, ['the-lost-herd-after']))[0]!;
  assert.deepStrictEqual([follow.status, follow.relatedNpc, follow.relatedLocation], ['undiscovered', 'garrow', 'ashby'], 'Garrow got away: his next job is a hook in Ashby');
  assert.match((await readEntity(SLUG, 'npc', 'reeve-maud', ['relationships'])) ?? '', /aria/i, 'the reeve thinks better of them');
  assert.match((await readEntity(SLUG, 'location', 'ashby', ['notes'])) ?? '', /Remembered: They brought the herd/, 'the village remembers');
  await turn('[[QUEST_RESOLVE:the-lost-herd]]');
  await settleQuest(SLUG, (await readQuest(SLUG, 'the-lost-herd'))!, null);
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual((await getCharacter(SLUG, 'fixture-aria'))?.xp, xp, 'never twice');
  assert.strictEqual((await getCharacter(SLUG, 'fixture-aria'))?.gold, aria.gold, 'never paid twice');

  // ── Walked out: still open, worse, still there ──
  await upsertQuests(SLUG, [{ ...quest, id: 'walked-out', name: 'Clear the Barrow', threadId: 'w' }]);
  const { choice: _c, villainEscaped: _v, settled: _s, ...fresh } = p3;
  await writePlan(SLUG, { ...fresh, questId: 'walked-out', stage: 'climax', chain: 0 });
  const left = await onDungeonEnded(SLUG, (await readQuest(SLUG, 'walked-out'))!, { id: 'd2', name: 'The Sunken Barrow', threads: [{ id: 'w', name: 'x', campaignQuestId: 'walked-out', status: 'resolved', outcome: 'Party abandoned mission' }] } as unknown as Dungeon,
    scripted({ outcome: [{ name: 'Clear the Barrow', description: 'The thieves have moved the herd deeper in.', log: 'They fled the barrow.', choice: null, villainEscaped: null, goTo: null }] }).a);
  const pw = (await readPlan(SLUG, 'walked-out'))!;
  assert.deepStrictEqual([left.name, left.description, pw.stage, pw.abandoned], ['Clear the Barrow', 'The thieves have moved the herd deeper in.', 'climax', true], 'same goal, worse now');

  // ── A chain, and its cap ──
  const chainQuest = async (id: string, chain: number) => {
    await upsertQuests(SLUG, [{ ...quest, id, threadId: 'c' }]);
    await writePlan(SLUG, { ...fresh, questId: id, stage: 'climax', chain });
    return onDungeonEnded(SLUG, (await readQuest(SLUG, id))!, { id: 'd3', name: 'X', threads: [{ id: 'c', name: 'x', campaignQuestId: id, status: 'resolved', outcome: 'Done.' }] } as unknown as Dungeon,
      scripted({ outcome: [{ name: 'Follow Garrow to the Salt Caves', description: 'The herd went on to the Salt Caves.', log: 'A bill of sale names the Salt Caves.', goTo: { name: 'The Salt Caves', hint: 'a day north', brief: 'Caves under the salt flats.' } }] }).a);
  };
  await chainQuest('chained', 0);
  const pc = (await readPlan(SLUG, 'chained'))!;
  assert.deepStrictEqual([pc.stage, pc.site?.name, pc.chain], ['climax', 'The Salt Caves', 1], 'it carries on to a new site');
  assert.strictEqual((await readWorldMap(SLUG))!.locations['the-salt-caves']?.revealed, true, 'on the map, known');
  await chainQuest('capped', 2);
  const pk = (await readPlan(SLUG, 'capped'))!;
  assert.deepStrictEqual([pk.stage, pk.chain], ['resolution', 3], 'the third dungeon ends the chain');

  // ── A small quest: no leads, straight to its sign-off, small XP ──
  const smallId = Array.from({ length: 50 }, (_, i) => `favour-${i}`).find(id => sizeFor({ ...quest, id, relatedLocation: 'the-plough' }, m2, `${SLUG}:${id}`) === 'small')!;
  await upsertQuests(SLUG, [{ ...quest, id: smallId, name: 'Mend the Fence', relatedLocation: 'the-plough' }]);
  const sp = await planQuest(SLUG, smallId, null, scripted({ premise: [{ ...PREMISE, site: null, villain: null, offer: '2 gp', canPay: '3 gp' }], phases: [PHASES] }).a);
  assert.deepStrictEqual([sp?.size, sp?.stage, sp?.leads.length, sp?.setback], ['small', 'resolution', 0, undefined], 'small: straight to the sign-off');

  // ── Unplanned (the stub model gives no plan): nothing breaks, small XP at the party's level ──
  await turn('[[QUEST_ADD:stray-dog|The Stray Dog|Find the inn dog.]]');
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual(await readPlan(SLUG, 'stray-dog'), null, 'no plan when the model gives none');
  const before = (await getCharacter(SLUG, 'fixture-aria'))!.xp ?? 0;
  await turn('[[QUEST_RESOLVE:stray-dog]]');
  await waitFor('small XP', async () => (await getCharacter(SLUG, 'fixture-aria'))?.xp === before + questXp({ size: 'small', level: 3 }));
  assert.strictEqual((await linkedQuestFor(SLUG, 'the-plough'))?.id, smallId, 'an unplanned link falls back to the quest\'s own place');
}

main()
  .then(() => { console.info('quest plan integration selfcheck passed'); })
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
