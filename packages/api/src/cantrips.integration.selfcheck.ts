// End-to-end check for spells cast over real sockets into a real in-process fight, no LLM:
// the evocation cantrip engine work (turn restrictions, speed, attack modes, light, range,
// target filtering) plus the Sleep bug that started it — a Sleep'd zombie still moved and acted.
//   LLM_STUB=1 npx tsx src/cantrips.integration.selfcheck.ts   (from packages/api)
// Dice are pinned (Math.random) so saves and attacks are deterministic. Writes a throwaway
// campaign and deletes it afterwards, pass or fail.
import assert from 'node:assert';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { AttackResult, Character, Dungeon, Spell } from 'shared';
import { Longsword } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import { deleteCampaign, writeCharacter, updateCharacter } from './storage.ts';
import { setTrackLocations } from './partyGroups.ts';
import { httpServer, activeSessions, registerDungeon, registerFight, unregisterFight, getStateEngine, stateEngines, fightsIn } from './state.ts';
import { registerSocketHandlers } from './socketHandlers/index.ts';
import { issueToken } from './characterAuth.ts';
import { findSpell } from './routes/spells.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from './domain/encounter.ts';
import { Creature } from './domain/creature.ts';
import { runEnemyAI } from './combat/runtime/ai.ts';
import { effectiveSpeedFor } from './combat/runtime/statusEffects.ts';
import { checkMovementTriggers } from './combat/runtime/movement.ts';
import { tickBurningObjects } from './combat/runtime/objects.ts';
import { applyCondition } from './combat/runtime/statusEffects.ts';
import { applyHealingToCreature } from './combat/runtime/damage.ts';
import { resolveCreatureAttack } from './combat/runtime/ai.ts';
import { getCharacter } from './storage.ts';
import { rollSavingThrow, rollSkillCheck } from './combat/runtime/rolls.ts';
import { triggerHazardsAtTurnEnd } from './combat/runtime/hazards.ts';
import { breakConcentration } from './combat/runtime/concentration.ts';
import { applyDamageToCreature } from './combat/runtime/damage.ts';
import { charmerIds } from './combat/runtime/statusEffects.ts';
import { toClientDungeon } from './dungeon/index.ts';
import { autoStandUp } from './combat/runtime/prone.ts';
import { spellRangeFeet, IMBUED_PREFIX } from 'shared';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-cantrips__';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const idOf = (n: string) => `fixture-${n.toLowerCase()}`;
const stats = { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 };
const weak = { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 };

const sword = { ...new Longsword(), id: 'longsword' };
const focus = { id: 'focus', name: 'Arcane Focus', quantity: 1, cost: 10, weight: 1, spellcastingFocus: true };
function character(name: string): Character {
  return {
    id: idOf(name), campaignId: SLUG, name, species: 'Human', background: 'Sage', class: 'Wizard', level: 5, proficiencyBonus: 3,
    stats, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(),
    currentHp: 40, maxHp: 40, xp: 0, inventory: [focus, sword], equipment: { mainHand: 'longsword' },
    spells: ['Create Bonfire', 'Infestation', 'Sword Burst', 'Dancing Lights', 'Mage Hand', 'Friends', 'Mind Sliver', 'Vicious Mockery', 'Guidance', 'True Strike', 'Minor Illusion', 'Produce Flame', 'Charm Person', 'Primal Savagery', 'Gust', 'Thorn Whip', 'Shillelagh', 'Magic Stone', 'Mold Earth', 'Control Flames', 'Prestidigitation', 'Blade Ward', 'Resistance', 'Chill Touch', 'Poison Spray', 'Sapping Sting', 'Spare the Dying', 'Toll the Dead', 'Thunderclap', 'Shocking Grasp', 'Eldritch Blast', 'Acid Splash', 'Sacred Flame', 'Fire Bolt', 'Word of Radiance', 'Lightning Lure', 'Sleep', 'Ray of Frost', 'Frostbite', 'Booming Blade', 'Green-Flame Blade'],
  } as unknown as Character;
}

const W = 14, H = 10;
const dungeon: Dungeon = {
  id: 'cantrip-hall', name: 'Hall', width: W, height: H,
  cells: Array.from({ length: H }, () => new Array(W).fill(1)), rooms: [], entities: [],
} as unknown as Dungeon;

/** Math.random pinned for the duration of fn: 0 → every d20 is 1 / every die is 1; 0.999 → every die is its max. */
async function withDice<T>(value: number, fn: () => Promise<T>): Promise<T> {
  const real = Math.random;
  Math.random = () => value;
  try { return await fn(); } finally { Math.random = real; }
}

const results: { name: string; ok: boolean; err?: string }[] = [];
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  try { await fn(); results.push({ name, ok: true }); console.info(`  ✔ ${name}`); }
  catch (err) {
    results.push({ name, ok: false, err: (err as Error).message }); console.info(`  ✘ ${name}\n      ${(err as Error).message}`);
    // A failed check never reached its teardown: drop its fight so it can't poison the next one.
    for (const f of fightsIn(SLUG)) { f.ended = true; unregisterFight(SLUG, f); }
    stateEngines.delete(SLUG);
  }
}

let aria: Socket;
const swings: AttackResult[] = [];
const swingsSpell: unknown[] = [];
const spellOf = (name: string): Spell => {
  const s = findSpell(name);
  assert.ok(s, `${name} exists`);
  return s;
};

