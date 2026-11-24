// The quest plan's engine side, no model and no storage:   npx tsx src/quests/plan.selfcheck.ts   (from packages/api)
// Size comes from what the goals need; twist and site choice are steady per quest; every check a pass's answer must
// meet (happy path and each way it can fail) — the goals pass by the rules goals are written to (docs/QUESTLINES.md
// §2, cases 10 and 11); XP, the reward cap and the haggle DC; and the narrator only ever sees the stage the quest is in.
import assert from 'node:assert';
import type { Quest, Questline, WorldMapState } from 'shared';
import { buildWorldMap, addPlacesInside } from '@/worldMap.ts';
import { checkGoals, checkJudge, checkPhases, checkPremise as checkPremiseWith } from './plan.ts';
import { capReward, haggleUpDc, planBlock, questXp } from './progress.ts';
import { candidateSites, sizeFor, twistFor, type QuestPlan } from './planTypes.ts';
import { checkerPrompt, goalsPrompt, premisePrompt, phasesPrompt } from './planPrompts.ts';

// The shape comes from the goals pass now; a fixture's `shape` stands in for it.
const checkPremise = (raw: Record<string, unknown>, o: Omit<Parameters<typeof checkPremiseWith>[1], 'shape'>) => checkPremiseWith(raw, { shape: (raw.shape as never) ?? 'mystery', ...o });

const quest = (over: Partial<Quest> = {}): Quest => ({ id: 'q', name: 'Find the Lost Ledger', description: 'A clerk wants a ledger found.', status: 'open', log: [], addedAt: '2026-11-06', questlineId: 'ql-q', goals: [], ...over });

// ── Size, twist, sites ──
const map: WorldMapState = buildWorldMap('plan-seed', [{ slug: 'vale', name: 'Vale', grid: { col: 1, row: 1 }, places: [{ slug: 'thornby', name: 'Thornby', kind: 'settlement', hint: 'heart' }] }] as never, 'thornby', 0);
const town = map.locations.thornby!.hex;
map.locations['near-cave'] = { name: 'Near Cave', hex: { q: town.q + 2, r: town.r }, kind: 'site', known: false, revealed: false, aliases: [] };
map.locations['region-cave'] = { name: 'Region Cave', hex: { q: town.q + 3, r: town.r }, kind: 'site', parent: 'vale', known: false, revealed: false, aliases: [] };
map.locations['far-tower'] = { name: 'Far Tower', hex: { q: town.q + 30, r: town.r }, kind: 'site', known: false, revealed: false, aliases: [] };
map.locations['old-mine'] = { name: 'Old Mine', hex: { q: town.q + 4, r: town.r }, kind: 'site', known: false, revealed: false, aliases: [], visitedAt: 100 };
addPlacesInside(map, 'thornby', [{ slug: 'the-inn', name: 'The Inn' }]);

assert.strictEqual(sizeFor(quest({ relatedLocation: 'near-cave' }), map, 'a scene'), 'large', 'a wilderness site is always large');
assert.deepStrictEqual((['a scene', 'a trail', 'a dangerous place'] as const).map(n => sizeFor(quest({ relatedLocation: 'the-inn' }), map, n)), ['small', 'medium', 'large'], 'size is what the goals need — never a dice roll');
assert.strictEqual(twistFor('small', 'x'), false, 'a small quest never twists');
const twists = Array.from({ length: 400 }, (_, i) => twistFor('large', `t-${i}`)).filter(Boolean).length;
assert.ok(twists > 150 && twists < 250, `about half of big quests twist (${twists}/400)`);
assert.deepStrictEqual(candidateSites(map, 'thornby', undefined), ['near-cave', 'region-cave'], 'near, unvisited, outside town — a site in a region counts; the far tower and the visited mine are out');
assert.strictEqual(sizeFor(quest({ relatedLocation: 'region-cave' }), map, 'a trail'), 'large', 'a site whose parent is its region is wilderness');
assert.strictEqual(candidateSites(map, 'thornby', 'far-tower')[0], 'far-tower', 'the quest\'s own site leads, however far');

