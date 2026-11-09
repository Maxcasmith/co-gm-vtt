// Finish Him end to end on the spell fixture's real server: a boss at 0 HP freezes the fight into its finale, every reply
// is judged as story and moves the fatality meter — +1 to "How would you like to do this?", −1 (or the cap) to a comeback
// that flees or stands. The stub judge (providers/stub.ts) answers by shape: "kill him" overreaches, "?" asks, "crying"
// falls flat, anything else passes.
//   LLM_STUB=1 npx vitest run src/combat/finishHim.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { isRuneItem, type BossLoot, type EnemyStatBlock } from 'shared';
import { Creature } from '@/domain/creature.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { advanceTurn } from '@/combat/runtime/lifecycle.ts';
import { resolvePlayerAttack, trySpendAction } from '@/socketHandlers/combat.ts';
import { MIN_CAP, STEP, answerFinishHim, asks, canSpeak, heroKit, judgePrompt, markLost, overreaches, promptFor, whatsMissing, asYou, beatOrder, lootBonus, lootWeapon, promptedId, tierFor, withQuestion, dropRepeats, yeses, firstYes, judgeReply, weaponsOwned, dropBeforeItLands, readReply, spellsCast, type Cinematic } from '@/combat/finishHim.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { SLUG, aria, bootFixture, check, dungeon, fight, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';
import { applyEffects } from '@/effects.ts';

function bossFight(extra: Partial<EnemyStatBlock>, minion = false) {
  const f = fight({ z1: { gx: 3, gy: 5 }, ...(minion ? { z2: { gx: 6, gy: 5 } } : {}) }, true);
  const p = f.z.z1!;
  p.creature = Creature.from({ ...p.creature!.toStatBlock(), name: 'The Pale Count', isBoss: true, role: 'Boss', ...extra });
  return f;
}
const said: string[] = [];
const allSaid: { text: string; senderName: string }[] = [];
const updates: { id: string; effects: string[] }[] = [];
const meters: { active: boolean; meter: number }[] = [];
let thinking = 0;
/** Waits for the beat being written to post, then returns the cinematic's state. */
const settle = async (f: ReturnType<typeof fight>) => { for (let i = 0; i < 40 && f.enc.cinematic?.busy; i++) await sleep(50); await sleep(100); return f.enc.cinematic; };
/** The asked PC answers, and the beat it brings is waited on. */
const reply = async (f: ReturnType<typeof fight>, line: string) => { await answerFinishHim(SLUG, f.enc, promptedId(f.enc.cinematic!)!, line); return settle(f); };
const rapier: BossLoot = { name: 'Tithe-Drinker', base: 'Rapier', damage: '1d8', damageType: 'piercing', range: 5, properties: ['finesse', 'martial'], description: 'A long black blade.', extras: ['Once per day, cast Misty Step.'], found: 'In the ashes you find his rapier.' };