/** A fresh fight: Aria (and ally Bex) vs the given zombies. Positions are cells. */
function fight(zombies: Record<string, { gx: number; gy: number }>, withAlly = false, sizes: Record<string, string> = {}, extra: { allies?: string[]; types?: Record<string, string> } = {}) {
  const enc = new Encounter(SLUG);
  enc.arenaId = dungeon.id;
  const players = enc.team(PLAYERS_TEAM_ID, 'Players');
  const foes = enc.team('foes', 'Foes');
  const mk = (n: string) => new Participant({ id: idOf(n), name: n, initiative: 20, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 40, maxHp: 40 });
  const a = mk('Aria'); players.addParticipant(a); enc.addToTurnOrder(a);
  let bex: Participant | undefined;
  if (withAlly) { bex = mk('Bex'); players.addParticipant(bex); enc.addToTurnOrder(bex); }
  const parts: Record<string, Participant> = {};
  for (const id of Object.keys(zombies)) {
    const creature = Creature.from({ id, name: id, cr: 1, hp: 100, ac: 8, speed: 30, stats: weak, attacks: [{ name: 'Slam', bonus: 20, damage: '1d4' }], ...(sizes[id] ? { size: sizes[id] } : {}), ...(extra.types?.[id] ? { creatureType: extra.types[id] } : {}) } as never);
    const isAlly = extra.allies?.includes(id);
    const p = new Participant({ id, name: id, initiative: 1, isPlayer: false, teamId: isAlly ? PLAYERS_TEAM_ID : 'foes', creature });
    (isAlly ? players : foes).addParticipant(p); enc.addToTurnOrder(p); parts[id] = p;
  }
  registerFight(SLUG, enc);
  dungeon.positions = { Aria: { gx: 2, gy: 5 }, ...(withAlly ? { Bex: { gx: 2, gy: 6 } } : {}), ...zombies };
  dungeon.lightSources = {};
  return { enc, aria: a, bex, z: parts, teardown: () => { enc.ended = true; unregisterFight(SLUG, enc); stateEngines.delete(SLUG); } };
}