// ── The truth pass ──
const premise: Record<string, unknown> = { truth: 'A miller drowned a rival in the weir. The ledger proves it. It sits in the mill office.', giverBelieves: 'The clerk thinks the ledger was stolen by a thief.', stakes: 'The rival\'s widow loses her land at the next court.', wants: 'Find the ledger.', offer: '10 gp', canPay: '20 gp', site: { name: 'The Weir', brief: 'A flooded mill race.', hint: 'a mile north' }, villain: { name: 'Odo the Miller', what: 'A miller hiding a killing.', canFight: true } };
const ok = checkPremise(premise, { size: 'large', payCapGp: 600 });
assert.ok(typeof ok !== 'string', `a good truth passes: ${ok}`);
assert.strictEqual((checkPremise({ ...premise, twistWho: 'Clerk Amsel', twist: 'He forged it.' }, { size: 'large', payCapGp: 600, twist: true, giverName: 'Clerk Amsel' }) as { twistWho?: string }).twistWho, 'the giver', 'a twist on the giver by name is a twist on the giver');
assert.match(checkPremise({ ...premise, wants: 'Carry the grain to the mill.' }, { size: 'medium', payCapGp: 225 }) as string, /errand/, 'an errand is still sent back');
// A quest tied to a wilderness site comes to a head there, not somewhere the model made up.
assert.match(checkPremise({ ...premise, site: { name: 'A Shed In Town', brief: 'x', hint: '' } }, { size: 'large', payCapGp: 600, ownSite: 'Hollow Barrow' }) as string, /comes to a head at Hollow Barrow/);
assert.strictEqual(typeof checkPremise({ ...premise, site: { name: 'the Hollow Barrow', brief: 'x', hint: '' } }, { size: 'large', payCapGp: 600, ownSite: 'Hollow Barrow' }), 'object', 'its own site, by name');
assert.match(checkPremise({ ...premise, shape: 'escort', truth: 'Bandits wait at the ford. Their chief has already taken the guide hostage. They will strike at dusk.', giverBelieves: 'She thinks the ford is only deep.' }, { size: 'medium', payCapGp: 225 }) as string, /looks ahead/, 'a second goal slipped into an escort is sent back');
assert.match(checkPremise({ ...premise, shape: 'defend', truth: 'Raiders camp on the ridge. They will strike the gate at dawn. Their leader wants the grain store.', giverBelieves: 'She thinks shepherds stole her horse.' }, { size: 'medium', payCapGp: 225 }) as string, /giverBelieves/, 'what the giver believes stays on the danger ahead too');
assert.ok(typeof checkPremise({ ...premise, shape: 'escort', truth: 'Goblins have taken up camp at the ford. They plan to steal the chest at dusk. Their chief wants the cures for his sick.', giverBelieves: 'She thinks the ford is only deep.' }, { size: 'medium', payCapGp: 225 }) !== 'string', 'a danger still to come passes, even one that plans a theft');
assert.match(checkPremise({ ...premise, shape: 'escort', truth: 'Bandits stole the chest on the road. They hide it in a reed hut. They will ambush anyone who carries it.', giverBelieves: 'She thinks the ford is only deep.' }, { size: 'medium', payCapGp: 225 }) as string, /looks ahead/, 'an escort whose cargo is already stolen is sent back');
assert.ok(typeof checkPremise({ ...premise, shape: 'defend', truth: 'Raiders camp on the ridge. They will strike the gate at dawn. Their leader wants the grain store.', giverBelieves: 'She thinks a few hungry wolves will come.' }, { size: 'medium', payCapGp: 225 }) !== 'string', 'a defend truth about what is coming passes');
assert.ok(typeof checkPremise({ ...premise, shape: 'escort', truth: 'A wyvern nests above the pass. It strikes anything that crosses at noon. The monks cannot cross without it seeing them.', giverBelieves: 'The abbot thinks the pass is only steep.', wants: 'Carry the reliquary safely through the pass.' }, { size: 'medium', payCapGp: 225 }) !== 'string', 'an escort may carry something through danger');
assert.match(checkPremise({ ...premise, truth: 'Bad.' }, { size: 'medium', payCapGp: 225 }) as string, /truth/, 'one line is not a truth');
assert.match(checkPremise({ ...premise, canPay: '5 gp' }, { size: 'medium', payCapGp: 225 }) as string, /less than "offer"/, 'canPay under the offer is refused');
assert.match(checkPremise({ ...premise, canPay: '900 gp' }, { size: 'medium', payCapGp: 225 }) as string, /at most 225 gp/, 'a giver can\'t have a fortune');
assert.match(checkPremise({ ...premise, offer: 'a favour' }, { size: 'small', payCapGp: 75 }) as string, /amounts like/, 'the reward must be coin');
assert.match(checkPremise({ ...premise, site: null }, { size: 'large', payCapGp: 600 }) as string, /site/, 'a large quest needs a site');
assert.match(checkPremise({ ...premise, truth: `${premise.truth as string} A ghoul hunts the cellar.` }, { size: 'medium', payCapGp: 225 }) as string, /hunts the cellar/, 'a place-as-object verb is sent back');
assert.match(checkPremise({ ...premise, giverBelieves: 'She thinks it is hidden at the weir.' }, { size: 'large', payCapGp: 600 }) as string, /must not know where/, 'a giver who knows where to go ends the quest in one talk');
assert.match(checkPremise({ ...premise, giverBelieves: '' }, { size: 'medium', payCapGp: 225 }) as string, /giverBelieves/, 'medium and large need what the giver believes');
assert.ok(typeof checkPremise({ ...premise, giverBelieves: '' }, { size: 'small', payCapGp: 75 }) !== 'string', 'a small favour needs no mystery');
assert.match(checkPremise({ ...premise, canPay: '50 gp' }, { size: 'medium', payCapGp: 225 }) as string, /no more than double/, 'a purse at most double the offer');
assert.match(checkPremise({ ...premise, truth: 'A. B. C. D. E. F. G was here too.'.replace(/(\w)\./g, '$1 did a thing.') }, { size: 'medium', payCapGp: 225 }) as string, /too tangled/, 'a seven-sentence truth is a tangle');
assert.ok(typeof checkPremise({ ...premise, truth: ['A miller drowned a rival.', 'The ledger proves it.'] }, { size: 'large', payCapGp: 600 }) !== 'string', 'a truth written as a list of sentences is still a truth');
assert.match(checkPremise(premise, { size: 'large', payCapGp: 600, twist: true }) as string, /This quest has a twist/, 'a twist is written with the truth');
const twisted = checkPremise({ ...premise, twistWho: 'the giver', twist: 'The clerk forged the entries.' }, { size: 'large', payCapGp: 600, twist: true });
assert.ok(typeof twisted !== 'string' && twisted.twistWho === 'the giver', 'and kept');
assert.match(checkPremise({ ...premise, villain: { name: 'Clerk Ambrose', what: 'x', canFight: false } }, { size: 'medium', payCapGp: 225, giverName: 'Clerk Ambrose' }) as string, /No twist/, 'no twist rolled: the giver isn\'t the villain');
assert.ok(typeof checkPremise({ ...premise, villain: { name: 'Captain Rusk', what: 'x', canFight: true } }, { size: 'medium', payCapGp: 225, giverName: 'Captain Aldine' }) !== 'string', 'a shared title is not a shared person');
assert.ok(typeof checkPremise({ ...premise, villain: { name: 'Clerk Ambrose', what: 'x', canFight: false }, twistWho: 'the giver', twist: 'He did it.' }, { size: 'medium', payCapGp: 225, giverName: 'Clerk Ambrose', twist: true }) !== 'string', 'with a twist rolled, they can be');
const promised = checkPremise({ ...premise, offer: '3 gp', canPay: '2 gp' }, { size: 'medium', payCapGp: 225, promised: { denom: 'silver', amount: 50 } });
assert.ok(typeof promised !== 'string' && promised.offer.denom === 'silver' && promised.offer.amount === 50 && promised.canPay.amount === 50, 'a posted reward is the offer, and they can pay at least that');
assert.ok(typeof checkPremise({ ...premise, villain: null, site: undefined }, { size: 'small', payCapGp: 75 }) !== 'string', 'no villain is fine');

