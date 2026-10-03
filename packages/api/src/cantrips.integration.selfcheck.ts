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
import { Longsword, LeatherArmour, aiCastRoute } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import { deleteCampaign, writeCharacter, updateCharacter, loadPartyAllies, savePartyAllies } from './storage.ts';
import { setTrackLocations } from './partyGroups.ts';
import { httpServer, activeSessions, registerDungeon, registerFight, unregisterFight, getStateEngine, stateEngines, fightsIn, pendingWeaponBonuses } from './state.ts';
import { registerSocketHandlers } from './socketHandlers/index.ts';
import { issueToken } from './characterAuth.ts';
import { findSpell } from './routes/spells.ts';
import { Encounter, Participant, Round, PLAYERS_TEAM_ID } from './domain/encounter.ts';
import { RetaliationOfferHook } from './combat/stateEngine/hooks/RetaliationOfferHook.ts';
import { RerollOfferHook } from './combat/stateEngine/hooks/RerollOfferHook.ts';
import { ReactionOfferHook } from './combat/stateEngine/hooks/ReactionOfferHook.ts';
import { checkTrapAt } from './combat/runtime/traps.ts';
import { executeDirective } from './combat/tactics/executionLoop.ts';
import { resolveShake } from './socketHandlers/combat.ts';
import { areaPlan, scoreDirective } from './combat/tactics/scorer.ts';
import { Creature } from './domain/creature.ts';
import { runEnemyAI } from './combat/runtime/ai.ts';
import { effectiveSpeedFor, enforceActionLocks } from './combat/runtime/statusEffects.ts';
import { tetherBlocks, endTethersAtTurnEnd } from './combat/runtime/tether.ts';
import { walkParticipant } from './combat/runtime/movement.ts';
import { checkMovementTriggers } from './combat/runtime/movement.ts';
import { tickBurningObjects } from './combat/runtime/objects.ts';
import { applyCondition } from './combat/runtime/statusEffects.ts';
import { applyHealingToCreature } from './combat/runtime/damage.ts';
import { resolveCreatureAttack } from './combat/runtime/ai.ts';
import { getCharacter } from './storage.ts';
import { rollSavingThrow, rollSkillCheck } from './combat/runtime/rolls.ts';
import { triggerHazardsAtTurnEnd } from './combat/runtime/hazards.ts';
import { breakConcentration } from './combat/runtime/concentration.ts';
import { resolveHoldEscape } from './combat/runtime/escape.ts';
import { advanceClock } from './effects.ts';
import { advanceTurn, pruneExpiredHazardCells } from './combat/runtime/lifecycle.ts';
import { getWorldTimeSecs } from './combat/runtime/environment.ts';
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
const rope = { id: 'rope', name: 'Rope', quantity: 5, cost: 1, weight: 2.5 }; // Snare consumes it
const holyWater = { id: 'holy-water', name: 'Holy Water', quantity: 5, cost: 25, weight: 1 }; // Protection from Evil and Good consumes it
const holySymbol = { id: 'holy-symbol', name: 'Holy Symbol', quantity: 1, cost: 5, weight: 1, spellcastingFocus: true }; // Bless's costed material
const incense = { id: 'incense', name: 'Incense', quantity: 3, cost: 10, weight: 0 }; // Find Familiar's costed, consumed material
const diamond = { id: 'diamond', name: 'Diamond', quantity: 1, cost: 50, weight: 0 }; // Chromatic Orb's costed material
function character(name: string): Character {
  return {
    id: idOf(name), campaignId: SLUG, name, species: 'Human', background: 'Sage', class: 'Wizard', level: 5, proficiencyBonus: 3,
    stats, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(),
    currentHp: 40, maxHp: 40, xp: 0, inventory: [focus, holySymbol, diamond, rope, holyWater, incense, sword], equipment: { mainHand: 'longsword' },
    spells: ['Create Bonfire', 'Infestation', 'Sword Burst', 'Dancing Lights', 'Mage Hand', 'Friends', 'Mind Sliver', 'Vicious Mockery', 'Guidance', 'True Strike', 'Minor Illusion', 'Produce Flame', 'Charm Person', 'Primal Savagery', 'Gust', 'Thorn Whip', 'Shillelagh', 'Magic Stone', 'Mold Earth', 'Control Flames', 'Prestidigitation', 'Blade Ward', 'Resistance', 'Chill Touch', 'Poison Spray', 'Sapping Sting', 'Spare the Dying', 'Toll the Dead', 'Thunderclap', 'Shocking Grasp', 'Eldritch Blast', 'Acid Splash', 'Sacred Flame', 'Fire Bolt', 'Word of Radiance', 'Lightning Lure', 'Hellish Rebuke', 'Absorb Elements', 'Shield', 'Sleep', 'Animal Friendship', 'Bane', 'Bless', 'Command', 'Compelled Duel', 'Dissonant Whispers', 'Heroism', 'Hex', 'Silvery Barbs', "Tasha's Hideous Laughter", 'Ray of Frost', 'Frostbite', 'Booming Blade', 'Green-Flame Blade', 'Arms of Hadar', 'Ensnaring Strike', 'Entangle', 'Find Familiar', 'Fog Cloud', 'Goodberry', 'Grease', 'Hail of Thorns', 'Ice Knife', "Tenser's Floating Disk", 'Unseen Servant'],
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
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return; // ONLY is a regex: ONLY="Absorb|Alarm"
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

  await check('Prone at Speed 0 (held by Paralyzed) cannot stand', async () => {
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
    const cell = dungeon.hazardCells?.find(h => h.saveEffect);
    assert.ok(cell, 'the bonfire is on the map');
    assert.strictEqual(cell!.saveEffect!.dice, '2d8', 'level 5: 2d8, not the old fixed 1d8');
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
    assert.ok(!dungeon.hazardCells?.some(h => h.saveEffect), 'losing concentration puts the bonfire out');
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

  // ── Level 1 evocation ───────────────────────────────────────────────────────────────────────────
  console.info('\nLevel 1 evocation, over sockets');
  const resetSlots = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [], pactSlotsUsed: 0, conditions: [], currentHp: 40, tempHp: 0, death: undefined as never }));
  /** Slots spent at levels 1-3 (a wizard 5 has no more), as [1st, 2nd, 3rd]. */
  const slotsUsed = async () => { const used = (await getCharacter(SLUG, idOf('Aria')))!.spellSlotsUsed ?? []; return [0, 1, 2].map(i => used[i] ?? 0); };
  const hpOf = (f: { z: Record<string, Participant> }, id: string) => f.z[id]!.creature!.currentHp;
  /** A spell attack roll (Chromatic Orb, Chaos Bolt, Spellfire Flare, Witch Bolt, Guiding Bolt) at a chosen slot. */
  const attackAt = async (spell: string, targetIds: string[], slotLevel: number, extra: Record<string, unknown> = {}) => {
    aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel, targetIds, ...extra });
    await sleep(1500 + 600 * targetIds.length);
  };
  /** A weapon swing that carries a bundled smite, cast at `slot`. */
  const smiteSwing = async (spell: string, targetId: string, slot: number, weapon: typeof sword = sword) => {
    aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, bonusSpell: spellOf(spell), bonusSpellSlotLevel: slot, actionType: 'action' });
    await sleep(1500);
    return swings[swings.length - 1]!;
  };
  const plainSwing = async (targetId: string, weapon: typeof sword = sword) => {
    aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, actionType: 'action' });
    await sleep(1500);
    return swings[swings.length - 1]!;
  };
  const turnOf = (id: string) => ({ participantId: id, participantName: id, isPlayer: false, round: 1 });
  await setLevel(5);
  await resetSlots();

  await check('Burning Hands: upcast adds a d6 per level; a save halves it; flammable props in the cone catch fire, ones outside do not', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    dungeon.entities = [prop('crateIn', 'Pine Crate', 3, 5), prop('crateOut', 'Pine Crate', 3, 9)];
    const aim = { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 };
    await withDice(0, () => cast('Burning Hands', ['z1'], aim));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, 'level 1: 3d6, every die 1');
    assert.strictEqual(dungeon.entities.find(e => e.id === 'crateIn')!.burning, true, 'the crate in the cone burns');
    assert.ok(!dungeon.entities.find(e => e.id === 'crateOut')!.burning, 'the one outside the cone does not');
    f.aria.refillResources();
    await withDice(0, () => cast('Burning Hands', ['z1'], { ...aim, slotLevel: 3 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 - 5, 'a level 3 slot: 5d6');
    assert.strictEqual((await slotsUsed())[2], 1, 'the level 3 slot was spent');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Burning Hands', ['z1'], aim)); // d20 20 saves
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 - 5 - 9, 'a successful save takes half of 3d6 maxed (18)');
    dungeon.entities = [];
    await resetSlots(); f.teardown();
  });

  await check('Chromatic Orb: the leap needs matching d8s, goes at most as many times as the slot level, and upcast adds a d8', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 6, gy: 5 }, z3: { gx: 8, gy: 5 } });
    await withDice(0.5, () => attackAt('Chromatic Orb', ['z1'], 1, { chosenDamageType: 'Fire' })); // every d8 is 5: always a match
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [85, 85, 100], 'level 1: 3d8 = 15, one leap to z2, then it stops');
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Chromatic Orb', ['z1'], 2, { chosenDamageType: 'Fire' }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [65, 65, 80], 'level 2: 4d8 = 20, two leaps');
    await resetSlots(); f.teardown();
  });

  await check('Chromatic Orb: no matching dice, no leap', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 6, gy: 5 } });
    let n = 0; const real = Math.random;
    Math.random = () => [0.5, 0.0, 0.9][n++ % 3]!; // d20 11, then faces 1 and 8 and 1... never all equal
    try { await attackAt('Chromatic Orb', ['z1'], 1, { chosenDamageType: 'Fire' }); } finally { Math.random = real; }
    assert.strictEqual(hpOf(f, 'z2'), 100, 'z2 untouched');
    await resetSlots(); f.teardown();
  });

  await check('Chaos Bolt: a level 3 slot adds 3d6 to the 2d8', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    await withDice(0.5, () => attackAt('Chaos Bolt', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - (5 + 5 + 12), '2d8 (5,5) + 3d6 (4 each)');
    await resetSlots(); f.teardown();
  });

  await check('Divine Smite: spent on the hit at the picked slot, +1d8 vs Undead, dice double on a crit; a miss costs nothing', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }, false, {}, { types: { z1: 'Undead' } });
    const hit = await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 2));
    assert.strictEqual(hit.bonusSpellName, 'Divine Smite');
    assert.strictEqual(hit.bonusDamage, 4 * 5, 'level 2 slot: 3d8, +1d8 against an Undead, every die 5');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the level 2 slot was spent');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'and the Bonus Action');
    f.teardown(); await resetSlots();

    const g = fight({ z1: { gx: 3, gy: 5 } });
    const miss = await withDice(0, () => smiteSwing('Divine Smite', 'z1', 2));
    assert.ok(!miss.hit && !miss.bonusSpellName, 'a nat 1 misses');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'a miss spends no slot');
    g.teardown();

    const h = fight({ z1: { gx: 3, gy: 5 } });
    const crit = await withDice(0.999, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.strictEqual(crit.bonusDamage, 32, 'a critical hit rolls the 2d8 twice (8s)');
    h.teardown(); await resetSlots();
  });

  await check('Divine Smite: needs a Melee weapon — an ammunition (Ranged) swing is refused before anything is spent, a thrown Melee weapon is not — and it needs a slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const before = swings.length;
    await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 1, { ...sword, range: 80, properties: ['ammunition'] }));
    assert.strictEqual(swings.length, before, 'no attack');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the action is kept');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.aria.refillResources();
    const thrown = await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 1, { ...sword, range: 30, properties: ['thrown'] }));
    assert.ok(thrown.hit && thrown.bonusSpellName === 'Divine Smite', 'a thrown Melee weapon (javelin, handaxe) still carries the smite');
    f.teardown(); await resetSlots();

    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [4, 3, 2] }));
    const g = fight({ z1: { gx: 3, gy: 5 } });
    const hit = await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.ok(hit.hit && !hit.bonusSpellName, 'out of slots: the weapon still hits, the smite does not');
    g.teardown(); await resetSlots();
  });

  await check('Searing Smite: bundled and paid for like Divine Smite; its burn upcasts with the slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const hit = await withDice(0.5, () => smiteSwing('Searing Smite', 'z1', 3));
    assert.strictEqual(hit.bonusDamage, 12, 'level 3 slot: 3d6 extra fire');
    assert.strictEqual((await slotsUsed())[2], 1);
    const hp = hpOf(f, 'z1');
    await withDice(0.5, () => getStateEngine(SLUG).trigger('beforeTurn', turnOf('z1') as never)); // its turn begins: 3d6 fire, then a Con save it fails
    assert.strictEqual(hp - hpOf(f, 'z1'), 12, 'the start-of-turn burn is 3d6 too');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'recurringDamage'), 'and it goes on after a failed save');
    await resetSlots(); f.teardown();
  });

  await check('Thunderous Smite: waits for a Melee hit, then +dice upcast, a failed Str save pushes 10 ft and knocks Prone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Thunderous Smite', [idOf('Aria')], { slotLevel: 2 }));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the level 2 slot was spent on the cast');
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1', { ...sword, range: 80, properties: ['ammunition'] }));
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'a ranged hit does not use the smite up');
    f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(hit.bonusDamage, 12, 'level 2 slot: 3d6, every die 4');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 }, 'pushed 10 ft away from Aria');
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'), 'and knocked Prone');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); f.teardown();
  });

  await check('Earth Tremor: leaves the caster out, upcast adds a d6, a failed Dex save knocks Prone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Earth Tremor', ['z1', idOf('Aria')], { slotLevel: 2, originGx: 2.5, originGy: 5.5 }));
    assert.strictEqual(f.aria.currentHp, 40, 'the caster takes nothing');
    assert.strictEqual(hpOf(f, 'z1'), 100 - 2, 'level 2: 2d6, every die 1');
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    await resetSlots(); f.teardown();
  });

  await check('Faerie Fire: a failed save outlines the target — advantage against it, and it sheds dim light 10 ft', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } });
    await withDice(0, () => cast('Faerie Fire', ['z1'], { originGx: 5.5, originGy: 5.5 }));
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'grantAdvantage'), 'advantage against the outlined creature');
    assert.strictEqual(dungeon.lightSources?.z1, 10, 'it sheds light');
    assert.ok(!engine.hasHookOwnedBy('z2', 'grantAdvantage'), 'one that was not in the cube is not outlined');
    f.aria.refillResources();
    const before = swings.length;
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(swings.length, before + 1, 'the swing happened');
    assert.strictEqual(hit.breakdown.mode, 'advantage');
    await resetSlots(); f.teardown();
  });

  await check('Frost Fingers: upcast adds a d8; a save takes half', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Frost Fingers', ['z1'], { slotLevel: 3, originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4, 'level 3: 4d8, every die 1');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Frost Fingers', ['z1'], { slotLevel: 3, originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4 - 16, 'saved: half of 4d8 maxed (32)');
    await resetSlots(); f.teardown();
  });

  await check('Guiding Bolt: upcast adds a d6; the next attack against the target has Advantage and uses it up', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0.5, () => attackAt('Guiding Bolt', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24, 'level 3: 6d6, every die 4');
    f.aria.refillResources();
    const first = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(first.breakdown.mode, 'advantage');
    f.aria.refillResources();
    const second = await withDice(0.5, () => plainSwing('z1'));
    assert.notStrictEqual(second.breakdown.mode, 'advantage', 'only the next attack');
    await resetSlots(); f.teardown();
  });

  await check('Hellish Rebuke: offered once per slot level you can pay with, and the level you pick sets the dice', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    getStateEngine(SLUG).register(new RetaliationOfferHook({ id: 'reaction-broker:retaliate:aria', ownerId: idOf('Aria'), source: 'Reaction (retaliate)' }));
    const offers: { options: { key?: string; slotLevel?: number }[] }[] = [];
    const onOffer = (o: { requestId: string; options: { key?: string; slotLevel?: number }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: 'Hellish Rebuke@3' }); };
    aria.on('combat:reaction:offer', onOffer);
    const z = f.z.z1!;
    await withDice(0.5, async () => { await resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria); await sleep(1500); });
    aria.off('combat:reaction:offer', onOffer);
    assert.deepStrictEqual(offers[0]?.options.map(o => o.key), ['Hellish Rebuke@1', 'Hellish Rebuke@2', 'Hellish Rebuke@3']);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24, 'level 3: 4d10, every die 6');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1], 'the level 3 slot was spent');
    assert.strictEqual(f.aria.reactionsRemaining, 0, 'and the Reaction');
    await resetSlots(); f.teardown();
  });

  await check('Magic Missile: a dart per slot level + 2, and a client asking for more gets no more', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0.5, async () => { await cast('Magic Missile', ['z1', 'z1', 'z1', 'z1', 'z1', 'z1', 'z1', 'z1']); await sleep(2000); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 * 4, 'level 1: three darts of 1d4+1 (4 each)');
    f.aria.refillResources();
    await withDice(0.5, async () => { await cast('Magic Missile', ['z1', 'z1', 'z1', 'z1', 'z1', 'z1', 'z1'], { slotLevel: 3 }); await sleep(2500); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 * 4 - 5 * 4, 'level 3: five darts');
    await resetSlots(); f.teardown();
  });

  await check('Spellfire Flare: Half Cover is ignored, and each slot level above 1 buys another blast (no more)', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 3, gy: 5 } });
    await withDice(0.5, () => attackAt('Spellfire Flare', ['z1'], 1));
    assert.strictEqual((swingsSpell.at(-1) as { ac: number; cover?: string }).ac, 8, 'z2 stands in the way: still AC 8, not 10');
    assert.strictEqual((swingsSpell.at(-1) as { cover?: string }).cover, undefined);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 12, 'one blast of 2d10 (6 each)');
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Spellfire Flare', ['z1', 'z1', 'z1', 'z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 12 - 3 * 12, 'level 3: three blasts, the fourth asked for is ignored');
    await resetSlots(); f.teardown();
  });

  await check("Tasha's Caustic Brew: a failed save leaves acid that burns at the start of its turn, 2d4 per slot level", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    await withDice(0, () => cast("Tasha's Caustic Brew", ['z1'], { slotLevel: 2, originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'recurringDamage'));
    await withDice(0, () => getStateEngine(SLUG).trigger('beforeTurn', turnOf('z1') as never));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4, 'level 2: 4d4, every die 1');
    await resetSlots(); f.teardown();
  });

  await check('Thunderwave: pushes a failed save 10 ft, upcast adds a d8, a save takes half and stays put', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const aim = { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 };
    await withDice(0, () => cast('Thunderwave', ['z1'], { ...aim, slotLevel: 2 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, 'level 2: 3d8');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 });
    f.aria.refillResources();
    await withDice(0.999, () => cast('Thunderwave', ['z1'], aim));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 - 8, 'saved: half of 2d8 maxed (16)');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 }, 'a successful save is not pushed');
    await resetSlots(); f.teardown();
  });

  await check('Witch Bolt: locked on its target hit or miss; later turns spend a Bonus Action for 1d12, no slot; it ends out of range', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const round = (n: number) => { f.enc.rounds.push(new Round(n)); f.aria.refillResources(); };
    round(1);
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21, 'level 2: 3d12, every die 7');
    const link = () => getCharacter(SLUG, idOf('Aria')).then(c => c!.conditions?.find(x => x.name === 'Concentrating')?.concentration);
    assert.deepStrictEqual((await link())?.targetIds, ['z1']);
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21, 'not on the turn it was cast');
    round(2);
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21 - 7, 'a later turn: 1d12 (7), automatic');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'it cost the Bonus Action');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'not the Action');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'and no second slot');
    round(3);
    dungeon.positions!.Aria = { gx: 0, gy: 5 }; dungeon.positions!.z1 = { gx: 13, gy: 5 }; // 65 ft
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21 - 7, 'out of range: nothing');
    assert.strictEqual(await link(), undefined, 'and the arc ends');
    await resetSlots(); f.teardown();
  });

  await check('Witch Bolt: a missed first attack still leaves the arc, so a later turn can use it', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    f.enc.rounds.push(new Round(1));
    await withDice(0, () => attackAt('Witch Bolt', ['z1'], 1)); // nat 1: miss
    assert.strictEqual(hpOf(f, 'z1'), 100, 'missed');
    f.enc.rounds.push(new Round(2)); f.aria.refillResources();
    await withDice(0, () => attackAt('Witch Bolt', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 99, 'the follow-up needs no roll: 1d12 (1)');
    await resetSlots(); f.teardown();
  });

  // ── Level 1 abjuration ──────────────────────────────────────────────────────────────────────────
  console.info('\nLevel 1 abjuration, over sockets');
  const creatureAttack = (f: ReturnType<typeof fight>, id: string, atk: { name: string; bonus: number; damage: string; damageType?: string; range?: number }) =>
    resolveCreatureAttack(SLUG, f.z[id]!, f.z[id]!.creature!, atk as never, f.aria, dungeon.positions!, dungeon.positions!.Aria);
  /** Answers the next reaction offer with `key`, remembering what was offered. */
  const answerReaction = (key: string) => {
    const offers: { options: { key?: string; spellName: string }[] }[] = [];
    const fn = (o: { requestId: string; options: { key?: string; spellName: string }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: key }); };
    aria.on('combat:reaction:offer', fn);
    return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
  };
  const chats: string[] = [];
  aria.on('chat:message', (m: { text: string }) => chats.push(m.text));
  await setLevel(5);
  await resetSlots();

  await check('Armor of Agathys: temp HP and cold retaliation both scale with the slot; ranged hits get nothing; it ends when the temp HP is gone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Armor of Agathys', [idOf('Aria')], { slotLevel: 3 });
    assert.strictEqual(f.aria.tempHp, 15, 'a level 3 slot: 15 temporary Hit Points');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'a melee hit costs the attacker 15 Cold (5 per level)');
    const tempLeft = f.aria.tempHp;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Bolt', bonus: 20, damage: '1d4', range: 60 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'a ranged attack roll is not answered');
    assert.ok(f.aria.tempHp < tempLeft);
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Big Bolt', bonus: 20, damage: '4d10', range: 60 })); // 24: strips the 12 left
    assert.strictEqual(f.aria.tempHp, 0);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'retaliateDamage'), 'the spell ended with the temp HP');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'so a later melee hit gets no retaliation');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); await resetSlots(); f.teardown();
  });

  const absorbed = async (f: ReturnType<typeof fight>) => {
    getStateEngine(SLUG).register(new RetaliationOfferHook({ id: 'reaction-broker:retaliate:aria', ownerId: idOf('Aria'), source: 'Reaction (retaliate)' }));
    const ans = answerReaction('Absorb Elements@2');
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Fire Bolt', bonus: 20, damage: '1d4', damageType: 'Fire' }); await sleep(1500); });
    ans.stop();
  };

  await check('Absorb Elements: resistance to the type, and a melee hit on your NEXT turn adds the dice — upcast adds a d6, a ranged hit does not use it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.rounds.push(new Round(1));
    await absorbed(f);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'damageResistance'), 'resistance to Fire');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the level 2 slot was spent');
    const armed = pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')];
    assert.ok(armed?.requiresMeleeHit && armed.validOnRound === 2, 'armed for her next turn, melee only');
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1')); // still round 1: not her next turn
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'this round does not use it up');
    f.enc.rounds.push(new Round(2)); f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1', { ...sword, range: 80, properties: ['ammunition'] }));
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'a ranged hit does not use it up');
    f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(hit.bonusDamage, 8, 'level 2: 2d6 extra, every die 4');
    assert.strictEqual(hit.bonusDamageType, 'Fire', 'of the triggering type');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'and the spell ends');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.teardown();
  });

  await check('Absorb Elements: not used by the next turn, it is gone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.rounds.push(new Round(1));
    await absorbed(f);
    f.enc.rounds.push(new Round(2)); f.enc.rounds.push(new Round(3)); f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!hit.bonusSpellName, 'two rounds on, the stored energy has gone');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')]);
    await resetSlots(); await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.teardown();
  });

  await check('Alarm: sounds for any creature entering the watched area, every time, but not for the caster or allies; it is gone when the spell runs out', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    await cast('Alarm', [], { originGx: 6, originGy: 5 });
    const trap = () => dungeon.entities.find(e => e.type === 'trap' && e.name === 'Alarm');
    assert.ok(trap(), 'placed');
    assert.ok(trap()!.expiresAtSecs, 'with an 8-hour life');
    chats.length = 0;
    await checkTrapAt(SLUG, 7, 6, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 1, 'an enemy steps in: the caster is told');
    assert.ok(trap(), 'and it is still there');
    await checkTrapAt(SLUG, 6, 5, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'every time');
    await checkTrapAt(SLUG, 6, 5, idOf('Aria'), 'Aria', true); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'the caster does not set it off');
    await checkTrapAt(SLUG, 13, 9, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'outside the area: nothing');
    trap()!.expiresAtSecs = 1; // the spell has run out
    await checkTrapAt(SLUG, 6, 5, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'expired: silent');
    assert.ok(!trap(), 'and removed');
    dungeon.entities = []; await resetSlots(); f.teardown();
  });

  await check('Snare: a Small to Large creature that fails the save is Restrained with an end-of-turn Dex save; Huge ones never set it off', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 9, gy: 6 } }, false, { z2: 'Huge' });
    await cast('Snare', [], { originGx: 5, originGy: 5 });
    const trap = () => dungeon.entities.find(e => e.type === 'trap' && e.name === 'Snare');
    assert.ok(trap(), 'placed');
    assert.ok((await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.name === 'Rope')!.quantity === 4, 'the rope is consumed');
    await withDice(0, () => checkTrapAt(SLUG, 5, 5, 'z2', 'z2', false));
    assert.ok(trap(), 'a Huge creature does not spring it');
    await withDice(0, () => checkTrapAt(SLUG, 5, 5, 'z1', 'z1', false));
    assert.ok(!trap(), 'a Large or smaller one does');
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'), 'restrained');
    await withDice(0, () => getStateEngine(SLUG).trigger('afterTurn', turnOf('z1') as never)); // end of its turn: a failed Dex save
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'), 'a failed save leaves it hanging');
    await withDice(0.999, () => getStateEngine(SLUG).trigger('afterTurn', turnOf('z1') as never));
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'), 'a successful one frees it');
    dungeon.entities = []; await resetSlots(); f.teardown();
  });

  await check('Snare: an Intelligence (Arcana) check against the spell save DC frees the creature', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    await cast('Snare', [], { originGx: 5, originGy: 5 });
    await withDice(0, () => checkTrapAt(SLUG, 5, 5, 'z1', 'z1', false));
    const hook = getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage')[0] as unknown as { attemptEscape: (e: unknown) => Promise<{ succeeded: boolean } | null> };
    const failed = await withDice(0, () => hook.attemptEscape(getStateEngine(SLUG)));
    assert.strictEqual(failed?.succeeded, false);
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'));
    const freed = await withDice(0.999, () => hook.attemptEscape(getStateEngine(SLUG)));
    assert.strictEqual(freed?.succeeded, true);
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'));
    dungeon.entities = []; await resetSlots(); f.teardown();
  });

  await check('Cure Wounds and Healing Word: 2d8 / 2d4 + modifier, plus one die set per slot level above 1', async () => {
    const f = fight({}, true);
    f.bex!.currentHp = 1;
    await withDice(0.5, () => cast('Cure Wounds', [idOf('Bex')], { slotLevel: 3 }));
    assert.strictEqual(f.bex!.currentHp, 1 + 6 * 5 + 3, 'level 3: 6d8 (5 each) + Int 3');
    f.bex!.currentHp = 1; f.aria.refillResources();
    await withDice(0.5, () => cast('Healing Word', [idOf('Bex')], { slotLevel: 2 }));
    assert.strictEqual(f.bex!.currentHp, 1 + 4 * 3 + 3, 'level 2: 4d4 (3 each) + Int 3');
    f.bex!.currentHp = 40; await resetSlots(); f.teardown();
  });

  await check('Mage Armor: base AC 13 + Dex while unarmored, and nothing once armor is worn', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const acNow = async () => { await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d1' })); return (swings.at(-1) as { ac: number }).ac; };
    const before = await acNow();
    await cast('Mage Armor', [idOf('Aria')]);
    assert.strictEqual(await acNow(), 13, `base 13 + Dex 0 (was ${before})`);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), { ...new LeatherArmour(), id: 'leather' }], equipment: { ...c.equipment, body: 'leather' } }));
    assert.strictEqual(await acNow(), 11, 'in leather armour (11 + Dex 0) the spell adds nothing');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== 'leather'), currentHp: 40 }));
    await resetSlots(); f.teardown();
  });

  await check('Shield: a reaction that turns the triggering hit into a miss, and Magic Missile does nothing to you', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    getStateEngine(SLUG).register(new ReactionOfferHook({ id: 'reaction-broker:defend:aria', ownerId: idOf('Aria'), source: 'Reaction (defend)' }));
    const ans = answerReaction('Shield');
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d4' }); await sleep(1500); }); // 11 vs AC 10: a hit, vs 15: a miss
    ans.stop();
    assert.strictEqual(f.aria.currentHp, 40, 'the attack missed');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'a level 1 slot');
    assert.strictEqual(f.aria.reactionsRemaining, 0);
    const ctx = await getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: idOf('Aria'), targetName: 'Aria', amount: 5, damageType: 'Force', sourceName: 'Magic Missile' } as never);
    assert.strictEqual(ctx.amount, 0, 'no damage from Magic Missile');
    await resetSlots(); f.teardown();
  });

  await check('Shield of Faith: +2 AC on the target for as long as you concentrate', async () => {
    const f = fight({ z1: { gx: 3, gy: 6 } }, true);
    await cast('Shield of Faith', [idOf('Bex')]);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Bex'), 'acModifier'), '+2 AC on Bex');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Bex'), 'acModifier'), 'gone when concentration is');
    await resetSlots(); f.teardown();
  });

  await check('Sanctuary: an attacker must pass a Wisdom save or lose the attack; it ends when the warded creature acts', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Sanctuary', [idOf('Aria')]);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'sanctuaryWard'));
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' })); // hit, but a failed Wis save loses it
    assert.strictEqual(f.aria.currentHp, 40, 'the attack was lost');
    f.aria.refillResources();
    await withDice(0.999, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' })); // passes the save
    assert.ok(f.aria.currentHp < 40, 'a passed save lets it through');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.aria.currentHp = 40;
    await withDice(0.5, () => cast('Burning Hands', ['z1'], { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'sanctuaryWard'), 'casting a spell ends it');
    await resetSlots(); f.teardown();
  });

  await check('Wardaway: damage upcasts, a failed save halves Speed and allows an action or a bonus action, Constructs and Undead automatically succeed', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 6 } }, false, {}, { types: { z2: 'Construct' } });
    await withDice(0, () => cast('Wardaway', ['z1'], { slotLevel: 3 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 6, 'level 3: 6d4, every die 1');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 15, 'Speed halved');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'linkedActionEconomy'), 'an action or a bonus action, not both');
    f.aria.refillResources();
    await withDice(0, () => cast('Wardaway', ['z2'], { slotLevel: 3 }));
    assert.strictEqual(hpOf(f, 'z2'), 100 - 3, 'a Construct succeeds automatically: half damage');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z2', 30), 30, 'and keeps its Speed');
    await resetSlots(); f.teardown();
  });


  await check('Reaction spells cannot be cast by hand: nothing happens, nothing is spent', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Shield', [idOf('Aria')]);
    await cast('Hellish Rebuke', ['z1']);
    await cast('Absorb Elements', [idOf('Aria')], { chosenDamageType: 'Fire' });
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'acModifier'), 'no Shield');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no Hellish Rebuke');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'no stored Absorb Elements');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot spent');
    await resetSlots(); f.teardown();
  });

  await check('Chaos Bolt: the damage type comes from the d8, never from a picker', async () => {
    assert.strictEqual(spellOf('Chaos Bolt').combat!.onHit![0]!.damageTypeOptions, undefined, 'nothing for the sheet to offer');
    const f = fight({ z1: { gx: 4, gy: 5 } });
    await withDice(0.5, () => attackAt('Chaos Bolt', ['z1'], 1, { chosenDamageType: 'Acid' })); // a stale client pick is ignored: the d8 shows 5
    assert.strictEqual((swingsSpell.at(-1) as { damageType?: string }).damageType, 'Lightning', 'd8 5 = Lightning');
    await resetSlots(); f.teardown();
  });

  await check('AI party members cast only what they can give a click for: an attack roll, one target, themselves, or a template placed over a target', async () => {
    const route = (n: string) => aiCastRoute(spellOf(n));
    assert.strictEqual(route('Witch Bolt'), 'attack');
    assert.strictEqual(route('Burning Hands'), 'area', 'a template the AI places over its target');
    assert.strictEqual(route('Guiding Bolt'), 'attack');
    assert.strictEqual(route('Wardaway'), 'target', 'a save spell now rolls a save, not an attack');
    assert.strictEqual(route('Cure Wounds'), 'target');
    assert.strictEqual(route('Armor of Agathys'), 'self');
    assert.strictEqual(route('Thunderous Smite'), 'self', 'queued for the next swing');
    for (const n of ['Snare', 'Alarm', 'Divine Smite', 'Searing Smite', 'Shield', 'Absorb Elements', 'Hellish Rebuke', 'Ceremony']) {
      assert.strictEqual(route(n), undefined, `${n} needs a template, a trigger, or a swing the AI cannot give`);
    }
  });

  await check('AI-cast area spell: aimed at a target, hits everyone in the template — its own side and the party too — and not the caster; the same save and damage as a click', async () => {
    const f = fight({ z1: { gx: 5, gy: 6 } }, true);
    dungeon.positions!.Aria = { gx: 3, gy: 6 }; // in the cone, between Bex and the zombie
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!], round: 1 };
    const spell = spellOf('Burning Hands');
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const placed = areaPlan(bex, spell, ctx as never);
    assert.deepStrictEqual(placed?.inside.map(p => p.id).sort(), [idOf('Aria'), 'z1'].sort(), 'the zombie cannot be reached without Aria, who stands in front of it: the cone covers both, not Bex');
    await withDice(0, () => executeDirective(SLUG, f.bex!, bex, { kind: 'castSpell', spellName: 'Burning Hands' } as never, f.z.z1!, ctx as never));
    await sleep(1500);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, 'the zombie failed its Dex save: 3d6, every die 1');
    assert.strictEqual(f.aria.currentHp, 40 - 3, 'and so did Aria, who stood in the cone');
    assert.strictEqual(f.bex!.currentHp, 40, 'the caster is not in her own cone');
    f.teardown();
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 }));
  });


  await check('AI-cast area spell: of every legal placement it takes the one that catches the most enemies, not just the one at its first target', async () => {
    // Bex (2,6). z1 is alone to the north-east; z2 and z3 sit together to the south-east, a quarter-turn away: no cone holds all three.
    const f = fight({ z1: { gx: 4, gy: 4 }, z2: { gx: 4, gy: 8 }, z3: { gx: 3, gy: 9 } }, true);
    dungeon.positions!.Aria = { gx: 0, gy: 0 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.z2!, f.z.z3!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const placed = areaPlan(bex, spellOf('Burning Hands'), ctx as never);
    assert.deepStrictEqual(placed?.inside.map(p => p.id).sort(), ['z2', 'z3'], 'aimed south-east: two enemies beat the lone one');
    assert.strictEqual(placed?.hostiles, 2);
    await withDice(0, () => executeDirective(SLUG, f.bex!, bex, { kind: 'castSpell', spellName: 'Burning Hands' } as never, f.z.z1!, ctx as never));
    await sleep(2000);
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [100, 97, 97], 'the cast went where the plan said');
    f.teardown();
  });

  await check('AI-cast area spell: a sphere is centred where it catches the most, within range and in sight, and a wall shelters what is behind it', async () => {
    // Entangle-shaped probe on a point-origin area: Faerie Fire has no damage, so borrow the geometry with a damaging stand-in.
    const stand = { ...spellOf('Faerie Fire'), combat: { ...spellOf('Faerie Fire').combat!, onHit: [{ type: 'damage', damageType: 'Fire', scaling: { mode: 'spell-slot', base: '2d6', tiers: [] } }] } } as never as Spell;
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 5 }, z3: { gx: 10, gy: 5 }, z4: { gx: 3, gy: 9 } }, true);
    dungeon.positions!.Aria = { gx: 0, gy: 0 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.z2!, f.z.z3!, f.z.z4!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const placed = areaPlan(bex, stand, ctx as never);
    assert.deepStrictEqual(placed?.inside.map(p => p.id).sort(), ['z1', 'z2', 'z3'], 'a 20 ft cube over the cluster of three, not the lone z4');
    const wall: [number, number][] = [[9, 4], [9, 5], [9, 6]];
    withWall(wall);
    const sheltered = areaPlan(bex, stand, ctx as never);
    assert.ok(!sheltered || !sheltered.inside.some(p => p.id === 'z2' || p.id === 'z3') || sheltered.hostiles <= 2, 'the wall splits the cluster: the cube cannot count what it shelters');
    clearWall(wall); f.teardown();
  });
  await check('AI-cast area spell: worth casting only if it hurts the other side more than our own; out of the template, never', async () => {
    const f = fight({ z1: { gx: 5, gy: 6 }, a1: { gx: 4, gy: 6 } }, true, {}, { allies: ['a1'] });
    dungeon.positions!.Aria = { gx: 3, gy: 6 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.a1!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const score = (target: Participant) => scoreDirective({ directive: { kind: 'castSpell', spellName: 'Burning Hands' } as never, target }, bex, ctx as never);
    assert.strictEqual(score(f.z.z1!), 0, 'one enemy against two friends in the cone: not worth it');
    dungeon.positions!.Aria = { gx: 2, gy: 4 }; dungeon.positions!.a1 = { gx: 2, gy: 7 }; // friends out of the way
    assert.ok(score(f.z.z1!) > 0, 'a clean cone is');
    dungeon.positions!.z1 = { gx: 9, gy: 6 }; // 35 ft: beyond a 15 ft cone
    assert.strictEqual(score(f.z.z1!), 0, 'a target the cone cannot reach');
    f.teardown();
  });
  await check('Protection from Evil and Good: disadvantage on attacks by the listed types only; the Holy Water is consumed', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }, false, {}, { types: { z1: 'Undead' } });
    await cast('Protection from Evil and Good', [idOf('Aria')]);
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.name === 'Holy Water')!.quantity, 4);
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d4' }));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'an Undead attacker');
    await withDice(0.5, () => creatureAttack(f, 'z2', { name: 'Slam', bonus: 0, damage: '1d4' }));
    assert.notStrictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'a Humanoid is not hindered');
    await resetSlots(); await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.aria.currentHp = 40; f.teardown();
  });

  // ── Level 1 enchantment ─────────────────────────────────────────────────────────────────────────
  console.info('\nLevel 1 enchantment, over sockets');
  const saveResults: { outcomes: { targetId: string; saved: boolean; breakdown: { mode: string } }[] }[] = [];
  aria.on('combat:spell:save:result', (r: (typeof saveResults)[number]) => saveResults.push(r));
  /** A cast at a chosen slot level. */
  const castAt = async (spell: string, targetIds: string[], slotLevel: number, extra: Record<string, unknown> = {}) => {
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel, targetIds, ...extra });
    await sleep(1500 + 500 * targetIds.length);
  };
  const conditionsOf = (f: { z: Record<string, Participant> }, id: string) => f.z[id]!.creature!.conditions.map(c => c.name);
  const startRound = (f: ReturnType<typeof fight>, n = 1) => { f.enc.rounds.push(new Round(n)); f.aria.refillResources(); };
  /** What the engine does when `id`'s turn starts / ends. */
  const beginTurn = (id: string, round = 1, isPlayer = false) => getStateEngine(SLUG).trigger('beforeTurn', { participantId: id, participantName: id, isPlayer, round });
  const endTurn = (id: string, round = 1, isPlayer = false) => getStateEngine(SLUG).trigger('afterTurn', { participantId: id, participantName: id, isPlayer, round });
  await setLevel(5);
  await resetSlots();

  await check('Animal Friendship: only a Beast is a legal target (refused, nothing spent); a failed save charms it; the caster\'s allies damaging it ends the spell, other damage does not', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } }, true, {}, { types: { z1: 'Beast', z2: 'Humanoid' } });
    await withDice(0, () => cast('Animal Friendship', ['z2']));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'not a Beast: refused');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'and no slot was spent');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'nor the Action');
    await withDice(0, () => cast('Animal Friendship', ['z1']));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Charmed']);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: 'z2' });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Charmed'], 'damage from a creature that is not on the caster\'s side does not end it');
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Bex') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'an ally of the caster damaging it ends the spell');
    f.aria.refillResources();
    await withDice(0, () => cast('Animal Friendship', ['z1']));
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'and so does the caster');
    await resetSlots(); f.teardown();
  });

  await check('Animal Friendship: each slot level above 1 adds a Beast; a client cannot send more targets than the slot buys', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 }, z3: { gx: 4, gy: 7 } }, false, {}, { types: { z1: 'Beast', z2: 'Beast', z3: 'Beast' } });
    await withDice(0, () => castAt('Animal Friendship', ['z1', 'z2', 'z3'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [['Charmed'], [], []], 'a 1st-level slot: one Beast');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Animal Friendship', ['z1', 'z2', 'z3'], 3));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [['Charmed'], ['Charmed'], ['Charmed']], 'a 3rd-level slot: three');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots(); f.teardown();
  });

  await check('Charm Person: Humanoids only; Advantage on the save when you are fighting it, none against a bystander; allies and the caster ending it', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 }, a1: { gx: 5, gy: 6 } }, true, {}, { allies: ['a1'], types: { z1: 'Humanoid', z2: 'Beast', a1: 'Humanoid' } });
    await withDice(0, () => cast('Charm Person', ['z2']));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'a Beast is not a legal target');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    saveResults.length = 0;
    await withDice(0.5, () => cast('Charm Person', ['z1']));
    assert.strictEqual(saveResults.at(-1)!.outcomes[0]!.breakdown.mode, 'advantage', 'it is fighting us');
    f.aria.refillResources();
    await withDice(0.5, () => cast('Charm Person', ['a1']));
    assert.notStrictEqual(saveResults.at(-1)!.outcomes[0]!.breakdown.mode, 'advantage', 'a creature on our side is not being fought');
    await withDice(0, async () => { f.aria.refillResources(); await cast('Charm Person', ['z1']); });
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Charmed']);
    assert.ok(charmerIds(SLUG, 'z1').includes(idOf('Aria')), 'it is charmed by Aria');
    const told: string[] = []; aria.on('chat:message', (m: { text: string }) => told.push(m.text));
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Bex') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'an ally damaging it ends the charm');
    assert.ok(told.some(t => t.includes('realizes') && t.includes('charmed')), 'and it knows it was charmed');
    await resetSlots(); f.teardown();
  });

  await check('Charm Person: one more Humanoid per slot level above 1, never more than the slot buys', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } }, false, {}, { types: { z1: 'Humanoid', z2: 'Humanoid' } });
    await withDice(0, () => castAt('Charm Person', ['z1', 'z2'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Charmed'], []], 'a 1st-level slot: one');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Charm Person', ['z1', 'z2'], 2));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Charmed'], ['Charmed']], 'a 2nd-level slot: two');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots(); f.teardown();
  });

  await check('Sleep: Incapacitated until the end of its next turn, then a second save — fail and it is Unconscious (Speed 0) for the duration; pass and the spell ends on it', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 7 } }); startRound(f);
    await withDice(0, () => cast('Sleep', ['z1'], { originGx: 8, originGy: 5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Incapacitated'], 'first stage');
    assert.strictEqual(f.z.z1!.actionsRemaining, 0, 'no actions');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 30, '2024 Incapacitated takes actions and reactions, not Speed');
    await withDice(0, () => endTurn('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Unconscious'], 'it failed the second save: Unconscious, no longer merely Incapacitated');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 0, 'Unconscious: Speed 0');
    f.z.z1!.refillResources();
    await runEnemyAI(SLUG, f.z.z1!);
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 8, gy: 5 }, 'an Unconscious zombie does not walk');
    assert.strictEqual(f.aria.currentHp, 40, 'nor attack');
    await withDice(0.999, () => endTurn('z1', 2));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Unconscious'], 'there is no third save: it lasts the duration');
    // Passing the second save ends it.
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); f.aria.refillResources();
    await withDice(0, () => cast('Sleep', ['z2'], { originGx: 8, originGy: 7 }));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Incapacitated']);
    await withDice(0.999, () => endTurn('z2'));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'a passed second save: it wakes');
    await resetSlots(); f.teardown();
  });

  await check('Sleep: damage wakes only the target it hit (the caster keeps concentrating for the rest); someone within 5 ft can shake it awake with an action', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 9, gy: 6 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 4, gy: 6 };
    await withDice(0, () => cast('Sleep', ['z1', 'z2'], { originGx: 3, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Incapacitated'], ['Incapacitated']], 'both in the 5 ft sphere');
    await withDice(0, () => endTurn('z1')); await withDice(0, () => endTurn('z2'));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Unconscious'], ['Unconscious']]);
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'damage ends it on that creature');
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Unconscious'], 'and not on the other');
    const link = () => getCharacter(SLUG, idOf('Aria')).then(c => c!.conditions?.find(x => x.name === 'Concentrating')?.concentration);
    assert.ok(await link(), 'one creature still sleeps, so Aria still concentrates');
    // Bex is within 5 ft of z2: shaking it awake costs her action.
    const bex = f.bex!; bex.refillResources();
    assert.strictEqual(await resolveShake(SLUG, idOf('Bex'), 'z2'), true);
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'shaken awake');
    assert.strictEqual(bex.actionsRemaining, 0, 'it cost her action');
    assert.strictEqual(await link(), undefined, 'nobody sleeps any more: the spell is over');
    // Out of reach and nothing-to-wake are refused without spending anything.
    bex.refillResources(); dungeon.positions!.Bex = { gx: 0, gy: 0 };
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); f.aria.refillResources();
    await withDice(0, () => cast('Sleep', ['z3'], { originGx: 9, originGy: 6 }));
    assert.strictEqual(await resolveShake(SLUG, idOf('Bex'), 'z3'), false, 'too far away');
    assert.strictEqual(bex.actionsRemaining, 1, 'and nothing was spent');
    await resetSlots(); f.teardown();
  });

  await check('Sleep: creatures that do not sleep (Undead, Constructs, elves) automatically succeed; allies are left out of "creatures of your choice"', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 6 }, a1: { gx: 9, gy: 5 }, elf: { gx: 9, gy: 6 } }, false, {}, { allies: ['a1'], types: { z1: 'Undead', z2: 'Humanoid', a1: 'Humanoid', elf: 'Humanoid' } });
    await withDice(0, () => cast('Sleep', ['z1', 'z2', 'a1', 'elf'], { originGx: 8, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'a1'), conditionsOf(f, 'elf')], [[], ['Incapacitated'], [], []], 'only the sleeper: not the Undead, not our own, not the elf');
    await resetSlots(); f.teardown();
  });

  await check("Tasha's Hideous Laughter: Prone and Incapacitated, can't stand up; each hit prompts a save with Advantage; the end-of-turn save has none; success ends the spell", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    const rolls: { label: string; breakdown: { mode: string } }[] = [];
    const onRoll = (r: (typeof rolls)[number]) => rolls.push(r); aria.on('combat:roll', onRoll);
    await withDice(0, () => cast("Tasha's Hideous Laughter", ['z1']));
    assert.deepStrictEqual(conditionsOf(f, 'z1').sort(), ['Incapacitated', 'Prone']);
    await autoStandUp(SLUG, f.z.z1!, 30);
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), "it can't end the Prone condition on itself");
    await withDice(0, () => endTurn('z1')); await sleep(300);
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'failed the end-of-turn save');
    assert.notStrictEqual(rolls.at(-1)!.breakdown.mode, 'advantage', 'the turn-end save is a plain one');
    await withDice(0, async () => { await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') }); await sleep(500); });
    assert.strictEqual(rolls.at(-1)!.breakdown.mode, 'advantage', 'a save after taking damage has Advantage');
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'which it failed');
    await withDice(0.999, async () => { await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') }); await sleep(500); });
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'a successful save ends the spell');
    const link = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(x => x.name === 'Concentrating');
    assert.strictEqual(link, undefined, 'and the caster stops concentrating');
    aria.off('combat:roll', onRoll);
    await resetSlots(); f.teardown();
  });

  await check("Tasha's Hideous Laughter: an extra creature per slot level above 1, never more than the slot buys", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } });
    await withDice(0, () => castAt("Tasha's Hideous Laughter", ['z1', 'z2'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1').length > 0, conditionsOf(f, 'z2').length > 0], [true, false], 'a 1st-level slot: one creature');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } });
    await withDice(0, () => castAt("Tasha's Hideous Laughter", ['z1', 'z2'], 2));
    assert.deepStrictEqual([conditionsOf(g, 'z1').length > 0, conditionsOf(g, 'z2').length > 0], [true, true], 'a 2nd-level slot: two');
    await resetSlots(); g.teardown();
  });

  /** Starts `id`'s turn the way the lifecycle does: refill, then what holds it takes back, then its start-of-turn hooks. */
  const startTurnOf = async (f: ReturnType<typeof fight>, id: string, round = 1) => {
    const p = f.enc.findParticipant(id)!;
    p.refillResources();
    await enforceActionLocks(SLUG, id);
    await beginTurn(id, round, p.isPlayer);
    return p;
  };
  const cellDist = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

  await check('Command, Halt: nothing happens at once; on its next turn it has no action, Bonus Action or movement; the turn after is its own', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Halt' }));
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 30, 'not until its turn');
    const z = await startTurnOf(f, 'z1');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 0, 'no movement');
    assert.strictEqual(z.actionsRemaining + z.bonusActionsRemaining, 0, 'no action or Bonus Action');
    assert.ok(z.reactionsRemaining > 0, 'a Reaction is still its own');
    await runEnemyAI(SLUG, z); await sleep(1200);
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 6, gy: 5 }, 'it does not move');
    assert.strictEqual(f.aria.currentHp, 40, 'or attack');
    startRound(f, 2); await startTurnOf(f, 'z1', 2);
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 30, 'the next turn is free again');
    assert.strictEqual(f.z.z1!.actionsRemaining, 1);
    await resetSlots(); f.teardown();
  });

  await check('Command, Approach and Flee: on its turn it moves toward you (stopping within 5 ft) or as far from you as its Speed allows, and the turn ends', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 5, gy: 7 } }); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Approach' }));
    await startTurnOf(f, 'z1');
    assert.strictEqual(cellDist(dungeon.positions!.z1!, dungeon.positions!.Aria!), 1, 'it walked up and stopped within 5 ft');
    assert.strictEqual(f.z.z1!.actionsRemaining, 0, 'and its turn is over');
    f.aria.refillResources();
    await withDice(0, () => cast('Command', ['z2'], { chosenCommand: 'Flee' }));
    const before = cellDist(dungeon.positions!.z2!, dungeon.positions!.Aria!);
    await startTurnOf(f, 'z2');
    assert.ok(cellDist(dungeon.positions!.z2!, dungeon.positions!.Aria!) >= before + 5, `it ran: ${JSON.stringify(dungeon.positions!.z2)}`);
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z2', 30), 0, 'and has no movement left');
    await resetSlots(); f.teardown();
  });

  await check('Command, Grovel and Drop: Prone arrives on its turn, not before; Drop empties a player\'s hands; both end the turn; a made save does nothing', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 } }, true); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Grovel' }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'it hears the command now but obeys on its turn');
    const z = await startTurnOf(f, 'z1');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Prone']);
    assert.strictEqual(z.actionsRemaining, 0, 'Grovel ends its turn');
    f.aria.refillResources();
    await withDice(0, () => cast('Command', [idOf('Bex')], { chosenCommand: 'Drop' }));
    assert.strictEqual((await getCharacter(SLUG, idOf('Bex')))!.equipment?.mainHand, 'longsword', 'not yet');
    const bex = await startTurnOf(f, idOf('Bex'));
    assert.strictEqual((await getCharacter(SLUG, idOf('Bex')))!.equipment?.mainHand, undefined, 'she let go of her sword');
    assert.strictEqual(bex.actionsRemaining, 0, 'and her turn is over');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Command', ['z2'], { chosenCommand: 'Grovel' }));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'forcedTurn').length, 0, 'it made its save');
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, equipment: { mainHand: 'longsword' } }));
    await resetSlots(); f.teardown();
  });

  await check('Command: only one of its five words — anything else is refused before a slot or action is spent', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Dance' }));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'forcedTurn').length, 0);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual(f.aria.actionsRemaining, 1);
    await resetSlots(); f.teardown();
  });

  await check('Command: one more creature per slot level above 1, never more than the slot buys', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 }, z3: { gx: 6, gy: 7 } });
    await withDice(0, () => castAt('Command', ['z1', 'z2', 'z3'], 1, { chosenCommand: 'Halt' }));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'forcedTurn').length), [1, 0, 0], 'a 1st-level slot: one creature');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Command', ['z1', 'z2', 'z3'], 3, { chosenCommand: 'Halt' }));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'forcedTurn').length), [1, 1, 1], 'a 3rd-level slot: three');
    await resetSlots(); f.teardown();
  });

  await check('Dissonant Whispers: psychic damage (half on a save), upcast +1d6 a level; a failed save sends it running with its Reaction, without provoking, and only if it has one', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 6 } }); startRound(f);
    await withDice(0, () => cast('Dissonant Whispers', ['z1']));
    assert.strictEqual(100 - hpOf(f, 'z1'), 3, '3d6, every die 1');
    assert.ok(cellDist(dungeon.positions!.z1!, dungeon.positions!.Aria!) >= 7, `it ran away: ${JSON.stringify(dungeon.positions!.z1)}`);
    assert.strictEqual(f.z.z1!.reactionsRemaining, 0, 'using its Reaction');
    assert.strictEqual(f.aria.reactionsRemaining, 1, 'and nobody got an Opportunity Attack on the way');
    f.aria.refillResources(); f.z.z2!.reactionsRemaining = 0;
    await withDice(0, () => castAt('Dissonant Whispers', ['z2'], 3));
    assert.strictEqual(100 - hpOf(f, 'z2'), 5, 'a 3rd-level slot: 5d6');
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 4, gy: 6 }, 'no Reaction left, so it stays put');
    f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; f.z.z1!.reactionsRemaining = 1; f.z.z1!.creature!.currentHp = 100;
    await withDice(0.999, () => cast('Dissonant Whispers', ['z1']));
    assert.strictEqual(100 - hpOf(f, 'z1'), 9, 'a made save: half of 18');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 3, gy: 5 }, 'and it stays');
    assert.strictEqual(f.z.z1!.reactionsRemaining, 1, 'with its Reaction');
    await resetSlots(); f.teardown();
  });

  await check('Dissonant Whispers: a player who fails runs too, and loses the Reaction', async () => {
    const f = fight({}, true); startRound(f);
    dungeon.positions!.Bex = { gx: 4, gy: 5 };
    await withDice(0, () => cast('Dissonant Whispers', [idOf('Bex')]));
    assert.ok(cellDist(dungeon.positions!.Bex!, dungeon.positions!.Aria!) >= 7, `${JSON.stringify(dungeon.positions!.Bex)}`);
    assert.strictEqual(f.bex!.reactionsRemaining, 0);
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, currentHp: 40 })); f.bex!.currentHp = 40;
    await resetSlots(); f.teardown();
  });

  await check('Compelled Duel: Disadvantage on its attacks against anyone but you; it cannot willingly move more than 30 ft away', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }, true); startRound(f);
    await withDice(0, () => cast('Compelled Duel', ['z1']));
    assert.ok(getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length === 1, 'tethered');
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.notStrictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'against the one who called the duel');
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.bex!, dungeon.positions!, dungeon.positions!.Bex));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'against anyone else');
    assert.ok(tetherBlocks(SLUG, 'z1', { gx: 13, gy: 5 }), 'a space 55 ft off is out');
    assert.strictEqual(tetherBlocks(SLUG, 'z1', { gx: 8, gy: 5 }), undefined, 'one 30 ft off is fine');
    const end = await walkParticipant(SLUG, z, { gx: 4, gy: 5 }, 'retreat', dungeon.positions!.Aria!, 30, 0, undefined);
    assert.strictEqual(end.gx, 8, 'running from Aria it stops at the end of the leash');
    await resetSlots(); f.teardown();
  });

  await check("Compelled Duel: the real end of the caster's turn checks the distance (advanceTurn), and a creature next to them keeps it going", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await withDice(0, () => cast('Compelled Duel', ['z1']));
    await advanceTurn(SLUG, f.enc); await sleep(300);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length, 1, 'z1 is 10 ft away: still tethered');
    f.teardown(); await sleep(1500); // z1's turn timer (runEnemyAI, 800 ms) must fire against the torn-down fight, not the next one
    const g = fight({ z1: { gx: 4, gy: 5 } }); startRound(g);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); g.aria.refillResources();
    await withDice(0, () => cast('Compelled Duel', ['z1']));
    dungeon.positions!.z1 = { gx: 13, gy: 5 };
    await advanceTurn(SLUG, g.enc); await sleep(300);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length, 0, 'z1 is 55 ft away when her turn ends: the duel is over');
    g.teardown(); await sleep(1500); await resetSlots();
  });

  await check('Compelled Duel ends: an ally damages it, you attack or cast on someone else, or you end a turn 30+ ft from it — but not when you hurt it yourself', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } }, true); startRound(f);
    const duel = async () => { await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); f.aria.refillResources(); await withDice(0, () => cast('Compelled Duel', ['z1'])); return () => getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length; };
    const duelling = async () => !!(await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(c => c.name === 'Concentrating');
    let held = await duel();
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') }); await sleep(300);
    assert.strictEqual(held(), 1, 'you hurting it yourself does not end it');
    await plainSwing('z1');
    assert.strictEqual(held(), 1, 'nor attacking it');
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Bex') }); await sleep(300);
    assert.strictEqual(held(), 0, 'an ally damaging it does');
    assert.strictEqual(await duelling(), false, 'and ends the concentration');
    held = await duel();
    await plainSwing('z2');
    assert.strictEqual(held(), 0, 'an attack roll against another creature ends it');
    held = await duel();
    await withDice(0.5, () => cast('Command', ['z2'], { chosenCommand: 'Halt' }));
    assert.strictEqual(held(), 0, 'a spell on an enemy other than the target ends it');
    held = await duel();
    dungeon.positions!.z1 = { gx: 13, gy: 5 };
    await endTethersAtTurnEnd(SLUG, idOf('Aria'));
    assert.strictEqual(held(), 0, 'ending your turn 30+ ft from it ends it');
    await resetSlots(); f.teardown();
  });

  await check('Bane: a failed Charisma save puts -1d4 on its attack rolls and saves for the duration; a made save leaves it alone; it ends with the concentration; upcast adds a creature per level', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 }, z3: { gx: 4, gy: 7 }, z4: { gx: 4, gy: 8 } }); startRound(f);
    await withDice(0, () => castAt('Bane', ['z1', 'z2', 'z3', 'z4'], 1));
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [1, 1, 1, 0], 'a 1st-level slot: up to three creatures');
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.ok(swings.at(-1)!.breakdown.modifiers.some(m => m.label.includes('Bane') && m.value < 0), `its attack roll carries the penalty: ${JSON.stringify(swings.at(-1)!.breakdown.modifiers)}`);
    const save = await withDice(0.5, () => rollSavingThrow(SLUG, 'z2', 'wis', 10));
    assert.ok(save.breakdown!.modifiers.some(m => m.label.includes('Bane') && m.value < 0), 'and its saving throws');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z4', 'rollModifier').length, 0, 'the fourth was never a target');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [0, 0, 0], 'it ends with the concentration');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Bane', ['z1', 'z2', 'z3', 'z4'], 2));
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [1, 1, 1, 1], 'a 2nd-level slot: four');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await getStateEngine(SLUG).trigger('beforeRound', { round: 11 }, new Set(['z1', 'z2', 'z3', 'z4']));
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [0, 0, 0, 0], 'it lapses after a minute (10 rounds)');
    await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => cast('Bane', ['z1']));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'rollModifier').length, 0, 'a made save: nothing');
    await resetSlots(); f.teardown();
  });

  await check('Bless: +1d4 on the blessed creatures\' attack rolls and saves; three at 1st level, one more per slot level; it ends with the concentration', async () => {
    const f = fight({ a1: { gx: 3, gy: 4 }, a2: { gx: 3, gy: 7 }, z1: { gx: 6, gy: 5 } }, true, {}, { allies: ['a1', 'a2'] }); startRound(f);
    await castAt('Bless', [idOf('Aria'), idOf('Bex'), 'a1', 'a2'], 1);
    const blessed = (id: string) => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length;
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex'), 'a1', 'a2'].map(blessed), [1, 1, 1, 0], 'a 1st-level slot: three');
    f.aria.refillResources();
    const swing = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(swing.breakdown.modifiers.some(m => m.label.includes('Bless') && m.value > 0), 'her attack roll carries the die');
    const save = await withDice(0.5, () => rollSavingThrow(SLUG, idOf('Bex'), 'dex', 10));
    assert.ok(save.breakdown!.modifiers.some(m => m.label.includes('Bless') && m.value > 0), 'and a blessed ally\'s save');
    await resetSlots(); f.aria.refillResources();
    await castAt('Bless', [idOf('Aria'), idOf('Bex'), 'a1', 'a2'], 2);
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex'), 'a1', 'a2'].map(blessed), [1, 1, 1, 1], 'a 2nd-level slot: four');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex'), 'a1', 'a2'].map(blessed), [0, 0, 0, 0], 'ends with the concentration');
    await resetSlots(); f.teardown();
  });

  await check('Heroism: immune to Frightened (one already on it goes) and temp HP equal to the casting modifier at the start of each turn, not stacking; one more creature per slot level', async () => {
    const f = fight({}, true); startRound(f);
    await applyCondition(SLUG, idOf('Bex'), 'Frightened');
    await cast('Heroism', [idOf('Bex')]);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(idOf('Bex'), 'conditionImmunity').length, 1);
    const frightened = async () => ((await getCharacter(SLUG, idOf('Bex')))!.conditions ?? []).some(c => c.name === 'Frightened');
    assert.strictEqual(await frightened(), false, 'the Frightened it had is gone');
    await applyCondition(SLUG, idOf('Bex'), 'Frightened');
    assert.strictEqual(await frightened(), false, 'and it cannot gain it');
    await startTurnOf(f, idOf('Bex'));
    assert.strictEqual(f.bex!.tempHp, 3, 'temp HP = her Intelligence modifier (+3) at the start of her turn');
    await startTurnOf(f, idOf('Bex'), 2);
    assert.strictEqual(f.bex!.tempHp, 3, 'temp HP do not stack');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(idOf('Bex'), 'conditionImmunity').length, 0, 'it ends with the concentration');
    await resetSlots(); f.aria.refillResources(); f.bex!.tempHp = 0;
    await castAt('Heroism', [idOf('Aria'), idOf('Bex')], 1);
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex')].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'conditionImmunity').length), [1, 0], 'a 1st-level slot: one creature');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    // A casting modifier of 0 or less gives nothing.
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...stats, int: 10 } }));
    f.bex!.tempHp = 0;
    await cast('Heroism', [idOf('Bex')]);
    await startTurnOf(f, idOf('Bex'), 3);
    assert.strictEqual(f.bex!.tempHp, 0, 'a +0 modifier grants no temp HP');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats }));
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    await castAt('Heroism', [idOf('Aria'), idOf('Bex')], 2);
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex')].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'conditionImmunity').length), [1, 1], 'a 2nd-level slot: two');
    await resetSlots(); f.teardown();
  });

  await check('Hex: +1d6 necrotic on every attack roll that hits the cursed creature (weapon or spell), none on others; Disadvantage on checks with the chosen ability only', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(f);
    await cast('Hex', ['z1'], { chosenAbility: 'str' });
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'it costs a Bonus Action');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    f.aria.refillResources();
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(before - hpOf(f, 'z1'), 5 + 4, 'a longsword d8 (5) plus the Hex d6 (4)');
    f.aria.refillResources();
    const other = hpOf(f, 'z2');
    await withDice(0.5, () => plainSwing('z2'));
    assert.strictEqual(other - hpOf(f, 'z2'), 5, 'an uncursed creature takes only the sword');
    f.aria.refillResources();
    const sparks = hpOf(f, 'z1');
    await withDice(0.5, async () => { aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: ['z1'] }); await sleep(1500); });
    assert.strictEqual(sparks - hpOf(f, 'z1'), 6 + 6 + 4, 'a spell attack roll that hits adds it too (2d10 at 5th level, 6 each)');
    const str = await withDice(0.5, () => rollSkillCheck(SLUG, 'z1', 'Athletics', 10));
    const dex = await withDice(0.5, () => rollSkillCheck(SLUG, 'z1', 'Acrobatics', 10));
    assert.strictEqual(str.breakdown!.mode, 'disadvantage', 'a Strength check');
    assert.notStrictEqual(dex.breakdown!.mode, 'disadvantage', 'a Dexterity check is untouched');
    const free = await withDice(0.5, () => rollSkillCheck(SLUG, 'z2', 'Athletics', 10));
    assert.notStrictEqual(free.breakdown!.mode, 'disadvantage', 'so is another creature');
    await resetSlots(); f.teardown();
  });

  await check('Hex: the curse moves to a new creature (a Bonus Action, no slot) only once its target is at 0 Hit Points; it ends with the concentration and lasts longer from a higher slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(f);
    await cast('Hex', ['z1'], { chosenAbility: 'str' });
    f.aria.refillResources();
    await cast('Hex', ['z2'], { chosenAbility: 'dex' });
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'abilityCheckMode').length, 0, 'z1 is still on its feet: the curse stays');
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'and nothing was spent');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await applyDamageToCreature(SLUG, 'z1', 100, { sourceId: idOf('Aria') }); await sleep(300);
    assert.ok(f.z.z1!.isDead(), 'z1 is down');
    await cast('Hex', ['z2'], { chosenAbility: 'dex' });
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'abilityCheckMode').length, 1, 'z1 dropped: the curse moves');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'abilityCheckMode').length, 0, 'and leaves z1');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'moving it is free');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'but costs the Bonus Action');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'abilityCheckMode').length, 0, 'the check penalty ends with the concentration');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(idOf('Aria'), 'onHitBonusDamage').length, 0, 'and so does the bonus damage');
    const g = fight({ z1: { gx: 3, gy: 5 } }); f.teardown();
    const lasts = async (slot: number) => {
      await resetSlots(); g.aria.refillResources();
      const t0 = await getWorldTimeSecs(SLUG);
      await castAt('Hex', ['z1'], slot, { chosenAbility: 'str' });
      const link = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(x => x.name === 'Concentrating')?.concentration;
      await breakConcentration(SLUG, idOf('Aria'));
      return link!.expiresAtSecs! - t0;
    };
    assert.strictEqual(await lasts(1), 3600, 'a 1st-level slot: 1 hour');
    assert.strictEqual(await lasts(2), 4 * 3600, 'a 2nd-level slot: 4 hours');
    assert.strictEqual(await lasts(3), 8 * 3600, 'a 3rd-level slot: 8 hours');
    await resetSlots(); g.teardown();
  });

  /** Math.random pinned to a sequence (each call takes the next value; 0.5 once it runs out). */
  const withSeq = async <T>(values: number[], fn: () => Promise<T>): Promise<T> => {
    const real = Math.random; const queue = [...values];
    Math.random = () => queue.shift() ?? 0.5;
    try { return await fn(); } finally { Math.random = real; }
  };
  const registerBarbs = () => {
    const engine = getStateEngine(SLUG);
    engine.register(new RerollOfferHook({ id: 'reaction-broker:reroll-attack', ownerId: idOf('Aria'), source: 'Reaction (reroll)', stage: 'afterAttackRoll' }));
    engine.register(new RerollOfferHook({ id: 'reaction-broker:reroll-save', ownerId: idOf('Aria'), source: 'Reaction (reroll)', stage: 'afterSave' }));
  };
  const barbsOwed = (id: string) => getStateEngine(SLUG).getHooksOwnedBy(id, 'grantAdvantageSelf').length;

  await check('Silvery Barbs: an enemy hit is offered a reroll; the lower die stands (a 15 rerolled to a 1 misses); the pick chooses who gets Advantage on their next d20 test, and the slot and Reaction are spent', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }, true); startRound(f);
    registerBarbs();
    const ans = answerReaction(`Silvery Barbs>${idOf('Bex')}`);
    await withSeq([0.7, 0], () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    ans.stop();
    assert.deepStrictEqual(ans.offers[0]!.options.map(o => o.key).sort(), [`Silvery Barbs>${idOf('Aria')}`, `Silvery Barbs>${idOf('Bex')}`].sort(), 'one option per creature that could be empowered');
    assert.strictEqual(swings.at(-1)!.hit, false, 'rerolled 1, the lower, which misses');
    assert.strictEqual(f.aria.reactionsRemaining, 0, 'the Reaction is spent');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'and a 1st-level slot');
    assert.deepStrictEqual([barbsOwed(idOf('Aria')), barbsOwed(idOf('Bex'))], [0, 1], 'Advantage goes to Bex, whom she picked');
    const first = await withDice(0.5, () => rollSavingThrow(SLUG, idOf('Bex'), 'dex', 10));
    assert.strictEqual(first.breakdown!.mode, 'advantage', 'on her next d20 test');
    const second = await withDice(0.5, () => rollSavingThrow(SLUG, idOf('Bex'), 'dex', 10));
    assert.notStrictEqual(second.breakdown!.mode, 'advantage', 'and only that one');
    await resetSlots(); f.teardown();
  });

  await check('Silvery Barbs: a reroll that comes up higher changes nothing; declining spends nothing; an ability check also uses up the Advantage', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    let ans = answerReaction(`Silvery Barbs>${idOf('Aria')}`);
    await withSeq([0.2, 0.9], () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    ans.stop();
    assert.strictEqual(swings.at(-1)!.d20, 5, 'the first die (5) is the lower, so it stands');
    assert.strictEqual(barbsOwed(idOf('Aria')), 1, 'the Advantage is hers');
    const check1 = await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Aria'), 'Arcana', 10));
    assert.strictEqual(check1.breakdown!.mode, 'advantage', 'on her next ability check');
    assert.strictEqual(barbsOwed(idOf('Aria')), 0, 'which spends it');
    await resetSlots(); f.aria.refillResources();
    ans = answerReaction('decline');
    const slots0 = await slotsUsed();
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    ans.stop();
    assert.deepStrictEqual(await slotsUsed(), slots0, 'declined: nothing spent');
    assert.strictEqual(f.aria.reactionsRemaining, 1);
    await resetSlots(); f.teardown();
  });

  await check('Silvery Barbs: an enemy\'s made save against your spell can be rerolled — a 19 rerolled to a 1 fails and Tasha\'s Hideous Laughter lands', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction(`Silvery Barbs>${idOf('Aria')}`);
    await withSeq([0.9, 0], () => cast("Tasha's Hideous Laughter", ['z1']));
    ans.stop();
    assert.ok(ans.offers.length === 1, 'offered once');
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'the made save became a failed one');
    assert.deepStrictEqual(await slotsUsed(), [2, 0, 0], 'two 1st-level slots: the laugh and the reaction');
    await resetSlots(); f.teardown();
  });

  await check('Silvery Barbs: not offered for a creature on your own side, out of range (60 ft), with no Reaction or no slot left, or against a save the creature could not fail', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, a1: { gx: 4, gy: 6 }, z2: { gx: 13, gy: 0 } }, false, {}, { allies: ['a1'], types: { z1: 'Undead' } }); startRound(f);
    registerBarbs();
    const ans = answerReaction(`Silvery Barbs>${idOf('Aria')}`);
    const asked = () => ans.offers.length;
    await withDice(0.5, () => creatureAttack(f, 'a1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(asked(), 0, 'an ally hitting is what you want');
    dungeon.positions!.Aria = { gx: 0, gy: 5 };
    await withDice(0.5, () => resolveCreatureAttack(SLUG, f.z.z2!, f.z.z2!.creature!, { name: 'Slam', bonus: 20, damage: '1d4' } as never, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(asked(), 0, 'more than 60 ft away');
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    f.aria.reactionsRemaining = 0;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(asked(), 0, 'no Reaction left');
    f.aria.reactionsRemaining = 1;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [4, 3, 2] }));
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(asked(), 0, 'no slot left');
    await resetSlots();
    await withDice(0.999, () => cast('Sleep', ['z1'], { originGx: 4, originGy: 5 }));
    assert.strictEqual(asked(), 0, 'an Undead\'s automatic success is not a roll to reroll (its natural 20 succeeds either way)');
    ans.stop();
    await resetSlots(); f.teardown();
  });

  await check("Bless and Bane also ride Opportunity Attacks — a blessed player's swing and a baned creature's", async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Bless', [idOf('Aria')], 1);
    f.aria.refillResources();
    const ans = answerReaction('Attack of Opportunity');
    await withDice(0.5, async () => { await checkMovementTriggers(SLUG, 'z1', 3, 5, 9, 5); });
    await sleep(300);
    assert.ok(swings.at(-1)!.attackerName === 'Aria' && swings.at(-1)!.breakdown.modifiers.some(m => m.label.includes('Bless') && m.value > 0), `her Opportunity Attack carries the Bless die: ${JSON.stringify(swings.at(-1)?.breakdown.modifiers)}`);
    ans.stop();
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 3, gy: 5 };
    await withDice(0, () => cast('Bane', ['z1']));
    await withDice(0.5, async () => { await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 8, 5); });
    await sleep(300);
    assert.ok(swings.at(-1)!.attackerName === 'z1' && swings.at(-1)!.breakdown.modifiers.some(m => m.label.includes('Bane') && m.value < 0), `its Opportunity Attack carries the Bane die: ${JSON.stringify(swings.at(-1)?.breakdown.modifiers)}`);
    await resetSlots(); f.teardown();
  });

  await check('Silvery Barbs is cast as a reaction only — by hand it does nothing and spends nothing', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await cast('Silvery Barbs', [idOf('Aria')]);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual(f.aria.reactionsRemaining, 1);
    assert.strictEqual(barbsOwed(idOf('Aria')), 0, 'and grants no Advantage');
    await resetSlots(); f.teardown();
  });
  // ── Level 1 conjuration ─────────────────────────────────────────────────────────────────────────
  console.info('\nLevel 1 conjuration, over sockets');
  const cellsOf = (spell: string) => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === spell);
  const hasCondition = async (id: string, name: string) => ((await getCharacter(SLUG, id))!.conditions ?? []).some(c => c.name === name);

  await check('Entangle: a 20 ft square of Difficult Terrain, Restrained on a failed Strength save (never the caster), all of it gone when concentration breaks', async () => {
    const f = fight({ z1: { gx: 5, gy: 4 }, z2: { gx: 7, gy: 6 }, z3: { gx: 12, gy: 5 } });
    await withDice(0, () => castAt('Entangle', ['z1', 'z2', idOf('Aria')], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [['Restrained'], ['Restrained'], []], 'failed the save in the square; the one outside is untouched');
    assert.ok(!(await hasCondition(idOf('Aria'), 'Restrained')), 'the caster is "other than you"');
    const cells = cellsOf('Entangle');
    assert.strictEqual(cells.length, 16, 'a 20 ft square is 4x4 cells');
    assert.ok(cells.every(c => c.multiplier === 2 && c.gx >= 4 && c.gx <= 7 && c.gy >= 3 && c.gy <= 6), 'centred on the point she picked');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'));
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [[], []], 'the vines let go');
    assert.strictEqual(cellsOf('Entangle').length, 0, 'and the ground is plain again — "They disappear when the spell ends"');
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });

  await check('Entangle: a Restrained creature spends its turn\'s action on the Athletics check (nobody in reach to hit); a natural 20 frees it, a 1 does not, and the others stay held', async () => {
    const f = fight({ e1: { gx: 5, gy: 4 }, e2: { gx: 7, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Entangle', ['e1', 'e2'], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'e1'), conditionsOf(f, 'e2')], [['Restrained'], ['Restrained']]);
    await withDice(0.999, async () => { advanceTurn(SLUG, f.enc); await sleep(400); }); // e1's turn starts
    assert.deepStrictEqual(conditionsOf(f, 'e1'), [], 'a natural 20 breaks free');
    assert.strictEqual(f.z.e1!.actionsRemaining, 0, 'it cost the action');
    await sleep(1500);
    await withDice(0, async () => { advanceTurn(SLUG, f.enc); await sleep(400); }); // e2's turn starts
    assert.deepStrictEqual(conditionsOf(f, 'e2'), ['Restrained'], 'a natural 1 does not');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'), 'one creature freeing itself does not end Entangle for the rest');
    assert.ok(cellsOf('Entangle').length > 0, 'nor the terrain');
    await sleep(1500);
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });

  await check('Grease: Prone on a failed Dexterity save, again for whoever walks in or ends a turn there (every time), Difficult Terrain, gone after a minute', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 9, gy: 5 } });
    await withDice(0, () => castAt('Grease', ['z1'], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Prone'], 'it was standing in it when it appeared');
    assert.ok(cellsOf('Grease').length >= 4 && cellsOf('Grease').every(c => c.multiplier === 2), 'a 10 ft square of Difficult Terrain');
    // z2 walks in: the save, and Prone on a failure.
    dungeon.positions!.z2 = { gx: 6, gy: 5 };
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'entering made it save');
    await applyCondition(SLUG, 'z2', 'Prone'); // already down; stand it up and step in again the same turn: another save
    const { clearCondition } = await import('./combat/runtime/statusEffects.ts');
    await clearCondition(SLUG, 'z2', 'Prone');
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'no once-a-turn limit: it saves every time it enters');
    await clearCondition(SLUG, 'z2', 'Prone');
    await withDice(0.999, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'a passed save keeps it on its feet');
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'ending the turn there is a save too');
    // Not concentration: it outlasts the caster's attention and ends with its minute.
    assert.ok(!(await hasCondition(idOf('Aria'), 'Concentrating')));
    pruneExpiredHazardCells(SLUG, f.enc, 5);
    assert.ok(cellsOf('Grease').length > 0, 'still there in round 5');
    pruneExpiredHazardCells(SLUG, f.enc, 12);
    assert.strictEqual(cellsOf('Grease').length, 0, 'after 10 rounds the grease is gone');
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });

  await check('Fog Cloud: a Heavily Obscured disc (20 ft radius, +20 ft per slot level above 1), disadvantage to attacks through it in both directions, gone when concentration breaks', async () => {
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 11, gy: 5 } });
    await castAt('Fog Cloud', [], 1, { originGx: 7.5, originGy: 5.5 });
    const first = cellsOf('Fog Cloud');
    const reach = (cells: typeof first) => Math.max(...cells.map(c => Math.max(Math.abs(c.gx - 7), Math.abs(c.gy - 5))));
    assert.ok(first.every(c => c.obscures), 'Heavily Obscured');
    assert.strictEqual(reach(first), 4, 'a 20 ft radius is 4 cells out');
    assert.ok(!first.some(c => c.gx === 11 && c.gy === 9), 'a disc, not a square — the corner is outside');
    await breakConcentration(SLUG, idOf('Aria')); f.aria.refillResources();
    await castAt('Fog Cloud', [], 3, { originGx: 7.5, originGy: 5.5 });
    assert.strictEqual(reach(cellsOf('Fog Cloud')), 12, 'a 3rd-level slot is two levels up: 20 + 40 = 60 ft radius');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 1], 'a 1st and a 3rd-level slot');
    // Aria swings at z1, inside the cloud: Disadvantage. z2 swinging at her across the cloud: the same.
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; // inside the (now huge) cloud, next to Aria
    f.aria.refillResources();
    await withDice(0.5, async () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: sword, actionType: 'action' }); await sleep(1200); });
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'she cannot see through it');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'nor can the creature swinging back');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(cellsOf('Fog Cloud').length, 0, 'the fog clears with her concentration');
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });

  await check('Arms of Hadar: Strength save, 2d6 Necrotic (half on a success), and only a failure takes the target\'s Reactions until the start of its next turn; +1d6 a slot level', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 8, gy: 5 } }); startRound(f);
    const lockOf = (id: string) => getStateEngine(SLUG).hasHookOwnedBy(id, 'reactionLock');
    await withSeq([0, 0, 0, 0, 0, 0.999, 0.999, 0.999, 0.999, 0.999], () => cast('Arms of Hadar', ['z1', 'z2']));
    assert.strictEqual(hpOf(f, 'z1'), 98, '2d6 with every die a 1');
    assert.ok(lockOf('z1') && !lockOf('z3'), 'the failure loses its Reactions; the one out of range is untouched');
    await beginTurn('z1', 2);
    assert.ok(!lockOf('z1'), 'until the start of its next turn');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(g);
    await withDice(0.999, () => cast('Arms of Hadar', ['z1']));
    assert.strictEqual(hpOf(g, 'z1'), 100 - 6, 'a success takes half of 12');
    assert.ok(!lockOf('z1'), 'and keeps its Reactions');
    await resetSlots(); g.aria.refillResources();
    await withDice(0, () => castAt('Arms of Hadar', ['z2'], 3));
    assert.strictEqual(hpOf(g, 'z2'), 100 - 4, 'a 3rd-level slot: 4d6');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots(); g.teardown();
  });

  const rolls: { label: string; breakdown: { mode: string } }[] = [];
  aria.on('combat:roll', (r: (typeof rolls)[number]) => rolls.push(r));
  const bow = { ...sword, id: 'bow', name: 'Shortbow', damage: '1d6', damageType: 'Piercing', range: 80, properties: ['ammunition', 'two-handed'] };
  /** A weapon swing from Aria — what the client sends for a plain attack. */
  const swingAt = async (targetId: string, weapon: typeof sword | typeof bow = sword) => {
    aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, actionType: 'action' });
    await sleep(1500);
  };
  const armed = () => !!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')];
  const concentrationOf = async () => ((await getCharacter(SLUG, idOf('Aria')))!.conditions ?? []).find(c => c.name === 'Concentrating')?.concentration;

  await check('Ensnaring Strike: a Bonus Action that arms your next weapon hit; the hit puts Restrained on a failed save and 1d6 Piercing at the start of its turns; it is held on your concentration', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'cast as a Bonus Action');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the Action is still there for the swing');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    assert.ok(armed(), 'armed for the next weapon hit');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'and nothing happens to anyone yet — not even the caster');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'recurringDamage'), 'the vines are not on the caster');
    await withDice(0.5, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'it failed the save (6 against DC 14)');
    assert.ok(!armed(), 'spent on the hit');
    assert.ok((await concentrationOf())?.targetIds.includes('z1'), 'the vines are linked to her concentration');
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => beginTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), before - 4, '1d6 Piercing at the start of its turn (a 4 on this die)');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'losing concentration frees it');
    await resetSlots(); f.teardown();
  });

  await check('Ensnaring Strike: a passed save ends the spell on the spot; a Large creature saves with Advantage; a swing that misses spends nothing and the arming lapses with the turn, concentration too', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }, false, { z2: 'Large' }); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.999, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'it saved');
    assert.ok(!armed() && !(await concentrationOf()), '"the vines shrivel away, and the spell ends"');
    await resetSlots(); f.aria.refillResources(); rolls.length = 0;
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.5, () => swingAt('z2'));
    assert.strictEqual(rolls.find(r => r.label.includes('save vs Ensnaring Strike'))!.breakdown.mode, 'advantage', 'Large or larger');
    await resetSlots(); f.aria.refillResources(); rolls.length = 0;
    await breakConcentration(SLUG, idOf('Aria')); for (const id of ['z1', 'z2']) await applyCondition(SLUG, id, 'Prone').catch(() => {}); // (clear the previous hold)
    getStateEngine(SLUG).unregisterByOwner('z2');
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.5, () => swingAt('z1'));
    assert.strictEqual(rolls.find(r => r.label.includes('save vs Ensnaring Strike'))!.breakdown.mode, 'normal', 'a Medium creature gets no Advantage');
    await resetSlots(); f.aria.refillResources();
    await breakConcentration(SLUG, idOf('Aria'));
    getStateEngine(SLUG).unregisterByOwner('z1');
    // A miss: the arming stays for the rest of the turn, then lapses with the concentration it was holding.
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0, () => swingAt('z2'));
    assert.ok(armed(), 'a miss does not use it up');
    advanceTurn(SLUG, f.enc); await sleep(400);
    assert.ok(!armed() && !(await concentrationOf()), 'unused when the turn ends: gone, and she is no longer concentrating on it');
    await sleep(1500);
    await resetSlots(); f.teardown();
  });

  await check('Ensnaring Strike: the target or a creature within reach can spend an action on the Athletics check; success ends the spell for good. Entangle lets only the held creature try', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } }, true); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.5, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained']);
    // Bex is at (2,6): within reach of z1 at (3,5). A failed check leaves it held and costs her action.
    f.bex!.refillResources();
    await withDice(0, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'a natural 1');
    assert.strictEqual(f.bex!.actionsRemaining, 0, 'it cost her Action');
    f.bex!.refillResources();
    await withDice(0.999, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'a 20 frees it');
    assert.ok(!(await concentrationOf()), 'and "the spell ends"');
    await resetSlots();
    // Out of reach: refused, nothing spent.
    f.aria.refillResources();
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    dungeon.positions!.z1 = { gx: 3, gy: 5 };
    await withDice(0.5, () => swingAt('z1'));
    f.bex!.refillResources(); dungeon.positions!.Bex = { gx: 9, gy: 9 };
    await withDice(0.999, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'too far away to help');
    assert.strictEqual(f.bex!.actionsRemaining, 1, 'and nothing was spent');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    // Entangle: no helpers.
    dungeon.positions!.Bex = { gx: 2, gy: 6 };
    await withDice(0, () => castAt('Entangle', ['z1'], 1, { originGx: 4, originGy: 5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained']);
    await withDice(0.999, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'Entangle: "A Restrained creature can take an action" — its own');
    assert.strictEqual(f.bex!.actionsRemaining, 1, 'and she kept her action');
    await breakConcentration(SLUG, idOf('Aria')); dungeon.hazardCells = []; await resetSlots(); f.teardown();
  });

  await check('Hail of Thorns: needs a Ranged weapon (a Melee hit leaves it armed), then the target and every creature within 5 ft make a Dexterity save for 1d10 Piercing (half on a success), +1d10 a slot level', async () => {
    const f = fight({ z0: { gx: 3, gy: 5 }, z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 6 }, z3: { gx: 12, gy: 5 } }); startRound(f);
    await castAt('Hail of Thorns', [idOf('Aria')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    const z0 = hpOf(f, 'z0');
    await withDice(0.5, () => swingAt('z0', sword));
    assert.ok(hpOf(f, 'z0') < z0, 'the sword hit');
    assert.ok(armed(), 'but a Melee weapon does not use Hail of Thorns up');
    assert.ok(!swings.at(-1)!.bonusSpellName, 'no thorns on the sword');
    f.aria.refillResources(); // (the swing cost the Action; the bow shot needs its own)
    await withDice(0.5, () => swingAt('z1', bow));
    assert.strictEqual(swings.at(-1)!.bonusSpellName, 'Hail of Thorns');
    assert.ok(!armed(), 'spent');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 6, 'the creature next to the target takes 1d10 (a 6) on its failed save');
    assert.strictEqual(hpOf(f, 'z3'), 100, 'one 20 ft off is untouched');
    assert.ok(swings.at(-1)!.damage! >= 6, 'the target takes the arrow and the thorns');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 6 }, z3: { gx: 9, gy: 5 } }); startRound(g);
    g.z.z3!.creature!.stats = { ...weak, dex: 20 }; // +5: 16 against DC 14, a success (a copy: `weak` is shared)
    await castAt('Hail of Thorns', [idOf('Aria')], 2);
    await withDice(0.5, () => swingAt('z1', bow));
    assert.strictEqual(hpOf(g, 'z2'), 100 - 12, 'a 2nd-level slot: 2d10 (6 + 6) on a failure');
    assert.strictEqual(hpOf(g, 'z3'), 100 - 6, 'and half of it on a success');
    await resetSlots(); g.teardown();
  });

  /** A leveled spell-attack cast from Aria (Ice Knife). */
  const spellAttackAt = async (spell: string, targetIds: string[], slotLevel: number) => {
    aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel, targetIds });
    await sleep(1500);
  };

  await check('Ice Knife: a hit deals 1d10 Piercing; hit or miss the shard bursts — Dexterity save or 2d6 Cold for the target and everything within 5 ft, nothing on a success; the Cold grows +1d6 a slot, the Piercing does not', async () => {
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 }, z3: { gx: 11, gy: 5 } }); startRound(f);
    await withDice(0.5, () => spellAttackAt('Ice Knife', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 6 - 8, 'hit: 1d10 Piercing (6) and the burst (2d6 = 8)');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 8, 'the creature beside it takes the burst only');
    assert.strictEqual(hpOf(f, 'z3'), 100, 'one 20 ft away is untouched');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 } }); startRound(g);
    await withDice(0, () => spellAttackAt('Ice Knife', ['z1'], 1));
    assert.strictEqual(hpOf(g, 'z1'), 100 - 2, 'a miss still bursts: 2d6 (2) and no Piercing');
    assert.strictEqual(hpOf(g, 'z2'), 100 - 2);
    await resetSlots(); g.teardown();
    const h = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 } }); startRound(h);
    h.z.z2!.creature!.stats = { ...weak, dex: 20 }; // 16 against DC 14: a success takes nothing
    await withDice(0.5, () => spellAttackAt('Ice Knife', ['z1'], 3));
    assert.strictEqual(hpOf(h, 'z1'), 100 - 6 - 16, 'a 3rd-level slot: 4d6 Cold (16); the Piercing is still 1d10');
    assert.strictEqual(hpOf(h, 'z2'), 100, 'a passed save takes no damage at all');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots(); h.teardown();
  });

  const rosterNames = async () => (await loadPartyAllies(SLUG)).map(a => a.name);

  await check('Goodberry: ten berries in your pack; eating one is a Bonus Action that restores 1 HP; the uneaten ones are gone after 24 hours of world time, not before', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 20, inventory: c.inventory!.filter(i => i.name !== 'Goodberry') }));
    f.aria.currentHp = 20;
    await castAt('Goodberry', [idOf('Aria')], 1);
    const berries = (await inventoryOf()).find(i => i.name === 'Goodberry')!;
    assert.strictEqual(berries.quantity, 10, 'ten of them');
    assert.strictEqual(berries.expiresAtSecs, (await getWorldTimeSecs(SLUG)) + 24 * 3600, 'good for 24 hours');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'the cast was the Action');
    aria.emit('consumable:used', { characterId: idOf('Aria'), characterName: 'Aria', itemId: berries.id });
    await sleep(500);
    assert.strictEqual((await inventoryOf()).find(i => i.name === 'Goodberry')!.quantity, 9);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'eating is a Bonus Action');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.currentHp, 21, 'and restores 1 Hit Point');
    await advanceClock(SLUG, 23 * 3600);
    assert.ok((await inventoryOf()).some(i => i.name === 'Goodberry'), 'still good after 23 hours');
    await advanceClock(SLUG, 2 * 3600);
    assert.ok(!(await inventoryOf()).some(i => i.name === 'Goodberry'), '"Uneaten berries disappear when the spell ends"');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 }));
    await resetSlots(); f.teardown();
  });

  await check("Tenser's Floating Disk: appears at your side, snaps back when you walk off, and is gone after an hour of world time", async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    dungeon.entities = [];
    await castAt("Tenser's Floating Disk", [idOf('Aria')], 1);
    const disk = () => dungeon.entities.find(e => e.followsId === 'Aria');
    assert.ok(disk(), 'on the map');
    assert.strictEqual(disk()!.expiresAtSecs, (await getWorldTimeSecs(SLUG)) + 3600, 'for an hour');
    aria.emit('token:move', { tokenId: 'Aria', gx: 7, gy: 5 });
    await sleep(500);
    assert.deepStrictEqual([disk()!.x, disk()!.y], [7, 5], 'it follows when she is more than 20 ft off');
    await advanceClock(SLUG, 3601);
    assert.ok(!disk(), 'and is gone when the hour is up');
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await resetSlots(); f.teardown();
  });

  await check('Unseen Servant: Medium, Invisible, AC 10, 1 HP; its first drag on your turn is the command (Bonus Action) and gives it 15 ft; it takes no turn of its own; 60 ft from you or 0 HP or an hour ends it', async () => {
    await savePartyAllies(SLUG, []);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Unseen Servant', [idOf('Aria')], 1);
    const sb = (await loadPartyAllies(SLUG)).find(a => a.name === 'Unseen Servant')!;
    assert.ok(sb && sb.hp === 1 && sb.ac === 10 && sb.size === 'Medium' && sb.commanded?.moveFt === 15 && sb.leashFt === 60, 'its statistics and rules are on the roster');
    const servant = f.enc.findParticipant(sb.id)!;
    assert.ok(servant, 'and in the fight');
    assert.ok(servant.creature!.conditions.some(c => c.name === 'Invisible'), 'Invisible');
    assert.strictEqual(sb.expiresAtSecs, (await getWorldTimeSecs(SLUG)) + 3600, 'for an hour');
    // Dragging: the first move spends the Bonus Action; 15 ft total, then nothing more this turn.
    f.aria.refillResources();
    const at = () => dungeon.positions![sb.id]!;
    const drag = async (gx: number, gy: number) => { aria.emit('token:move', { tokenId: sb.id, gx, gy }); await sleep(400); };
    await drag(4, 5); // 10 ft
    assert.deepStrictEqual(at(), { gx: 4, gy: 5 }, 'moved 10 ft');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'commanding it cost her Bonus Action');
    await drag(5, 5); // 5 ft more: 15 in all
    assert.deepStrictEqual(at(), { gx: 5, gy: 5 });
    await drag(6, 5);
    assert.deepStrictEqual(at(), { gx: 5, gy: 5 }, 'out of movement for the turn: the drag is refused');
    // Not on her turn: nobody to command it.
    f.enc.advanceTurn(); // (to whoever is next)
    servant.commandedThisTurn = false; servant.commandMoveLeftFt = 0; f.aria.bonusActionsRemaining = 1;
    await drag(5, 6);
    assert.deepStrictEqual(at(), { gx: 5, gy: 5 }, 'only on her own turn');
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'and no Bonus Action was spent');
    // It takes no turn of its own: the order passes straight over it.
    servant.initiative = 15; f.enc.sortTurnOrder();
    while (f.enc.currentActor?.id !== idOf('Aria')) f.enc.advanceTurn();
    advanceTurn(SLUG, f.enc); await sleep(400);
    assert.notStrictEqual(f.enc.currentActor?.id, sb.id, 'it was skipped');
    await sleep(1500);
    // The leash: a command that would carry it more than 60 ft from her ends the spell.
    while (f.enc.currentActor?.id !== idOf('Aria')) f.enc.advanceTurn();
    await resetSlots(); f.aria.refillResources(); servant.commandedThisTurn = false; servant.commandMoveLeftFt = 0;
    dungeon.positions!.Aria = { gx: 0, gy: 5 }; dungeon.positions![sb.id] = { gx: 12, gy: 5 };
    await drag(13, 5); // 5 ft move, but 65 ft from her
    assert.ok(!(await rosterNames()).includes('Unseen Servant'), 'gone from the roster');
    assert.ok(servant.creature!.isDead(), 'and from the fight');
    // 0 Hit Points ends it too (a second one).
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    f.aria.refillResources();
    await castAt('Unseen Servant', [idOf('Aria')], 1);
    const second = (await loadPartyAllies(SLUG)).find(a => a.name === 'Unseen Servant')!;
    await applyDamageToCreature(SLUG, second.id, 1);
    assert.ok(!(await rosterNames()).includes('Unseen Servant'), 'at 0 Hit Points the spell ends');
    // An hour of world time ends it (a third).
    await resetSlots(); f.aria.refillResources();
    await castAt('Unseen Servant', [idOf('Aria')], 1);
    assert.ok((await rosterNames()).includes('Unseen Servant'));
    await advanceClock(SLUG, 3601);
    assert.ok(!(await rosterNames()).includes('Unseen Servant'), 'after an hour');
    await savePartyAllies(SLUG, []); dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await resetSlots(); f.teardown();
  });

  await check('Find Familiar: an animal shape (Owl, Cat, …) and a spirit kind (Celestial, Fey, Fiend), its own statistics, no attacks; costs the incense; recasting swaps the form; 0 HP makes it disappear until recast', async () => {
    await savePartyAllies(SLUG, []);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Find Familiar', [idOf('Aria')], 1, { chosenFamiliar: { name: 'Mog', description: 'A one-eyed owl.', beast: 'Owl', kind: 'Fiend' } });
    const owl = (await loadPartyAllies(SLUG)).find(a => a.name === 'Mog')!;
    assert.ok(owl, 'summoned, under the name she gave it');
    assert.deepStrictEqual([owl.creatureType, owl.size, owl.hp, owl.ac, owl.speed, owl.attacks.length, owl.familiar, owl.ownerId], ['Fiend', 'Tiny', 1, 11, 60, 0, true, idOf('Aria')], 'an Owl, but a Fiend; it can\'t attack');
    assert.strictEqual((await inventoryOf()).find(i => i.name === 'Incense')!.quantity, 2, 'the incense is consumed');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'a 1st-level slot');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'cast in a fight it is spent as the Action (the hour-long casting is not modelled)');
    await resetSlots(); f.aria.refillResources();
    await castAt('Find Familiar', [idOf('Aria')], 1, { chosenFamiliar: { name: 'Whiskers', description: '', beast: 'Cat', kind: 'Dragon' } });
    const roster = await loadPartyAllies(SLUG);
    assert.deepStrictEqual(roster.map(a => a.name), ['Whiskers'], 'one familiar only: the new form replaces the old');
    assert.strictEqual(roster[0]!.creatureType, 'Fey', 'an unknown kind is the default, Fey');
    assert.ok(f.enc.findParticipant(owl.id)!.creature!.isDead(), 'and the old one is out of the fight');
    await applyDamageToCreature(SLUG, roster[0]!.id, 5);
    assert.deepStrictEqual(await rosterNames(), [], 'at 0 Hit Points it disappears');
    await savePartyAllies(SLUG, []); await resetSlots(); f.teardown();
  });

  await check('AI-cast Arms of Hadar: an AI party member bursts it when enemies crowd it, the same save, damage and Reaction lock as a click; and never casts Hail of Thorns, Goodberry or the summons', async () => {
    const f = fight({ z1: { gx: 3, gy: 6 }, z2: { gx: 2, gy: 7 } }, true); startRound(f);
    dungeon.positions!.Aria = { gx: 12, gy: 1 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.z2!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    await withDice(0, () => executeDirective(SLUG, f.bex!, bex, { kind: 'castSpell', spellName: 'Arms of Hadar' } as never, f.z.z1!, ctx as never));
    await sleep(2500);
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [98, 98], '2d6 (dice at 1) to each of them');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'reactionLock'), 'and they lose their Reactions');
    for (const n of ['Hail of Thorns', 'Goodberry', 'Find Familiar', "Tenser's Floating Disk", 'Unseen Servant']) assert.strictEqual(aiCastRoute(spellOf(n)), undefined, `${n}: nothing the AI can usefully click`);
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await resetSlots(); await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, spellSlotsUsed: [], conditions: [] })); f.teardown();
  });

  await check('Ensnaring Strike upcast: +1d6 Piercing a slot level above 1 (a 3rd-level slot: 3d6 each turn); the other level-1 spells that do not scale (Entangle, Grease, Goodberry, Find Familiar, Floating Disk, Unseen Servant) simply take the slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 3);
    await withDice(0.5, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained']);
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => beginTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), before - 12, '3d6 (4 each)');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Entangle', ['z1'], 2, { originGx: 4, originGy: 5 }));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'a 2nd-level slot is spent, nothing else changes');
    assert.strictEqual(cellsOf('Entangle').length, 16, 'the same 20 ft square');
    await breakConcentration(SLUG, idOf('Aria')); dungeon.hazardCells = []; await resetSlots(); f.teardown();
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