const cast = async (spell: string, targetIds: string[], extra: Record<string, unknown> = {}) => {
  const s = spellOf(spell);
  aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: s, slotLevel: s.level, targetIds, ...extra });
  await sleep(1500);
};

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  for (const n of ['Aria', 'Bex']) await writeCharacter(SLUG, idOf(n), character(n));
  dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
  registerDungeon(SLUG, dungeon);
  await setTrackLocations(SLUG, null, dungeon.id);
  activeSessions.set(SLUG, 'fixture-session');

  registerSocketHandlers();
  await new Promise<void>(r => httpServer.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  const { token, fields } = issueToken({}, 'x');
  await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, ...fields }));
  aria = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, characterId: idOf('Aria'), token } });
  aria.on('combat:attack:result', (r: AttackResult) => swings.push(r));
  aria.on('combat:spell:attack:result', (r: unknown) => swingsSpell.push(r));
  await new Promise<void>(r => aria.on('connect', () => r()));
  await sleep(300);

  console.info('\nEvocation cantrips, over sockets');

  await check('Word of Radiance: hits the enemy in the emanation, leaves the ally alone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }, true);
    await withDice(0, () => cast('Word of Radiance', ['z1', idOf('Bex')]));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'the zombie should have failed its Con save and taken radiant damage');
    assert.strictEqual(f.bex!.currentHp, 40, 'the ally must not be hit — "creatures of your choice"');
    f.teardown();
  });

  await check('Lightning Lure: a Self spell reaches 15ft, pulls 10ft and damages the target now within 5ft', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Lightning Lure', ['z1']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 3, gy: 5 }, 'pulled 10ft toward Aria');
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'within 5ft after the pull, so it takes the lightning damage');
    f.teardown();
  });

  await check('Lightning Lure: blocked pull — target stays 15ft out and takes no damage', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0, () => cast('Lightning Lure', ['z1']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 });
    assert.strictEqual(f.z.z1!.creature!.currentHp, 100);
    f.teardown();
  });

  await check('Sleep: the target is Incapacitated, loses its turn, and does not move or attack', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await withDice(0, () => cast('Sleep', ['z1'], { originGx: 8, originGy: 5 }));
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Incapacitated'), 'Incapacitated applied');
    assert.strictEqual(f.z.z1!.actionsRemaining, 0, 'no actions');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 0, 'Speed 0');
    f.z.z1!.refillResources();
    await runEnemyAI(SLUG, f.z.z1!);
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 8, gy: 5 }, 'a Sleep\'d zombie must not walk');
    assert.strictEqual(f.aria.currentHp, 40, 'nor attack');
    f.teardown();
  });

  await check('Ray of Frost: a hit slows the target by 10ft', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0.999, async () => {
      aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Ray of Frost'), slotLevel: 0, targetIds: ['z1'] });
      await sleep(1500);
    });
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'hit');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 20);
    f.teardown();
  });

  await check('Frostbite: a failed save leaves the target with disadvantage on its next weapon attack', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Frostbite', ['z1']));
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'grantDisadvantageSelfWeapon'), 'a weapon-attacks-only hook');
    assert.ok(!engine.hasHookOwnedBy('z1', 'grantDisadvantageSelf'), 'not the any-attack kind Vicious Mockery uses');
    // And it bites: the zombie's next weapon swing is rolled with Disadvantage.
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage');
    f.teardown();
  });

  /** A weapon swing that carries a cantrip — what the client sends for Booming Blade / Green-Flame Blade. */
  const bladeSwing = async (spell: string, targetId: string) => {
    aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon: sword, bonusSpell: spellOf(spell), actionType: 'action' });
    await sleep(1500);
    return swings[swings.length - 1]!;
  };
  const setLevel = (level: number) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, level, proficiencyBonus: level >= 5 ? 3 : 2 }));

  await check('Booming Blade: the swing is the spell\'s Action (no bonus action), and at level 1 adds no thunder damage', async () => {
    await setLevel(1);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const before = f.z.z1!.creature!.currentHp;
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.ok(f.z.z1!.creature!.currentHp < before, 'the weapon hit');
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'a cantrip swing must not also cost the bonus action');
    assert.ok(!swings.at(-1)!.bonusSpellName, 'level 1 has no extra on-hit thunder damage');
    f.teardown();
  });

  await check('Booming Blade (level 5): extra thunder on the hit, and the target is sheathed — moving costs it 2d8', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    const hit = swings.at(-1)!;
    assert.strictEqual(hit.bonusSpellName, 'Booming Blade');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'movementDamage'), 'the sheath is registered on the target');
    const hp = f.z.z1!.creature!.currentHp;
    await withDice(0.5, () => checkMovementTriggers(SLUG, 'z1', 3, 5, 5, 5));
    assert.ok(f.z.z1!.creature!.currentHp < hp, 'it took thunder damage for moving 10ft');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy('z1', 'movementDamage'), 'and the spell ends');
    f.teardown();
  });

  await check('Green-Flame Blade (level 5): fire leaps to a second creature for 1d8 + spellcasting modifier', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0.999, () => bladeSwing('Green-Flame Blade', 'z1'));
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100 - (8 + 3), 'max d8 (8) + Int modifier (3), no attack roll');
    f.teardown();
  });

  await check('Green-Flame Blade (level 1): the leap is the modifier alone', async () => {
    await setLevel(1);
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0.999, () => bladeSwing('Green-Flame Blade', 'z1'));
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100 - 3);
    f.teardown();
  });

  // Cover, 2024 PHB. A wall column at x=4 with a gap only at y=5 shelters whoever stands behind it.
  const withWall = (cells: [number, number][]) => { for (const [x, y] of cells) dungeon.cells[y]![x] = 0; };
  const clearWall = (cells: [number, number][]) => { for (const [x, y] of cells) dungeon.cells[y]![x] = 1; };

  await check('Cover: a creature in the way gives Half Cover (+2 AC) to a weapon attack', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z2')); // d20 = 11 + 0 attack bonus: AC 8 + 2 = 10 still hit
    assert.strictEqual(swings.at(-1)!.ac, 10, 'AC 8 + Half Cover');
    assert.strictEqual(swings.at(-1)!.cover, 'half', 'the result card says why, for the combat log');
    f.teardown();
  });

  await check('Cover: props shelter the target by height (a crate, a statue, a rug) — and a destroyed one stops', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    dungeon.entities = [{ id: 'crate9', type: 'object', name: 'Pine Crate', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.at(-1)!.ac, 8 + 2, 'a crate is waist-high: Half Cover');
    assert.strictEqual(swings.at(-1)!.cover, 'half');
    // The same footprint as a statue stands over a person; as a rug it hides nothing. An authored cover beats the name.
    dungeon.entities = [{ id: 'statue9', type: 'object', name: 'Marble Statue', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.at(-1)!.cover, 'threeQuarters', 'a statue is tall');
    dungeon.entities = [{ id: 'rug9', type: 'object', name: 'Wool Rug', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.at(-1)!.cover, undefined, 'a rug is flat');
    dungeon.entities = [{ id: 'rug8', type: 'object', name: 'Wool Rug', cover: 'threeQuarters', x: 3, y: 5, discovered: true, width: 1, height: 1 } as never];
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.at(-1)!.cover, 'threeQuarters', 'authored cover wins over the name');
    dungeon.entities = [];
    f.teardown();
  });

  await check('Cover: a target behind a wall has Total Cover — the attack is refused and nothing is spent', async () => {
    const wall: [number, number][] = [[3, 4], [3, 5], [3, 6]];
    withWall(wall);
    const f = fight({ z1: { gx: 5, gy: 5 } });
    const before = swings.length;
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.length, before, 'no attack result');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the action is not spent');
    clearWall(wall);
    f.teardown();
  });

  await check('Cover: Acid Splash — Half Cover from the splash point adds +2 to the Dex save; Sacred Flame ignores it', async () => {
    // z1 at (5,5). A creature at (6,5) sits between z1 and the splash point (7,5); another at (3,5) sits between Aria (2,5) and z1.
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 }, z3: { gx: 3, gy: 5 } });
    let bonus = 0;
    getStateEngine(SLUG).register({ id: 'probe', ownerId: 'z1', source: 'probe', priority: 0, kind: 'probe', stage: 'beforeSave', matches: (c: { targetId: string }) => c.targetId === 'z1', apply: (c: { saveBonus: number }) => { bonus = c.saveBonus; } } as never);
    await withDice(0, () => cast('Acid Splash', ['z1'], { originGx: 7.5, originGy: 5.5 }));
    const splash = bonus;
    f.aria.refillResources();
    await withDice(0, () => cast('Sacred Flame', ['z1']));
    assert.strictEqual(splash, -5 + 2, 'Acid Splash: Dex -5 plus Half Cover');
    assert.strictEqual(bonus, -5, 'Sacred Flame: Half Cover ignored');
    f.teardown();
  });

  // Objects and Burning (2024 DMG "Objects", Rules Glossary "Burning").
  const prop = (id: string, name: string, x: number, y: number) => ({ id, type: 'object', name, x, y, discovered: true, width: 1, height: 1 }) as unknown as Dungeon['entities'][number];
  const castAttack = async (spell: string, targetIds: string[]) => {
    aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel: 0, targetIds });
    await sleep(1500);
  };

  await check('Fire Bolt can target a wooden crate: it takes damage and catches fire', async () => {
    await setLevel(1);
    const f = fight({});
    dungeon.entities = [prop('crate1', 'Pine Crate', 5, 5)];
    await withDice(0.5, () => castAttack('Fire Bolt', ['crate1']));
    const crate = dungeon.entities.find(e => e.id === 'crate1')!;
    assert.ok(crate, 'a Small object has 10 HP; 1d10 (6) leaves it standing');
    assert.strictEqual(crate.hp, 4);
    assert.strictEqual(crate.burning, true, 'Fire Bolt ignites a flammable object');
    f.teardown();
  });

  await check('A burning object takes 1d4 Fire at the start of each round and burns away', async () => {
    const f = fight({});
    await withDice(0.5, () => tickBurningObjects(SLUG, dungeon, idOf('Aria'))); // 1d4 at 0.5 = 3: 4 -> 1
    assert.strictEqual(dungeon.entities.find(e => e.id === 'crate1')!.hp, 1);
    await withDice(0.5, () => tickBurningObjects(SLUG, dungeon, idOf('Aria')));
    assert.ok(!dungeon.entities.some(e => e.id === 'crate1'), 'burned to nothing');
    f.teardown();
  });

  await check('A stone statue is hit but does not catch fire', async () => {
    const f = fight({});
    dungeon.entities = [prop('statue1', 'Marble Statue', 5, 5)];
    await withDice(0.75, () => castAttack('Fire Bolt', ['statue1'])); // d20 16 + 5 vs AC 17
    const statue = dungeon.entities.find(e => e.id === 'statue1')!;
    assert.ok(statue.hp !== undefined && statue.hp < 10, 'damaged');
    assert.ok(!statue.burning);
    dungeon.entities = [];
    f.teardown();
  });

  await check('Burning creature: 1d4 Fire at the start of its turn; an action to drop and roll puts it out', async () => {
    const f = fight({});
    await applyCondition(SLUG, idOf('Aria'), 'Burning');
    const engine = getStateEngine(SLUG);
    assert.ok(engine.getHooksOwnedBy(idOf('Aria'), 'recurringDamage').length > 0, 'the standard tick is registered');
    const hp = f.aria.currentHp;
    await withDice(0.5, () => engine.trigger('beforeTurn', { participantId: idOf('Aria'), participantName: 'Aria', isPlayer: true, round: 1 }));
    assert.strictEqual(f.aria.currentHp, hp - 3, '1d4 Fire');
    f.aria.refillResources();
    aria.emit('combat:condition:escape', { targetId: idOf('Aria'), name: 'Burning' });
    await sleep(800);
    const char = (await import('./storage.ts')).getCharacter;
    const conditions = (await char(SLUG, idOf('Aria')))!.conditions?.map(c => c.name) ?? [];
    assert.ok(!conditions.includes('Burning'), 'fire out');
    assert.ok(conditions.includes('Prone'), 'rolled on the ground');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'it costs the action');
    assert.strictEqual(engine.getHooksOwnedBy(idOf('Aria'), 'recurringDamage').length, 0, 'no more ticks');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); // the roll left her Prone
    f.teardown();
  });

  // The rest of the evocation list, end to end.
  await check('Eldritch Blast (level 5): two beams, two attack rolls', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 5, gy: 5 } });
    const before = swingsSpell.length;
    await withDice(0.5, () => castAttack('Eldritch Blast', ['z1', 'z1']));
    assert.strictEqual(swingsSpell.length - before, 2, 'one result per beam');
    assert.ok(f.z.z1!.creature!.currentHp <= 100 - 2 * 6, 'both beams hit for a d10 each');
    f.teardown();
  });

  await check('Shocking Grasp: a hit stops the target making Opportunity Attacks', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Shocking Grasp', ['z1']));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'opportunityAttackLock'));
    f.teardown();
  });

  await check('Thunderclap: everything in the 5ft emanation makes a Con save or takes thunder damage', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } });
    await withDice(0, () => cast('Thunderclap', ['z1']));
    assert.ok(f.z.z1!.creature!.currentHp < 100);
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100, 'out of the emanation');
    f.teardown();
  });

  // ── Necromancy cantrips ──
  await check('Chill Touch: a hit stops the target regaining Hit Points', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Chill Touch', ['z1']));
    const creature = f.z.z1!.creature!;
    assert.ok(creature.currentHp < 100, 'necrotic damage landed');
    const hp = creature.currentHp;
    applyHealingToCreature(SLUG, 'z1', 10);
    assert.strictEqual(creature.currentHp, hp, 'a healing spell does nothing');
    getStateEngine(SLUG).unregisterBySource('z1', 'Chill Touch');
    applyHealingToCreature(SLUG, 'z1', 10);
    assert.strictEqual(creature.currentHp, hp + 10, 'and works again once Chill Touch ends');
    f.teardown();
  });

  await check('Sapping Sting: a failed Con save knocks the target Prone', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Sapping Sting', ['z1']));
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    f.teardown();
  });

  await check('Prone: Advantage against it within 5 ft, Disadvantage beyond; its own attacks are Disadvantaged', async () => {
    const near = fight({ z1: { gx: 3, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone');
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'advantage', `adjacent attacker: ${JSON.stringify(swings.at(-1)!.breakdown.modeSources)}`);
    near.teardown();
    const far = fight({ z1: { gx: 8, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone');
    const before = swingsSpell.length;
    await withDice(0.5, () => castAttack('Poison Spray', ['z1']));
    assert.strictEqual(swingsSpell.length - before, 1);
    assert.strictEqual((swingsSpell.at(-1) as { breakdown: { mode: string } }).breakdown.mode, 'disadvantage', 'attacker 30 ft away');
    far.teardown();
  });

  await check('Prone: a creature stands up on its turn for half its Speed, then moves with the rest', async () => {
    const f = fight({ z1: { gx: 11, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone');
    await autoStandUp(SLUG, f.z.z1!, 30);
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'), 'no longer Prone');
    assert.strictEqual(f.z.z1!.standUpCostFt, 15);
    await runEnemyAI(SLUG, f.z.z1!);
    const moved = 11 - dungeon.positions!.z1!.gx;
    assert.ok(moved > 0 && moved <= 3, `moved ${moved} cells with 15 ft left`);
    await sleep(1500); // let the turn chain it kicked off finish while this fight is still the live one
    f.teardown();
  });

  await check('Prone at Speed 0 (held by Sleep) cannot stand', async () => {
    const f = fight({ z1: { gx: 11, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Prone');
    await applyCondition(SLUG, 'z1', 'Paralyzed');
    await autoStandUp(SLUG, f.z.z1!, 30);
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    f.teardown();
  });

  await check('Toll the Dead: a target already missing Hit Points takes the d12, a healthy one the d8', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } });
    f.z.z1!.creature!.currentHp = 90; // wounded
    await withDice(0.5, () => cast('Toll the Dead', ['z1', 'z2']));
    assert.strictEqual(100 - f.z.z2!.creature!.currentHp, 10, '2d8 at a pinned 5 each');
    assert.strictEqual(90 - f.z.z1!.creature!.currentHp, 14, '2d12 at a pinned 7 each');
    f.teardown();
  });

  await check('Spare the Dying: stabilizes a dying ally; refused (nothing spent) on one who is standing', async () => {
    const f = fight({}, true);
    f.aria.refillResources();
    await cast('Spare the Dying', [idOf('Bex')]);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'a standing ally is refused before the action is spent');
    f.bex!.currentHp = 0;
    await cast('Spare the Dying', [idOf('Bex')]);
    assert.strictEqual(f.bex!.deathSaves.stable, true);
    assert.strictEqual(f.aria.actionsRemaining, 0);
    f.teardown();
  });

  await check('Spare the Dying: the range doubles at levels 5, 11 and 17', async () => {
    const s = spellOf('Spare the Dying');
    assert.deepStrictEqual([1, 4, 5, 10, 11, 17].map(l => spellRangeFeet(s, l)), [15, 15, 30, 30, 60, 120]);
  });

  // ── Abjuration cantrips ──
  await check('Blade Ward: attackers subtract 1d4 from rolls against the caster, and it takes concentration', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Blade Ward', [idOf('Aria')]));
    const zombie = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, zombie, zombie.creature!, zombie.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    const penalty = swings.at(-1)!.breakdown.modifiers.find(m => m.label.includes('Blade Ward'));
    assert.ok(penalty && penalty.value < 0, `the attack roll carries a Blade Ward penalty: ${JSON.stringify(swings.at(-1)!.breakdown.modifiers)}`);
    const conditions = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.map(c => c.name) ?? [];
    assert.ok(conditions.includes('Concentrating'), 'a concentration spell');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('Resistance: reduces damage of the chosen type by 1d4, but only once per turn', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.beginCombat();
    await withDice(0.5, () => cast('Resistance', [idOf('Aria')], { chosenDamageType: 'Slashing' }));
    const engine = getStateEngine(SLUG);
    const hit = (damageType: string) => withDice(0.5, async () => (await engine.trigger('beforeDamage', {
      sourceId: 'z1', targetId: idOf('Aria'), targetName: 'Aria', amount: 10, damageType, sourceName: 'Slam',
    })).amount);
    assert.strictEqual(await hit('slashing'), 7, 'the first slashing hit this turn loses 1d4 (3)');
    assert.strictEqual(await hit('slashing'), 10, 'the second in the same turn is untouched');
    assert.strictEqual(await hit('fire'), 10, 'a different type is never reduced');
    f.enc.advanceTurn();
    assert.strictEqual(await hit('slashing'), 7, 'a new turn, reduced again');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  // ── Transmutation cantrips ──
  const staff = { id: 'qstaff', type: 'weapon', name: 'Quarterstaff', description: '', quantity: 1, damage: '1d6', damageType: 'Bludgeoning', attackBonus: 0, range: 5, properties: ['simple'], isFinesse: false };
  const equip = (mainHand: string) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== 'qstaff'), staff] as never, equipment: { ...c.equipment, mainHand } }));
  const inventoryOf = async () => (await getCharacter(SLUG, idOf('Aria')))!.inventory ?? [];

  await check('Primal Savagery: a Self spell that strikes a creature within 5 ft', async () => {
    await setLevel(5);
    assert.strictEqual(spellRangeFeet(spellOf('Primal Savagery'), 5), 5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Primal Savagery', ['z1']));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'acid damage landed');
    f.teardown();
  });

  await check('Gust: pushes a Medium creature 5 ft, but not a Huge one', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 5, gy: 6 } }, false, { z1: 'Medium', z2: 'Huge' });
    await withDice(0, () => cast('Gust', ['z1', 'z2']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 6, gy: 5 }, 'Medium is pushed away from the caster');
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 5, gy: 6 }, 'Huge stays put');
    f.teardown();
  });

  await check('Thorn Whip: pulls a Large creature up to 10 ft closer, not a Huge one', async () => {
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 } }, false, { z1: 'Large', z2: 'Huge' });
    await withDice(0.5, () => castAttack('Thorn Whip', ['z1', 'z2']));
    assert.ok(dungeon.positions!.z1!.gx < 7, 'Large pulled');
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 7, gy: 6 }, 'Huge not pulled');
    f.teardown();
  });

  await check('Shillelagh: refused without a Club or Quarterstaff; with one, Force damage and the casting ability; ends when you let go', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Shillelagh', [idOf('Aria')], { chosenDamageType: 'Force' }));
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'a Longsword is not a Club: refused, nothing spent');
    await equip('qstaff');
    await withDice(0.5, () => cast('Shillelagh', [idOf('Aria')], { chosenDamageType: 'Force' }));
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'cast');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'weaponAttackOverride'));
    await withDice(0.5, () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: staff, actionType: 'action' }); return sleep(1500); });
    const hit = swings.at(-1)!;
    assert.strictEqual(hit.damageType, 'Force', 'the chosen Force type');
    assert.ok(hit.breakdown.modifiers.some(m => m.label.includes('Shillelagh')), 'spellcasting ability for the attack roll');
    aria.emit('character:equipment:update', { characterId: idOf('Aria'), slot: 'mainHand', itemId: null }); // lets go of the staff
    await sleep(600);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'weaponAttackOverride'), 'letting go of the weapon ends the spell');
    await equip('longsword');
    f.teardown();
  });

  await check('Magic Stone: imbues three throwable pebbles; a throw spends one; recasting replaces the stack', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await cast('Magic Stone', [idOf('Aria')]);
    let pebbles = (await inventoryOf()).filter(i => i.name === 'Magic Stone');
    assert.strictEqual(pebbles.length, 1);
    assert.strictEqual(pebbles[0]!.quantity, 3);
    assert.ok((pebbles[0] as never as { properties: string[] }).properties.includes(`${IMBUED_PREFIX}Magic Stone`));
    f.aria.refillResources();
    await withDice(0.5, () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: pebbles[0], actionType: 'action' }); return sleep(1500); });
    const throwResult = swings.at(-1)!;
    assert.strictEqual(throwResult.damageType, 'Bludgeoning');
    assert.ok(throwResult.breakdown.modifiers.some(m => m.label.includes('Magic Stone')), 'the spell attack uses the casting ability');
    pebbles = (await inventoryOf()).filter(i => i.name === 'Magic Stone');
    assert.strictEqual(pebbles[0]!.quantity, 2, 'one pebble spent');
    f.aria.refillResources();
    await cast('Magic Stone', [idOf('Aria')]);
    pebbles = (await inventoryOf()).filter(i => i.name === 'Magic Stone');
    assert.strictEqual(pebbles.length, 1);
    assert.strictEqual(pebbles[0]!.quantity, 3, 'recasting ends the spell on the old pebbles');
    f.teardown();
  });

  await check('Mold Earth: makes a 5 ft cube Difficult Terrain, and back to normal', async () => {
    const f = fight({});
    await cast('Mold Earth', [], { originGx: 5, originGy: 5, chosenMode: 'Difficult terrain' });
    assert.ok(dungeon.hazardCells?.some(h => h.gx === 5 && h.gy === 5 && h.multiplier === 2), 'terrain cell placed');
    f.aria.refillResources();
    await cast('Mold Earth', [], { originGx: 5, originGy: 5, chosenMode: 'Normal terrain' });
    assert.ok(!dungeon.hazardCells?.some(h => h.gx === 5 && h.gy === 5), 'and cleared');
    f.aria.refillResources();
    await cast('Mold Earth', [], { originGx: 5, originGy: 5, chosenMode: 'Shapes and patterns' });
    assert.ok(!dungeon.hazardCells?.length, 'a narrative mode changes nothing on the map');
    f.teardown();
  });

  await check('Control Flames: Extinguish puts out a burning prop and a burning creature in the cube', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    dungeon.entities = [{ id: 'crate7', type: 'object', name: 'Pine Crate', x: 5, y: 5, discovered: true, width: 1, height: 1, burning: true } as never];
    await applyCondition(SLUG, 'z1', 'Burning');
    assert.ok(getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage').length > 0);
    await cast('Control Flames', [], { originGx: 5, originGy: 5, chosenMode: 'Extinguish flames' });
    assert.ok(!dungeon.entities.find(e => e.id === 'crate7')!.burning, 'the crate is out');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage').length, 0, 'the creature is out');
    dungeon.entities = [];
    f.teardown();
  });

  await check('Prestidigitation: a narrative cantrip casts out of combat and tells the table', async () => {
    const lines: string[] = [];
    aria.on('chat:message', (m: { text?: string }) => { if (m.text) lines.push(m.text); });
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Prestidigitation'), slotLevel: 0, targetIds: [] });
    await sleep(800);
    assert.ok(lines.some(l => l.includes('Prestidigitation')), `announced: ${JSON.stringify(lines)}`);
  });

  // ── Conjuration / Enchantment / Divination / Illusion cantrips ──
  await check('Create Bonfire: scales with level, burns on entry (once a turn) and at end of turn, lights props, ends with concentration', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 7, gy: 5 } });
    dungeon.entities = [{ id: 'crate5', type: 'object', name: 'Pine Crate', x: 5, y: 5, discovered: true, width: 1, height: 1 } as never];
    await withDice(0, () => cast('Create Bonfire', ['z1'], { originGx: 5, originGy: 5 }));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'whoever stood there when it was cast saved or burned');
    const cell = dungeon.hazardCells?.find(h => h.damaging);
    assert.ok(cell, 'the bonfire is on the map');
    assert.strictEqual(cell!.damaging!.dice, '2d8', 'level 5: 2d8, not the old fixed 1d8');
    assert.strictEqual(dungeon.entities.find(e => e.id === 'crate5')!.burning, true, 'the crate caught fire');
    // z2 walks in: save and burn once; a second step into it the same turn is free.
    const before = f.z.z2!.creature!.currentHp;
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 6, 5, 5, 5));
    const afterFirst = f.z.z2!.creature!.currentHp;
    assert.ok(afterFirst < before, 'moving in costs a save');
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 6, 5, 5, 5));
    assert.strictEqual(f.z.z2!.creature!.currentHp, afterFirst, 'only the first entry each turn');
    // ...and ending the turn there is a separate save.
    dungeon.positions!.z2 = { gx: 5, gy: 5 };
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.ok(f.z.z2!.creature!.currentHp < afterFirst, 'ending a turn in it burns again');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!dungeon.hazardCells?.some(h => h.damaging), 'losing concentration puts the bonfire out');
    dungeon.entities = [];
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('Infestation: damage scales, and a failed Con save moves the target 5 ft in a d4 direction (not if it cannot move)', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 8, gy: 5 } });
    await withDice(0, () => cast('Infestation', ['z1']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 4 }, 'a d4 of 1 is north');
    assert.strictEqual(100 - f.z.z1!.creature!.currentHp, 2, '2d6 at level 5, pinned to 1 each');
    f.aria.refillResources();
    await applyCondition(SLUG, 'z2', 'Restrained');
    await withDice(0, () => cast('Infestation', ['z2']));
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 8, gy: 5 }, 'Speed 0 means it stays put');
    f.teardown();
  });

  await check('Sword Burst: hits everyone within 5 ft of the caster except the caster, damage scales', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } });
    await withDice(0, () => cast('Sword Burst', ['z1']));
    assert.strictEqual(100 - f.z.z1!.creature!.currentHp, 2, '2d6 at level 5');
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100);
    assert.strictEqual(f.aria.currentHp, 40);
    f.teardown();
  });

  await check('Dancing Lights: castable without a target mid-fight, glows around the caster, takes concentration', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await cast('Dancing Lights', [idOf('Aria')]);
    assert.strictEqual(dungeon.lightSources?.Aria, 10);
    const conditions = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.map(c => c.name) ?? [];
    assert.ok(conditions.includes('Concentrating'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('Narrative cantrips (Mage Hand) cast mid-fight without picking a target', async () => {
    const lines: string[] = [];
    aria.on('chat:message', (m: { text?: string }) => { if (m.text) lines.push(m.text); });
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await cast('Mage Hand', [idOf('Aria')]);
    assert.strictEqual(f.aria.actionsRemaining, 0, 'it costs the action');
    assert.ok(lines.some(l => l.includes('Mage Hand')), 'and announces itself');
    f.teardown();
  });

  await check('Friends: hostile or non-Humanoid targets auto-succeed; an ally can be charmed; it ends on damage; a repeat inside 24h auto-succeeds', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, a1: { gx: 3, gy: 6 }, a2: { gx: 4, gy: 6 } }, false, {}, { allies: ['a1', 'a2'], types: { a1: 'Humanoid', a2: 'Undead' } });
    await withDice(0, () => cast('Friends', ['z1']));
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Charmed'), "you're fighting it: automatic success");
    f.aria.refillResources();
    await withDice(0, () => cast('Friends', ['a2']));
    assert.ok(!f.z.a2!.creature!.conditions.some(c => c.name === 'Charmed'), 'not a Humanoid: automatic success');
    f.aria.refillResources();
    await withDice(0, () => cast('Friends', ['a1']));
    assert.ok(f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'a Humanoid who is not an enemy fails the save and is charmed');
    assert.ok(charmerIds(SLUG, 'a1').includes(idOf('Aria')));
    await applyDamageToCreature(SLUG, 'a1', 1, { sourceId: 'z1' });
    await sleep(300);
    assert.ok(!f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'any damage to the target ends it');
    f.aria.refillResources();
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    await withDice(0, () => cast('Friends', ['a1']));
    assert.ok(!f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'cast again within 24 hours: automatic success');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('Friends ends the moment the caster makes an attack roll', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, a1: { gx: 3, gy: 6 } }, false, {}, { allies: ['a1'], types: { a1: 'Humanoid' } });
    stateEngines.delete(SLUG);
    await withDice(0, () => cast('Friends', ['a1']));
    assert.ok(f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'));
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.ok(!f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'attacking someone else ends the charm');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('Charmed: a charmed creature will not attack whoever charmed it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Charm Person', ['z1'], { }));
    f.z.z1!.refillResources();
    await runEnemyAI(SLUG, f.z.z1!);
    await sleep(1200);
    assert.strictEqual(f.aria.currentHp, 40, 'the only target is the charmer, so it does nothing');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('Mind Sliver: the penalty is to the NEXT saving throw only', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Mind Sliver', ['z1']));
    const first = await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'wis', 10));
    const second = await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'wis', 10));
    assert.ok(first.breakdown!.modifiers.some(m => m.value < 0 && m.label !== 'Wisdom'), `first save carries the -1d4: ${JSON.stringify(first.breakdown!.modifiers)}`);
    assert.ok(!second.breakdown!.modifiers.some(m => m.label.includes('Mind Sliver')), 'the second save is clean');
    f.teardown();
  });

  await check('Vicious Mockery: Disadvantage on the target\'s next attack roll of any kind (spell attacks too)', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Vicious Mockery', ['z1']));
    const engine = getStateEngine(SLUG);
    assert.ok(engine.getHooksOwnedBy('z1', 'grantDisadvantageSelf').length > 0, 'registered as an any-attack hook');
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage');
    f.teardown();
  });

  await check('Guidance: +1d4 only to ability checks with the chosen skill', async () => {
    const f = fight({});
    await cast('Guidance', [idOf('Aria')], { chosenSkill: 'Stealth' });
    const stealth = await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Aria'), 'Stealth', 10));
    const athletics = await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Aria'), 'Athletics', 10));
    assert.ok(stealth.breakdown!.modifiers.some(m => m.label.includes('Guidance')), 'applies to the chosen skill');
    assert.ok(!athletics.breakdown!.modifiers.some(m => m.label.includes('Guidance')), 'not to other skills');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  await check('True Strike: the swing uses the casting ability, the damage type is your pick, and level 1 adds no extra radiant', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: sword, bonusSpell: spellOf('True Strike'), bonusSpellDamageType: 'Radiant', actionType: 'action' });
    await withDice(0.5, () => sleep(1500));
    const hit = swings.at(-1)!;
    assert.strictEqual(hit.damageType, 'Radiant', 'the chosen Radiant instead of slashing');
    assert.ok(hit.breakdown.modifiers.some(m => m.label.includes('True Strike')), 'spellcasting ability for the attack roll');
    assert.strictEqual(hit.bonusSpellName, 'True Strike', 'level 5 adds the radiant die');
    f.teardown();
    await setLevel(1);
    const g = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => bladeSwing('True Strike', 'z1'));
    assert.ok(!swings.at(-1)!.bonusSpellName, 'level 1: no extra radiant dice (the old 1d1 gave +1)');
    g.teardown();
    await setLevel(5);
  });

  await check('Produce Flame: a bonus action conjures a flame and a light; hurling it is a separate, repeatable action for fire damage', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await cast('Produce Flame', [idOf('Aria')]);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'conjuring costs the bonus action');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the throw is still to come');
    assert.strictEqual(dungeon.lightSources?.Aria, 20, 'it sheds light');
    const flame = (await inventoryOf()).find(i => i.name === 'Conjured Flame');
    assert.ok(flame, 'a flame in the hand');
    await withDice(0.5, () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: flame, actionType: 'action' }); return sleep(1500); });
    const throwResult = swings.at(-1)!;
    assert.strictEqual(throwResult.damageType, 'Fire');
    assert.strictEqual(throwResult.damage, 2 * 5, '2d8 at level 5 with no ability modifier added');
    assert.ok((await inventoryOf()).some(i => i.name === 'Conjured Flame'), 'the flame stays in the hand');
    f.teardown();
  });

  await check('Minor Illusion: placing it hides the DC; studying it with a good roll makes it faint to you alone; casting again replaces it', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    await cast('Minor Illusion', [], { originGx: 6, originGy: 5 });
    let marker = dungeon.entities.find(e => e.illusion);
    assert.ok(marker, 'placed');
    assert.strictEqual(toClientDungeon(dungeon).entities.find(e => e.id === marker!.id)!.illusion!.dc, undefined, 'the DC is the caster\'s secret');
    f.aria.refillResources();
    await withDice(0, () => { aria.emit('combat:illusion:investigate', { targetId: marker!.id, investigatorId: idOf('Aria') }); return sleep(1000); });
    assert.deepStrictEqual(marker!.illusion!.seenBy, [], 'a roll of 1 does not see through it');
    f.aria.refillResources();
    await withDice(0.999, () => { aria.emit('combat:illusion:investigate', { targetId: marker!.id, investigatorId: idOf('Aria') }); return sleep(1000); });
    assert.deepStrictEqual(marker!.illusion!.seenBy, [idOf('Aria')], 'a natural 20 does');
    f.aria.refillResources();
    await cast('Minor Illusion', [], { originGx: 7, originGy: 5 });
    assert.strictEqual(dungeon.entities.filter(e => e.illusion).length, 1, 'recasting ends the earlier one');
    dungeon.entities = [];
    f.teardown();
  });
}

main()
  .catch(err => { results.push({ name: 'harness', ok: false, err: (err as Error).stack ?? String(err) }); })
  .finally(async () => {
    aria?.close();
    await deleteCampaign(SLUG).catch(() => {});
    const failed = results.filter(r => !r.ok);
    console.info(`\n${results.length - failed.length}/${results.length} passed`);
    for (const f of failed) console.info(`FAILED: ${f.name}\n  ${f.err}`);
    process.exit(failed.length ? 1 : 0);
  });