// ── The parts pass ──
const phases = {
  hook: 'The mill wheel is stopped and the race runs red with silt.',
  leads: [
    { kind: 'trace', who: 'a torn page of the ledger', where: 'The Weir', inTown: false, hint: 'a mile north', tells: 'The page is dated the night the rival vanished; the rest is at The Weir.' },
    { kind: 'witness', who: 'Pell the ferry boy', where: 'The Inn', inTown: true, hint: '', tells: 'He saw the miller carry a box to The Weir at dawn.' },
    { kind: 'informant', who: 'Widow Hask', where: 'The Inn', inTown: true, hint: '', tells: 'She knows the miller owed her husband money.' },
  ],
  setback: { twistWho: 'the giver', twist: 'The clerk who hired them wrote the false entries.', clue: 'The forged pages are in the clerk\'s own hand.', choice: { question: 'Hand the ledger to the court or to the clerk?', options: [{ choice: 'Give it to the court', cost: 'The clerk hangs and the town loses its only scribe.' }, { choice: 'Give it to the clerk', cost: 'The widow loses her land.' }] } },
  resolution: { remembered: 'They found the truth about the drowning.', looseEnd: { name: 'The Miller\'s Debt', description: 'The miller\'s creditors come looking.', needsVillainFree: true } },
};
const want = { size: 'large' as const, twist: true, site: { name: 'The Weir' }, questName: 'Find the Lost Ledger', twistWho: 'the giver', twistText: 'The clerk who hired them wrote the false entries.' };
const good = checkPhases(phases, want);
assert.ok(typeof good !== 'string', `a good set of parts passes: ${good}`);
const fail = (over: Record<string, unknown>, re: RegExp, why: string, w: typeof want = want) => assert.match(checkPhases({ ...phases, ...over }, w) as string, re, why);
fail({ leads: phases.leads.slice(0, 1) }, /2 or 3 leads/, 'one lead is a quest on one clue');
fail({ leads: [phases.leads[0], { ...phases.leads[1], kind: 'trace' }] }, /different kind/, 'two traces are not two kinds of lead');
fail({ leads: [phases.leads[1], { ...phases.leads[2], tells: 'She knows the miller owed money.' }].map(l => ({ ...l!, tells: l!.tells.replace(/The Weir/g, 'the river') })) }, /lead the party to The Weir/, 'some lead must reach the site');
assert.ok(typeof checkPhases({ ...phases, leads: [phases.leads[0], phases.leads[2]] }, want) !== 'string', 'one lead to the site is enough to hold');
assert.match(checkPhases(phases, { ...want, giverName: 'Widow Hask' }) as string, /every witness and informant is someone else/, 'the giver is never their own informant');
assert.ok(typeof checkPhases(phases, { ...want, giverName: 'Mother Ilse' }) !== 'string', 'a title the giver shares with no one is not a match');
fail({ leads: [phases.leads[0], { ...phases.leads[1], tells: '' }] }, /"who", "where" and "tells"/, 'a lead must tell something');
assert.ok(typeof checkPhases({ ...phases, leads: [{ ...phases.leads[0], hint: '' }, phases.leads[1]] }, want) !== 'string', 'no direction is fine: the engine places it');
const four = checkPhases({ ...phases, leads: [...phases.leads, { ...phases.leads[1], who: 'a second witness' }] }, want);
assert.ok(typeof four !== 'string' && four.leads.length === 3 && four.leads.every(l => l.who !== 'a second witness'), 'a second lead of a kind is dropped, not refused');
fail({}, /must be one of the leads/, 'a twist is someone they go to for help, not a stranger', { ...want, twistWho: 'a passing stranger' });
assert.ok(typeof checkPhases(phases, { ...want, twistWho: 'Pell' }) !== 'string', 'a lead named loosely still counts');
fail({ setback: { ...phases.setback, choice: { ...phases.setback.choice, question: 'With the truth in hand, how will you confront him?' } } }, /never how/, 'a "how" anywhere in the question is tactics');
fail({ setback: { ...phases.setback, choice: { ...phases.setback.choice, question: 'With the truth in hand, what will you do?' } } }, /names what is at stake/, 'a choice names its sides');
assert.ok(typeof checkPhases({ ...phases, setback: { ...phases.setback, choice: { ...phases.setback.choice, question: 'Who takes the blame?' } } }, want) !== 'string', 'a "who" question names its stake');
fail({ leads: [phases.leads[0], { ...phases.leads[1], tells: 'The Weir' }] }, /is a sentence/, 'a lead tells something, not just where');
fail({ leads: [phases.leads[0], { ...phases.leads[1], who: 'N/A' }] }, /never "N\/A"/, 'a lead with nobody behind it is no lead');
fail({ setback: { ...phases.setback, choice: { ...phases.setback.choice, question: 'How do you get into the mill?' } } }, /never how/, 'a choice of tactics is no dilemma');
assert.ok(typeof checkPhases({ ...phases, leads: phases.leads.map(l => ({ ...l, where: l.where.replace('The Weir', 'the weir'), tells: l.tells.replace(/The Weir/g, 'Weir') })) }, want) !== 'string', 'the site named without its article still counts');
fail({ setback: { ...phases.setback, clue: '' } }, /"clue" is missing/, 'a twist needs its clue first');
fail({ setback: { ...phases.setback, clue: want.twistText } }, /not the twist itself/, 'the clue is not the twist');
fail({ setback: { ...phases.setback, choice: { question: 'Q?', options: [phases.setback.choice.options[0]] } } }, /2 or 3 options/, 'a choice of one is no choice');
fail({ setback: { ...phases.setback, choice: { question: 'Q?', options: [{ choice: 'A', cost: '' }, { choice: 'B', cost: 'x' }] } } }, /each with a "cost"/, 'every option costs something');
fail({ leads: [phases.leads[0], { ...phases.leads[1], where: 'The Weir' }] }, /never inside it/, 'someone to talk to is met before the site');
fail({ setback: { ...phases.setback, clue: 'One. Two. Three things at once.' } }, /1 or 2 sentences/, 'a clue is one thing noticed');
fail({ resolution: { ...phases.resolution, looseEnd: { name: 'The Miller\'s Revenge', description: 'He comes back.', needsVillainFree: true } } }, /never just revenge/, 'a loose end is never just revenge');
fail({ hook: 'A shadow stalks the cellar.' }, /stalks the cellar/, 'clear before clever, in the parts too');
const { twistWho: _w, twistText: _t, ...noTwist } = want;
assert.ok(typeof checkPhases({ ...phases, setback: { choice: phases.setback.choice } }, { ...noTwist, twist: false }) !== 'string', 'no twist, no clue needed');
const kept = checkPhases(phases, want);
assert.ok(typeof kept !== 'string' && kept.setback?.twist === want.twistText && kept.setback.twistWho === 'the giver', 'the twist kept is the truth\'s, whatever the setback pass says');
const small = checkPhases(phases, { size: 'small', twist: false, questName: 'x' });
assert.ok(typeof small !== 'string' && small.leads.length === 0 && !small.setback, 'a small quest drops leads and setback whatever the model wrote');