describe('Finish Him', () => {
  beforeAll(async () => {
    await bootFixture('finish-him');
    aria.on('chat:message', (m: { text: string; senderName: string }) => { allSaid.push(m); if (m.senderName === 'Virtual DM') said.push(m.text); });
    aria.on('creature:update', (u: { id: string; effects: string[] }) => updates.push(u));
    aria.on('combat:cinematic', (m: { active: boolean; meter: number }) => meters.push(m));
    aria.on('dm:thinking', (on: boolean) => { if (on) thinking++; });
  });
  afterAll(shutdownFixture);

  check('rotation, meter steps and the game\'s own questions', async () => {
    assert.deepStrictEqual(beatOrder(['a', 'b', 'c'], 'b'), ['b', 'c', 'a']);
    const s = (n: number, overreach = false) => tierFor({ question: false, overreach, missing: [], playsAlong: n, facesDanger: n, acts: true, grounded: n, addsToStory: n, style: n });
    assert.deepStrictEqual([s(7), s(4), s(3), s(10, true)], ['strong', 'weak', 'miss', 'miss'], '7+ strong, 4+ weak; overreach always misses');
    assert.strictEqual(tierFor({ question: false, overreach: false, missing: [], playsAlong: 8, facesDanger: 2, acts: true, grounded: 10, addsToStory: 8, style: 8 }), 'miss', 'no act on the danger, no move');
    assert.strictEqual(tierFor({ question: false, overreach: false, missing: [], playsAlong: 9, facesDanger: 9, acts: false, grounded: 9, addsToStory: 9, style: 9 }), 'miss', 'not acting at all misses, whatever else scored');
    assert.deepStrictEqual([firstYes('nyyyyyyyyy'), firstYes('y n n'), firstYes([false, true]), firstYes(undefined)], [false, true, false, true], 'the first answer, benefit of the doubt when unreadable');
    assert.deepStrictEqual(spellsCast('I duck low and cast lightning bolt down the corridor'), ['Lightning Bolt'], 'a cast spell is read off the text, named as the catalogue does');
    assert.deepStrictEqual(spellsCast('I unleash a Shocking-Grasp into his ribs'), ['Shocking Grasp'], 'hyphens and a filler word between');
    assert.deepStrictEqual(['I jump onto the table and swing', 'I raise my magic weapon high', 'I shield my eyes from the light'].map(spellsCast), [[], [], []], 'spell names without a casting verb are just words');
    assert.deepStrictEqual(weaponsOwned('I draw my old war axe and hack at its tail, then my dagger'), ['axe', 'dagger'], 'weapons called their own');
    assert.deepStrictEqual(weaponsOwned('I wrench the spear from his grip and drive it into my enemy'), [], "someone else's weapon is the scene's");
    assert.strictEqual(dropBeforeItLands('Its tail lashes across your thigh, splitting the skin before it can reach you.'), 'Its tail lashes across your thigh, splitting the skin.', 'the tacked-on "before it lands" goes');
    assert.strictEqual(dropBeforeItLands('Its jaws gape wide, a heartbeat before they close!'), 'Its jaws gape wide, a heartbeat before they close!', 'other "before" lines stay');
    assert.strictEqual(withQuestion('Old Mother Bramble: "You first." Its roots coil.', { bossName: 'Old Mother Bramble', history: [] } as unknown as Cinematic, { kind: 'kill', from: { name: 'Gia' }, said: '', fightGoesOn: false } as never), '"You first." Its roots coil.', "a many-word boss name echoed as a speaker label goes");
    assert.strictEqual(withQuestion('Grey Warden: "Kneel." Its axe rises.', { bossName: 'The Grey Warden', history: [] } as unknown as Cinematic, { kind: 'kill', from: { name: 'Gia' }, said: '', fightGoesOn: false } as never), '"Kneel." Its axe rises.', 'with or without its "The"');
    const says = (word: string) => ({ complete: async () => word });
    assert.deepStrictEqual(await Promise.all([readReply(says('Nothing.'), 'I sit down', 'y'), readReply(says('move'), 'I kick it', 'y'), readReply(says('question'), 'Where is it', 'y'), readReply(says('move or nothing'), 'x', 'y'), readReply(says('nothing'), 'Where is it?', 'y')]),
      ['nothing', 'move', 'question', 'move', 'question'], 'one word read; unclear is a move; a "?" is always a question');
    assert.deepStrictEqual([yeses('yynnyyynny'), yeses([true, false, true, true, true, true, true, true, true, true]), yeses('y n y n y'), yeses(undefined)], [6, 9, 6, 5], 'yeses counted, out of ten');
    for (const kill of ['I kill him', 'I stab him through the heart and he dies', 'I cut his head off', 'I behead the Count', 'I finish him off']) assert.ok(overreaches(kill), kill);
    const stats = { str: 10, dex: 10, con: 10, int: 13, wis: 10, cha: 10 };
    assert.deepStrictEqual([canSpeak({ stats, creatureType: 'Undead' }), canSpeak({ stats, creatureType: 'Beast' }), canSpeak({ stats: { ...stats, int: 3 }, creatureType: 'Monstrosity' })], [true, false, false], 'the Count talks; a beast or a dim brute doesn\'t');
    assert.deepStrictEqual(['His actual shadow or is that just a metaphor?', 'Is he holding my arm?"', 'I strike — does it land?', 'I kick him!'].map(asks), [true, true, true, false]);
    for (const maim of ['I cut off his hand', 'I take his arm off at the elbow', 'I stab him in the gut', 'I deadlift the brazier onto him']) assert.ok(!overreaches(maim), maim);
    assert.strictEqual(asYou('I put both hands on my sword and say "I will end you!" I\'m done.'), 'you put both hands on your sword and say "I will end you!" you\'re done.');
    const c = { bossName: 'X', history: [] } as unknown as Cinematic;
    const to = { name: 'Bram' } as never;
    assert.strictEqual(withQuestion('DM: It howls. What will you do?', c, { kind: 'success', from: to, said: '', to }), 'It howls. Bram, what do you do?');
    assert.strictEqual(withQuestion('It falls. "Is this the end?"', c, { kind: 'finale', from: to, said: '', to }), 'It falls. Bram, how would you like to do this?');
    assert.strictEqual(withQuestion('', c, { kind: 'kill', from: to, said: '', fightGoesOn: false }), 'X is no more.');
    assert.strictEqual(withQuestion('Its fist has you pinned to its chest.', c, { kind: 'answer', from: to, said: 'Is it holding me?' }), 'Its fist has you pinned to its chest.', 'an answer hands the moment back with no prompt line');
    assert.strictEqual(withQuestion('"You stagger back, bleeding."', c, { kind: 'success', from: to, said: '', to }), 'You stagger back, bleeding. Bram, what do you do?');
    // A copied sentence goes; a new one that only shares a name stays.
    const last = '"You will never see the dawn again," it hisses, voice like a funeral march. A bench splinters toward you.';
    assert.strictEqual(dropRepeats('"You will never see the dawn again," it hisses, voice like a funeral march. Your blade opens his chest and the Count staggers into the crate.', last), 'Your blade opens his chest and the Count staggers into the crate.');
  });

  check('what the judge sees: the hero\'s spells and gear, earlier replies that change what is in hand, and the fail beat carries its reason', async () => {
    const f = bossFight({});
    const kit = await heroKit(SLUG, f.aria);
    assert.ok(kit.spells.includes('Fire Bolt') && kit.spells.includes('Shield'), 'her known spells, off her sheet');
    assert.ok(kit.gear.includes('Longsword (equipped)'), `what she holds is marked: ${kit.gear.join(', ')}`);
    const c = { bossName: 'The Pale Count' } as Cinematic;
    const asked = judgePrompt(c, kit, 'With my free hand I cast Fire Bolt', 'He has you by the throat.', ['Gia: I drop my sword']);
    for (const seen of ['Fire Bolt', 'Longsword (lost earlier', 'Gia: I drop my sword', 'the latest reply wins', 'He has you by the throat.', 'With my free hand I cast Fire Bolt', 'style:'])
      assert.ok(asked.includes(seen), `the judge is shown: ${seen}`);
    assert.ok(!judgePrompt(c, kit, 'x', 'y').includes("party's earlier replies in this finale"), 'no earlier replies, no section for them');
    assert.deepStrictEqual(markLost(['Longsword (equipped)', 'Shield', 'Potion of Healing'], ['Gia: I drop my sword and let it clatter away', 'Gia: I hurl my shield across the hall']),
      ['Longsword (lost earlier — gone unless they get it back)', 'Shield (lost earlier — gone unless they get it back)', 'Potion of Healing'], 'what an earlier reply threw or dropped is marked gone');
    assert.deepStrictEqual(markLost(['Shield'], ['Gia: I raise my shield']), ['Shield'], 'merely using it keeps it');
    // What she doesn't have, the engine's check on what the judge says a reply uses.
    const gia = { name: 'Gia', spells: ['Light', 'Burning Hands', 'Shield'], gear: ['Longsword (equipped)', 'Shield', 'Scroll of Protection from Undead'] };
    const missing = (uses: { thing: string; kind: 'spell' | 'item' | 'creature' | 'body' | 'scene' }[], earlier: string[] = []) => whatsMissing(uses, gia, earlier);
    assert.deepStrictEqual(missing([{ thing: 'my sword', kind: 'item' }, { thing: 'shield', kind: 'item' }, { thing: 'scroll', kind: 'item' }, { thing: 'blade', kind: 'item' }]), [], 'her gear, by any of its names');
    assert.deepStrictEqual(missing([{ thing: 'light cantrip', kind: 'spell' }, { thing: 'Burning Hands', kind: 'item' }, { thing: 'knee', kind: 'body' }, { thing: 'brazier', kind: 'scene' }]), [], 'her spells (even tagged as items), her body, the room');
    assert.deepStrictEqual(missing([{ thing: 'Protection from Undead', kind: 'spell' }, { thing: 'Scroll of Protection from Undead', kind: 'spell' }]), [], 'a spell off a scroll she carries');
    assert.deepStrictEqual(missing([{ thing: 'crossbow', kind: 'item' }, { thing: 'Fireball', kind: 'spell' }, { thing: 'wolf', kind: 'creature' }]), ['crossbow', 'Fireball', 'wolf'], 'what she has not got');
    assert.deepStrictEqual(missing([{ thing: 'shield', kind: 'item' }], ['Gia: I hurl my shield at the bats']), ['shield'], 'thrown is gone — not rescued by the Shield spell');
    const broken = { complete: async () => { throw new Error('down'); } };
    assert.deepStrictEqual((await judgeReply(broken, c, gia, 'I cast Lightning Bolt down his throat', 'y')).missing, ['Lightning Bolt'], 'a failed judge call still misses a spell she does not know');
    assert.deepStrictEqual((await judgeReply({ complete: async () => JSON.stringify({ uses: [], facesDanger: 'yyyyyyyyyy' }) }, c, gia, 'I cast Lightning Bolt down his throat', 'y')).missing, ['Lightning Bolt'], 'a spell the judge left out of uses is read off the reply');
    // A real finale: the sword dropped, the shield only ground free, then the sword taken back.
    const dropped = ['Gia: I drop my sword to the floor, grind my shield out of his teeth and with my free hand I cast burning hands'];
    assert.deepStrictEqual(markLost(gia.gear, dropped), ['Longsword (lost earlier — gone unless they get it back)', 'Shield', 'Scroll of Protection from Undead'], 'only what the verb acts on is gone');
    assert.deepStrictEqual(missing([{ thing: 'sword', kind: 'item' }], [...dropped, 'Gia: I sweep kick, then I run for my sword']), [], 'running for it gets it back');
    assert.deepStrictEqual(whatsMissing([{ thing: 'green flame blade', kind: 'spell' }], { ...gia, spells: ['Green-Flame Blade'] }, []), [], 'hyphens in spell names do not matter');
    const cin = { bossName: 'The Pale Count', appearance: 'a vampire', history: [], dangers: [], attempts: 2, speaks: true } as unknown as Cinematic;
    const fail = await promptFor(SLUG, cin, { kind: 'fail', from: f.aria, said: 'I cast Light to blind him', to: f.aria, why: 'Light only lights; it cannot blind.' });
    assert.ok(fail.includes('Light only lights; it cannot blind.') && fail.includes('MUST show'), 'a failed move is shown falling short, for the judge\'s reason');
    assert.ok(fail.includes('speaks to them') && fail.includes('furious'), 'a boss that talks speaks, and its desperation climbs with the replies');
    const beast = await promptFor(SLUG, { ...cin, speaks: false, attempts: 0 } as Cinematic, { kind: 'open', to: f.aria });
    assert.ok(beast.includes('cannot speak') && beast.includes('still sure of its victory'));
    f.teardown();
  });

  check('playing along fills the meter: five good replies, then the killer\'s "How would you like to do this?" and victory', async () => {
    const f = bossFight({ loot: rapier });
    said.length = 0; updates.length = 0; meters.length = 0; thinking = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Bex') });
    let c = await settle(f);
    assert.ok(c, 'the finale holds the fight');
    assert.ok(f.enc.turnOrder.some(p => p.id === 'z1'), 'its death is held back until the finale ends it');
    assert.ok(updates.every(u => !u.effects.includes('Dead')), 'no skull yet');
    assert.strictEqual(trySpendAction(SLUG, idOf('Aria'), 'action'), false, 'no actions while frozen');
    advanceTurn(SLUG, f.enc);
    assert.ok(c!.advancePending, 'a turn ending now is held');
    assert.strictEqual(c!.cap, MIN_CAP);
    assert.deepStrictEqual(c!.order, [idOf('Bex'), idOf('Aria')], 'Bex landed the blow, so Bex goes first');
    assert.match(said.at(-1)!, /Bex, what do you do\?$/);
    assert.ok(thinking >= 1, 'the DM is shown typing');
    assert.strictEqual(await answerFinishHim(SLUG, f.enc, idOf('Aria'), 'I cut in!'), false, "not Aria's turn");
    for (let i = 0; i < 5; i++) c = await reply(f, `I drive him back with blow ${i + 1}`);
    assert.strictEqual(c!.meter, 1);
    assert.strictEqual(c!.stage, 'kill');
    assert.match(said.at(-1)!, /Bex, how would you like to do this\?$/, 'the killer gets the last word');
    assert.deepStrictEqual(meters.filter(m => m.active).map(m => m.meter).filter((m, i, a) => m !== a[i - 1]), [0, 0.2, 0.4, 0.6, 0.8, 1], 'the meter climbs on the clients');
    await answerFinishHim(SLUG, f.enc, idOf('Bex'), 'I drive the stake home.');
    await sleep(800);
    assert.ok(f.enc.ended, 'won on the answer');
    assert.ok(updates.at(-1)!.effects.includes('Dead'), 'the skull once it closes');
    assert.strictEqual(meters.at(-1)!.active, false);
    // Nothing handed over at the kill: the weapon waits on the body, hidden, for a search.
    assert.ok(!(await getCharacter(SLUG, idOf('Bex')))!.inventory?.some(i => i.name === 'Tithe-Drinker'), 'nothing appears at the kill');
    assert.ok(!allSaid.some(m => /Tithe-Drinker/.test(m.text)), 'and nothing is said of it');
    const remains = dungeon.entities.find(e => e.type === 'loot' && e.prepared?.some(i => i.name === 'Tithe-Drinker'));
    assert.ok(remains && !remains.discovered && remains.contents?.[0]?.startsWith('Tithe-Drinker ('), 'left on the body, its line telling the DM what it is');
    // Searched and taken: the pickup — named as the item formatter might — is the built weapon, bonus and all.
    remains!.discovered = true;
    await applyEffects(SLUG, [{ type: 'inventory_add', player: 'Bex', items: [{ id: 'guess', type: 'item', name: 'Tithe Drinker', description: '', quantity: 1 }] }], ['Bex']);
    const won = (await getCharacter(SLUG, idOf('Bex')))!.inventory?.find(i => i.name === 'Tithe-Drinker') as { attackBonus?: number } | undefined;
    assert.ok(won && (won.attackBonus ?? 0) > 0, 'the killer takes the built weapon');
    assert.ok(!remains!.prepared!.some(i => i.name === 'Tithe-Drinker'), 'and it is gone from the body');
    // The rune every boss carries (awardBossLoot) stays on the body for its own pickup.
    assert.deepStrictEqual(remains!.prepared!.map(i => isRuneItem(i)), [true], 'only its rune is left');
    dungeon.entities.splice(dungeon.entities.indexOf(remains!), 1);
    f.teardown();
  });

  check('a question takes no attempt; a flat reply or a kill too soon lets the danger land, never below 1 HP', async () => {
    const f = bossFight({});
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    let c = await settle(f);
    c = await reply(f, 'What can I see around me?');
    assert.deepStrictEqual([c!.attempts, c!.meter, promptedId(c!)], [0, 0, idOf('Aria')], 'a question is answered and handed back');
    f.aria.currentHp = 2;
    c = await reply(f, 'I roll around on the floor crying');
    assert.deepStrictEqual([c!.attempts, c!.meter], [1, -0.2]);
    assert.strictEqual(f.aria.currentHp, 1, 'hurt, but never below 1 HP');
    assert.strictEqual(promptedId(c!), idOf('Bex'), 'the rotation moves on');
    c = await reply(f, 'I kill him');
    assert.deepStrictEqual([c!.meter, c!.stage], [-0.4, 'beats'], 'turned aside — no instant kill');
    f.aria.currentHp = 2;
    c = await reply(f, 'I barely shove him off');
    assert.deepStrictEqual([c!.meter, f.aria.currentHp], [-0.2, 1], 'a weak hit climbs, at a cost');
    f.teardown();
  });

  check('the cap at 0 or below: the comeback hurts everyone (never below 1 HP), then a last stand — and its next fall goes straight to the kill', async () => {
    const f = bossFight({ temperament: { bargaining: 0, bravery: 0.5, faith: 0, greed: 0, pride: 0, suspicion: 0 } });
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    const c = await settle(f);
    c!.attempts = c!.cap - 1; c!.meter = -0.8;
    f.aria.currentHp = 3; f.bex!.currentHp = 3;
    await withDice(0.01, () => reply(f, 'I swing wildly at him'));
    await sleep(300);
    assert.strictEqual(f.enc.cinematic, undefined, 'over');
    assert.deepStrictEqual([f.aria.currentHp >= 1, f.bex!.currentHp >= 1], [true, true]);
    const boss = f.z.z1!.creature!;
    assert.deepStrictEqual([boss.isDead(), boss.currentHp, boss.lastStand], [false, 25, true], 'up again with a quarter of its HP');
    assert.ok(!f.enc.ended, 'the fight goes on');
    assert.strictEqual(trySpendAction(SLUG, idOf('Aria'), 'action'), true, 'actions are back');
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    const again = await settle(f);
    assert.strictEqual(again!.stage, 'kill', 'no second finale');
    assert.match(said.at(-1)!, /Aria, how would you like to do this\?$/);
    f.teardown();
  });

  check('the comeback with no nerve: it flees the fight — no loot, and the fight is won', async () => {
    const f = bossFight({ loot: rapier, temperament: { bargaining: 0, bravery: 0.5, faith: 0, greed: 0, pride: 0, suspicion: 0 } });
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    const c = await settle(f);
    c!.attempts = c!.cap - 1; c!.meter = -0.8;
    await withDice(0.99, () => reply(f, 'I swing wildly at him'));
    await sleep(500);
    assert.ok(f.enc.yielded.some(y => y.statBlock.id === 'z1' && y.how === 'fled'), 'it got away');
    assert.ok(f.enc.ended, 'nothing left to fight');
    assert.ok(!f.enc.bossLoot.length, 'its weapon went with it');
    f.teardown();
  });

  check('+1 with a minion still up: the kill all the same, then the fight carries on', async () => {
    const f = bossFight({}, true);
    f.z.z2!.creature = Creature.from({ ...f.z.z2!.creature!.toStatBlock(), temperament: { bargaining: 0, bravery: 1, faith: 1, greed: 0, pride: 1, suspicion: 1 } });
    said.length = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Aria') });
    let c = await settle(f);
    for (let i = 0; i < 5; i++) c = await reply(f, `blow ${i + 1}`);
    assert.match(said.at(-1)!, /how would you like to do this\?$/);
    await answerFinishHim(SLUG, f.enc, idOf('Aria'), 'I end it.');
    await sleep(300);
    assert.strictEqual(f.enc.cinematic, undefined);
    assert.ok(!f.enc.ended, 'the minion still fights');
    assert.ok(!f.enc.turnOrder.some(p => p.id === 'z1'), 'the boss is dead and gone now');
    f.teardown();
  });

  check('a downed PC sits it out; with nobody standing there is no finale; an ordinary creature just dies', async () => {
    const f = bossFight({});
    f.bex!.currentHp = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000, { sourceId: idOf('Bex') });
    const c = await settle(f);
    assert.deepStrictEqual(c!.order, [idOf('Aria')]);
    f.teardown();
    const g = bossFight({});
    g.aria.currentHp = 0; g.bex!.currentHp = 0;
    await applyDamageToCreature(SLUG, 'z1', 1000);
    assert.strictEqual(g.enc.cinematic, undefined);
    g.teardown();
    const h = fight({ z1: { gx: 3, gy: 5 } });
    await applyDamageToCreature(SLUG, 'z1', 1000);
    assert.strictEqual(h.enc.cinematic, undefined);
    h.teardown();
  });

  check('boss loot: +N by CR, a real weapon, and its +1 adds to damage as well as the attack', async () => {
    assert.deepStrictEqual([lootBonus(3), lootBonus(8), lootBonus(9), lootBonus(16)], [1, 1, 2, 3]);
    const w = lootWeapon(rapier, 3, 'abc');
    assert.deepStrictEqual([w.type, w.attackBonus, w.damage, w.isFinesse, w.range], ['weapon', 1, '1d8', true, 5]);
    assert.match(w.description, /^\+1 rapier\. A long black blade\. Once per day, cast Misty Step\.$/);
    const g = fight({ z1: { gx: 3, gy: 5 } });
    const swings: { damageStatBonus?: number }[] = [];
    aria.on('combat:attack:result', (r: { damageStatBonus?: number }) => swings.push(r));
    const loot = lootWeapon(rapier, 3, 'x');
    // The server only swings a held weapon.
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), loot], equipment: { ...c.equipment, mainHand: loot.id } }));
    await withDice(0.6, () => resolvePlayerAttack(SLUG, { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: loot }));
    await sleep(300);
    assert.strictEqual(swings.at(-1)?.damageStatBonus, 1, 'Aria has DEX/STR +0 in the fixture, so the flat bonus is the +1');
    g.teardown();
  });
});