// ── The goals pass (docs/QUESTLINES.md §2) ──
const goodGoals = { shape: 'hunt', needs: 'a dangerous place', goals: ['The beast of the fen is dead'], questlineName: 'The beast of the fen', questlineGoals: ['The beast of the fen is dead'] };
const g = checkGoals(goodGoals, { starting: true, heroes: ['Aria'] });
assert.ok(typeof g !== 'string' && g.needs === 'a dangerous place' && g.questline?.goals[0] === 'The beast of the fen is dead', `goals written as states pass: ${g}`);
assert.match(checkGoals({ ...goodGoals, goals: ['The party kills the beast'] }, { starting: true, heroes: [] }) as string, /names who does it/, 'case 10: a goal the party does is sent back');
assert.match(checkGoals({ ...goodGoals, goals: ['Aria has slain the beast'] }, { starting: true, heroes: ['Aria'] }) as string, /names who does it/, 'a hero by name, too');
assert.match(checkGoals({ ...goodGoals, questlineGoals: ['The beast is dead', 'The reeve has paid for it'] }, { starting: true, heroes: [] }) as string, /pay or reporting back/, 'case 11: pay is never a goal');
const told = checkGoals({ ...goodGoals, goals: ['Who poisoned the well is known to the reeve'] }, { starting: true, heroes: [] });
assert.ok(typeof told !== 'string' && told.goals[0] === 'Who poisoned the well is known', `"known to" someone loses the "to …" and stands: ${JSON.stringify(told)}`);
assert.match(checkGoals({ ...goodGoals, goals: ['Find the beast'] }, { starting: true, heroes: [] }) as string, /isn't a state/, 'an instruction is not a goal');
assert.match(checkGoals({ ...goodGoals, goals: ['The surveyors must be found'] }, { starting: true, heroes: [] }) as string, /isn't a state/, 'nor is a "must"');
assert.ok(typeof checkGoals({ ...goodGoals, goals: ['The silver bell hangs in the tower again'] }, { starting: true, heroes: [] }) !== 'string', 'a silver bell is not pay');
assert.ok(typeof checkGoals({ ...goodGoals, goals: ['The bell rings in its tower again', 'No raider breaches the gate'] }, { starting: true, heroes: [] }) !== 'string', 'a state told with an ordinary verb passes');
assert.ok(typeof checkGoals({ ...goodGoals, goals: ['The responsible party is dealt with'] }, { starting: true, heroes: [] }) !== 'string', 'a "responsible party" is not the party');
assert.ok(typeof checkGoals({ ...goodGoals, needs: 'Dangerous place.' }, { starting: true, heroes: [] }) !== 'string', 'needs read as meant');
assert.match(checkGoals({ ...goodGoals, goals: ['a', 'b', 'c', 'd'] }, { starting: true, heroes: [] }) as string, /1 to 3/, 'at most three');
assert.match(checkGoals({ ...goodGoals, shape: 'chore' }, { starting: true, heroes: [] }) as string, /"shape" must be one of/, 'a shape outside the list is sent back');
assert.match(checkGoals({ ...goodGoals, needs: 'a while' }, { starting: true, heroes: [] }) as string, /"needs" must be one of/, 'so is a size outside it');
assert.ok(typeof checkGoals({ shape: 'hunt', needs: 'a trail', goals: ['The beast\'s lair is known'] }, { starting: false, heroes: [] }) !== 'string', 'a questline under way: only the quest\'s own goals');
assert.match(checkGoals({ shape: 'hunt', needs: 'a trail', goals: ['The beast\'s lair is known'] }, { starting: true, heroes: [] }) as string, /questlineGoals|questlineName/, 'one just starting needs its own');
assert.match(checkGoals({ ...goodGoals, questlineGoals: ['The villagers feel safe again'] }, { starting: true, heroes: [] }) as string, /is a feeling/, 'a feeling can\'t be checked');
assert.deepStrictEqual(checkJudge({ goals: [{ n: 1, asked: true, checkable: true, settling: false }, { n: 2, asked: false, checkable: true, settling: false, why: 'their hope' }] }, ['A', 'B']), ['"B" goes beyond what was asked for (their hope) — the goals are the job itself, never what the one asking hopes follows.'], 'the judge\'s no is a gap with its reason');
assert.match(checkJudge({ goals: [] }, ['A']) as string, /all 1 goals/, 'the judge answers for every goal');
const tasked = checkGoals({ ...goodGoals, goals: [{ state: 'The bell hangs in the chapel tower again', task: 'Hang the bell in the chapel tower' }] }, { starting: true, heroes: [] });
assert.ok(typeof tasked !== 'string' && tasked.goals[0] === 'The bell hangs in the chapel tower again' && tasked.tasks[0] === 'Hang the bell in the chapel tower', 'the game measures the state; the party is shown the task');
assert.ok(typeof g !== 'string' && g.tasks[0] === g.goals[0], 'a goal written as a bare state is its own task');
const fixed = checkGoals({ shape: 'hunt', needs: 'a trail' }, { starting: false, heroes: [], fixed: ['The lair is known'] });
assert.ok(typeof fixed !== 'string' && fixed.goals[0] === 'The lair is known', 'goals the checker already wrote are kept');

// ── XP, the cap, the haggle ──
assert.strictEqual(questXp({ size: 'small', level: 1 }), 38, 'small at level 1: an eighth of 300');
assert.strictEqual(questXp({ size: 'medium', level: 3 }), 450, 'medium at level 3: a quarter of 1800');
assert.strictEqual(questXp({ size: 'large', level: 5 }), 3750, 'large at level 5: half of 7500');
assert.ok(questXp({ size: 'large', level: 20 }) > 0 && questXp({ size: 'large', level: 0 }) === 150, 'off the table both ways stays sane');
const purse = { offer: { denom: 'gold' as const, amount: 20 }, canPay: { denom: 'gold' as const, amount: 30 } };
assert.deepStrictEqual(capReward(purse, { denom: 'gold', amount: 25 }), { coin: { denom: 'gold', amount: 25 }, capped: false }, 'under the purse stands');
assert.deepStrictEqual(capReward(purse, { denom: 'gold', amount: 1000 }), { coin: { denom: 'gold', amount: 30 }, capped: true }, 'a thousand gold is what they have');
assert.deepStrictEqual(capReward(purse, { denom: 'platinum', amount: 5 }), { coin: { denom: 'platinum', amount: 3 }, capped: true }, 'capped in the asked coin when it fits whole');
assert.deepStrictEqual(capReward(purse, { denom: 'silver', amount: 400 }), { coin: { denom: 'silver', amount: 300 }, capped: true }, 'silver too');
const dc = haggleUpDc(purse.offer, purse.canPay);
assert.ok(dc >= 10 && dc <= 25, `talking them up has a fair DC (${dc})`);
assert.ok(haggleUpDc(purse.offer, { denom: 'gold', amount: 100 }) >= dc, 'a bigger ask is harder');

// ── What the narrator sees ──
const plan: QuestPlan = {
  questId: 'q', size: 'large', shape: 'mystery', twist: true, level: 3, town: 'thornby', giver: 'clerk', truth: (ok as { truth: string }).truth, hook: phases.hook, stakes: 'x', wants: 'Find the ledger.',
  offer: purse.offer, canPay: purse.canPay, site: { slug: 'the-weir', name: 'The Weir', brief: 'A flooded mill race.' }, villain: premise.villain as NonNullable<QuestPlan['villain']>,
  leads: phases.leads.map(({ inTown: _i, hint: _h, ...l }) => ({ ...l, kind: l.kind as 'trace' })), setback: phases.setback, resolution: phases.resolution, stage: 'investigation',
};
const line: Questline = { id: 'ql-q', name: 'The drowned rival', status: 'active', goals: [{ id: 'lg1', text: 'The drowning is answered for', status: 'open' }], questIds: ['q0', 'q'], source: 'generated', reward: { text: '20 gold', coin: purse.offer }, canPay: purse.canPay };
const goaled = quest({ goals: [{ id: 'g1', text: 'The ledger is found', status: 'open' }] });
const inv = planBlock(plan, goaled, line);
assert.ok(inv.includes('Pell the ferry boy') && inv.includes('[[RUMOR:') && inv.includes('DC ') && inv.includes('30 gold'), 'investigation: the leads, how to light a place, the haggle');
assert.ok(inv.includes('The ledger is found') && inv.includes('The drowning is answered for'), 'the quest\'s goals and its questline\'s');
assert.ok(inv.includes('[[QUEST_RESOLVE:q]]') && inv.includes('[[QUEST_FAIL:q|'), 'how it ends: done, or failed');
assert.ok(!inv.includes(plan.truth) && !inv.includes('DUNGEON_GEN'), 'investigation never shows the truth or the dungeon');
const climax = planBlock({ ...plan, stage: 'climax' }, goaled, line);
assert.ok(climax.includes('[[DUNGEON_GEN:The Weir:') && !climax.includes('Pell the ferry boy'), 'climax: the site and the way in, the leads gone');
assert.ok(!planBlock(plan, goaled, { ...line, reward: { text: '20 gold', coin: purse.offer, paid: true } }).includes('Reward'), 'no haggling over a paid reward');
assert.ok(planBlock({ ...plan, size: 'small', stage: 'resolution', leads: [] }, goaled, line).includes('Find the ledger.'), 'small: what they want');
assert.ok(!planBlock(plan, goaled, { ...line, questIds: ['q'] }).includes('Part of'), 'a one-quest questline is just its quest');

// ── The prompts stay general ──
const prompts = [
  premisePrompt({ quest: { name: 'N', description: 'D' }, giver: '', town: '', size: 'large', twist: true, level: 3, sites: [], payCapGp: 600, shape: 'hunt', goals: ['G'], questlineGoals: ['L'] }),
  phasesPrompt({ quest: { name: 'N', description: 'D' }, plan: { size: 'large', twist: true, truth: 'T', stakes: 'S', wants: 'W', site: { slug: 's', name: 'Site', brief: 'b' } }, townName: 'Town', known: [], goals: ['G'] }),
  goalsPrompt({ quest: { name: 'N', description: 'D' }, giver: '', town: '' }),
  goalsPrompt({ quest: { name: 'N', description: 'D' }, giver: '', town: '', questline: { name: 'L', goals: ['G'], quests: [] }, outline: ['O'] }),
  checkerPrompt({ questline: { name: 'L', goals: [{ id: 'lg1', text: 'G' }], quests: [] }, quest: { name: 'N', description: 'D', goals: [] }, ended: { failed: true, how: 'H' }, plan, strands: [], chat: '', atCap: false }),
];
for (const p of prompts) for (const banned of ['Rockwood', 'Gabriella', 'Eleen', 'Charlie', 'goblin', 'Kestrel', 'Quill', 'lighthouse', 'Odile']) assert.ok(!p.includes(banned), `a benchmark quest leaked into a prompt: ${banned}`);
assert.ok(prompts[0]!.includes('never more than 600 gp') && prompts[1]!.includes('At least two leads must lead the party to Site'), 'the engine\'s numbers reach the model');

console.log('quest plan selfcheck OK');
