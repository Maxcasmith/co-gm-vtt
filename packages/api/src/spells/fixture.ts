import assert from 'node:assert';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { AttackResult, Character, Dungeon, Spell, SpellVfxPayload } from 'shared';
import { Longsword, SRD_WEAPONS, Weapon } from 'shared';
import { LLM_STUB } from '@/providers/stub.ts';
import { deleteCampaign, writeCharacter, updateCharacter, loadPartyAllies } from '@/storage.ts';
import { setTrackLocations } from '@/partyGroups.ts';
import { httpServer, activeSessions, registerDungeon, registerFight, unregisterFight, getStateEngine, stateEngines, fightsIn, pendingWeaponBonuses } from '@/state.ts';
import { registerSocketHandlers } from '@/socketHandlers/index.ts';
import { issueToken } from '@/characterAuth.ts';
import { ALL_SPELLS, findSpell } from '@/routes/spells.ts';
import { Encounter, Participant, Round, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { RetaliationOfferHook } from '@/combat/stateEngine/hooks/RetaliationOfferHook.ts';
import { ReactionOfferHook } from '@/combat/stateEngine/hooks/ReactionOfferHook.ts';
import { RerollOfferHook } from '@/combat/stateEngine/hooks/RerollOfferHook.ts';
import { Creature } from '@/domain/creature.ts';
import { effectiveSpeedFor, enforceActionLocks } from '@/combat/runtime/statusEffects.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { getCharacter } from '@/storage.ts';
import { it } from 'vitest';
if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

export let SLUG = '__selfcheck-spells__';
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export const idOf = (n: string) => `fixture-${n.toLowerCase()}`;
export const stats = { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 };
export const weak = { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 };

export const sword = { ...new Longsword(), id: 'longsword' };
export const focus = { id: 'focus', name: 'Arcane Focus', quantity: 1, cost: 10, weight: 1, spellcastingFocus: true };
export const rope = { id: 'rope', name: 'Rope', quantity: 5, cost: 1, weight: 2.5 }; // Snare consumes it
export const holyWater = { id: 'holy-water', name: 'Holy Water', quantity: 5, cost: 25, weight: 1 }; // Protection from Evil and Good consumes it
export const holySymbol = { id: 'holy-symbol', name: 'Holy Symbol', quantity: 1, cost: 5, weight: 1, spellcastingFocus: true }; // Bless's costed material
export const pearl = { id: 'pearl', name: 'Pearl', quantity: 1, cost: 100, weight: 0 }; // Identify's costed (not consumed) material
export const silver = { id: 'silver', name: 'Powdered Silver', quantity: 1, cost: 25, weight: 0 }; // Ceremony's costed, consumed material
export const ink = { id: 'ink', name: 'Ink', quantity: 2, cost: 10, weight: 0 }; // Illusory Script's costed, consumed material
export const incense = { id: 'incense', name: 'Incense', quantity: 20, cost: 25, weight: 0 }; // Find Familiar's and Divination's costed, consumed material
export const diamond = { id: 'diamond', name: 'Diamond', quantity: 1, cost: 50, weight: 0 }; // Chromatic Orb's costed material
/** Level 2's costed materials (consumed ones stocked deep enough for every test that casts them). */
export const level2Materials = [
  { id: 'gold-dust', name: 'Gold Dust', quantity: 20, cost: 25, weight: 0 }, // Arcane Lock (consumed)
  { id: 'platinum-rings', name: 'Platinum Rings', quantity: 1, cost: 50, weight: 0 }, // Warding Bond (the pair)
  { id: 'divinatory-tokens', name: 'Divinatory Tokens', quantity: 1, cost: 25, weight: 0 }, // Augury
  { id: 'ruby-dust', name: 'Ruby Dust', quantity: 20, cost: 50, weight: 0 }, // Continual Flame (consumed)
  { id: 'jade-dust', name: 'Jade Dust', quantity: 20, cost: 25, weight: 0 }, // Magic Mouth (consumed), Programmed Illusion
  // Level 3's.
  { id: 'powdered-diamond', name: 'Powdered Diamond', quantity: 20, cost: 200, weight: 0 }, // Glyph of Warding (consumed)
  { id: 'diamond-dust', name: 'Diamond Dust', quantity: 20, cost: 100, weight: 0 }, // Nondetection, Stoneskin (consumed)
  { id: 'rare-chest', name: 'Rare Chest and Replica', quantity: 1, cost: 5000, weight: 0 }, // Leomund's Secret Chest
  // Level 5's costed materials.
  { id: 'holy-incense', name: 'Holy Incense', quantity: 20, cost: 1000, weight: 0 }, // Hallow (consumed)
  { id: 'lore-incense', name: 'Incense and Ivory Strips', quantity: 20, cost: 250, weight: 0 }, // Legend Lore (consumed)
  { id: 'jewel', name: 'Jewel', quantity: 20, cost: 1000, weight: 0 }, // Planar Binding (consumed)
  { id: 'rare-oils', name: 'Rare Oils', quantity: 20, cost: 1000, weight: 0 }, // Reincarnate (consumed)
  { id: 'scrying-focus', name: 'Scrying Focus', quantity: 1, cost: 1000, weight: 0 }, // Scrying
  { id: 'dragon-object', name: 'Dragon-Engraved Object', quantity: 1, cost: 500, weight: 0 }, // Summon Dragon
  { id: 'rare-inks', name: 'Rare Inks', quantity: 20, cost: 50, weight: 0 }, // Teleportation Circle (consumed)
  { id: 'agate', name: 'Agate', quantity: 20, cost: 1000, weight: 0 }, // Awaken (consumed)
  // Level 6's costed materials.
  { id: 'black-pearl', name: 'Black Pearl Powder', quantity: 1, cost: 500, weight: 0 }, // Circle of Death
  { id: 'statuette', name: 'Gem-Encrusted Statuette', quantity: 1, cost: 1500, weight: 0 }, // Contingency
  { id: 'black-onyx', name: 'Black Onyx', quantity: 3, cost: 150, weight: 0 }, // Create Undead
  { id: 'sapphire', name: 'Sapphire', quantity: 1, cost: 1000, weight: 0 }, // Instant Summons
  { id: 'div-tools', name: 'Divination Tools', quantity: 1, cost: 100, weight: 0 }, // Find the Path
  { id: 'fine-ruby', name: 'Fine Ruby Dust', quantity: 1, cost: 1000, weight: 0 }, // Forbiddance
  { id: 'silver-rod', name: 'Silver Rod', quantity: 1, cost: 10, weight: 0 }, // Guards and Wards
  { id: 'feast-bowl', name: 'Gem-Encrusted Bowl', quantity: 20, cost: 1000, weight: 0 }, // Heroes' Feast (consumed)
  { id: 'soul-vessel', name: 'Soul Vessel', quantity: 1, cost: 500, weight: 0 }, // Magic Jar
  { id: 'mushroom', name: 'Mushroom Powder', quantity: 20, cost: 25, weight: 0 }, // True Seeing (consumed)
  // Level 7's costed materials.
  { id: 'mini-sword', name: 'Miniature Sword', quantity: 1, cost: 250, weight: 0 }, // Mordenkainen's Sword
  { id: 'pure-ruby', name: 'Pure Ruby Dust', quantity: 20, cost: 1500, weight: 0 }, // Forcecage (consumed)
  { id: 'mini-door', name: 'Miniature Door', quantity: 1, cost: 15, weight: 0 }, // Magnificent Mansion
  { id: 'forked-rod', name: 'Forked Metal Rod', quantity: 1, cost: 250, weight: 0 }, // Plane Shift
  { id: 'self-statuette', name: 'Statuette of the Caster', quantity: 1, cost: 5, weight: 0 }, // Project Image
  { id: 'flawless-diamond', name: 'Flawless Diamond', quantity: 20, cost: 1000, weight: 0 }, // Resurrection (consumed)
  { id: 'gem-dust', name: 'Gem Dust', quantity: 20, cost: 5000, weight: 0 }, // Sequester (consumed)
  { id: 'powdered-ruby', name: 'Powdered Ruby', quantity: 20, cost: 1500, weight: 0 }, // Simulacrum (consumed)
  { id: 'fine-powdered-diamond', name: 'Fine Powdered Diamond', quantity: 20, cost: 1000, weight: 0 }, // Symbol (consumed)
  // Level 8's costed materials.
  { id: 'clone-kit', name: 'Clone Diamond and Vessel', quantity: 20, cost: 1000, weight: 0 }, // Clone (consumed)
  { id: 'holy-reliquary', name: 'Holy Reliquary', quantity: 1, cost: 1000, weight: 0 }, // Holy Aura
  // Level 9's costed materials.
  { id: 'jacinth', name: 'Jacinth and Silver Bar', quantity: 20, cost: 1000, weight: 0 }, // Astral Projection (consumed)
  { id: 'gate-diamond', name: 'Gate Diamond', quantity: 1, cost: 5000, weight: 0 }, // Gate
  { id: 'target-statuette', name: 'Statuette of the Target', quantity: 1, cost: 5000, weight: 0 }, // Imprisonment
  { id: 'jade-circlet', name: 'Jade Circlet', quantity: 1, cost: 1500, weight: 0 }, // Shapechange
  { id: 'diamonds', name: 'Diamonds', quantity: 20, cost: 25000, weight: 0 }, // True Resurrection (consumed)
  { id: 'powdered-silver-100', name: 'Powdered Silver', quantity: 20, cost: 100, weight: 0 }, // Magic Circle (consumed)
  { id: 'jeweled-horn', name: 'Jeweled Horn or Glass Eye', quantity: 1, cost: 100, weight: 0 }, // Clairvoyance
];
/** `first` (in order — tests read reaction offers off it), then every other spell in the catalogue (levelled spells need slots the rig may not have). */
function withAllSpells(first: string[]): string[] {
  return [...first, ...ALL_SPELLS.filter(sp => !first.includes(sp.name)).map(sp => sp.name)];
}
export function character(name: string): Character {
  return {
    id: idOf(name), campaignId: SLUG, name, species: 'Human', background: 'Sage', class: 'Wizard', level: 5, proficiencyBonus: 3, spellbook: [], // a test rig that knows every spell: an explicit spellbook keeps normalizeLegacySpellbook from trimming `spells`
    stats, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(),
    currentHp: 40, maxHp: 40, xp: 0, inventory: [focus, holySymbol, diamond, rope, holyWater, incense, ink, pearl, silver, ...level2Materials, sword], equipment: { mainHand: 'longsword' },
    // The rig knows every spell: a cast is refused for one that isn't in `spells` (combatSpellCast.ts).
    spells: withAllSpells(['Create Bonfire', 'Infestation', 'Sword Burst', 'Dancing Lights', 'Mage Hand', 'Friends', 'Mind Sliver', 'Vicious Mockery', 'Guidance', 'True Strike', 'Minor Illusion', 'Produce Flame', 'Charm Person', 'Primal Savagery', 'Gust', 'Thorn Whip', 'Shillelagh', 'Magic Stone', 'Mold Earth', 'Control Flames', 'Prestidigitation', 'Blade Ward', 'Resistance', 'Chill Touch', 'Poison Spray', 'Sapping Sting', 'Spare the Dying', 'Toll the Dead', 'Thunderclap', 'Shocking Grasp', 'Eldritch Blast', 'Acid Splash', 'Sacred Flame', 'Fire Bolt', 'Word of Radiance', 'Lightning Lure', 'Hellish Rebuke', 'Absorb Elements', 'Shield', 'Sleep', 'Animal Friendship', 'Bane', 'Bless', 'Command', 'Compelled Duel', 'Dissonant Whispers', 'Heroism', 'Hex', 'Silvery Barbs', "Tasha's Hideous Laughter", 'Ray of Frost', 'Frostbite', 'Booming Blade', 'Green-Flame Blade', 'Arms of Hadar', 'Ensnaring Strike', 'Entangle', 'Find Familiar', 'Fog Cloud', 'Goodberry', 'Grease', 'Hail of Thorns', 'Ice Knife', "Tenser's Floating Disk", 'Unseen Servant', 'Catapult', 'Create or Destroy Water', 'Divine Favor', 'Expeditious Retreat', 'Feather Fall', 'Jump', 'Longstrider', 'Magnify Gravity', 'Purify Food and Drink', 'Zephyr Strike', 'Color Spray', 'Disguise Self', 'Distort Value', 'Illusory Script', 'Silent Image', 'Cause Fear', 'False Life', 'Inflict Wounds', 'Ray of Sickness', 'Wrathful Smite', 'Beast Bond', 'Comprehend Languages', 'Detect Evil and Good', 'Detect Magic', 'Detect Poison and Disease', 'Gift of Alacrity', "Hunter's Mark", 'Identify', 'Speak with Animals', 'Alarm', 'Ceremony']),
  } as unknown as Character;
}

export const W = 14, H = 10;
export const dungeon: Dungeon = {
  id: 'cantrip-hall', name: 'Hall', width: W, height: H,
  cells: Array.from({ length: H }, () => new Array(W).fill(1)), rooms: [], entities: [],
} as unknown as Dungeon;

/** Math.random pinned for the duration of fn: 0 → every d20 is 1 / every die is 1; 0.999 → every die is its max. */
export async function withDice<T>(value: number, fn: () => Promise<T>): Promise<T> {
  const real = Math.random;
  Math.random = () => value;
  try { return await fn(); } finally { Math.random = real; }
}

/** One check: a vitest test. A failed one never reached its teardown, so drop its fight here so it can't poison the next. */
export function check(name: string, fn: () => Promise<void>): void {
  it(name, async () => {
    try { await fn(); }
    catch (err) {
      for (const f of fightsIn(SLUG)) { f.ended = true; unregisterFight(SLUG, f); }
      stateEngines.delete(SLUG);
      throw err;
    }
  }, 180_000);
}

export let aria: Socket;
export const swings: AttackResult[] = [];
export const swingsSpell: unknown[] = [];
/** Every combat:invisible the client was sent. */
export const invisibleEvents: { targetId: string; targetName: string; active: boolean }[] = [];
export const spellOf = (name: string): Spell => {
  const s = findSpell(name);
  assert.ok(s, `${name} exists`);
  return s;
};

/** A fresh fight: Aria (and ally Bex) vs the given zombies. Positions are cells. */
export function fight(zombies: Record<string, { gx: number; gy: number }>, withAlly = false, sizes: Record<string, string> = {}, extra: { allies?: string[]; types?: Record<string, string> } = {}) {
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

export const cast = async (spell: string, targetIds: string[], extra: Record<string, unknown> = {}) => {
  const s = spellOf(spell);
  aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: s, slotLevel: s.level, targetIds, ...extra });
  await sleep(1500);
};

/** A weapon swing that carries a cantrip — what the client sends for Booming Blade / Green-Flame Blade. */
/** A reach weapon (10 ft) — for a melee swing with something between, now that the server checks reach. */
export const glaive = { ...new Weapon(SRD_WEAPONS.Glaive!), id: 'glaive' };
export const bladeSwing = async (spell: string, targetId: string, weapon: { id: string } = sword) => {
  aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, bonusSpell: spellOf(spell), actionType: 'action' });
  await sleep(1500);
  return swings[swings.length - 1]!;
};
export const setLevel = (level: number) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, level, proficiencyBonus: level >= 5 ? 3 : 2 }));

export const withWall = (cells: [number, number][]) => { for (const [x, y] of cells) dungeon.cells[y]![x] = 0; };
export const clearWall = (cells: [number, number][]) => { for (const [x, y] of cells) dungeon.cells[y]![x] = 1; };

export const prop = (id: string, name: string, x: number, y: number) => ({ id, type: 'object', name, x, y, discovered: true, width: 1, height: 1 }) as unknown as Dungeon['entities'][number];
export const castAttack = async (spell: string, targetIds: string[]) => {
  aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel: 0, targetIds });
  await sleep(1500);
};

export const staff = { id: 'qstaff', type: 'weapon', name: 'Quarterstaff', description: '', quantity: 1, damage: '1d6', damageType: 'Bludgeoning', attackBonus: 0, range: 5, properties: ['simple'], isFinesse: false };
export const equip = (mainHand: string) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== 'qstaff'), staff] as never, equipment: { ...c.equipment, mainHand } }));
export const inventoryOf = async () => (await getCharacter(SLUG, idOf('Aria')))!.inventory ?? [];

export const resetSlots = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [], pactSlotsUsed: 0, conditions: [], currentHp: 40, tempHp: 0, death: undefined as never }));
/** Slots spent at levels 1-3 (a wizard 5 has no more), as [1st, 2nd, 3rd]. */
export const slotsUsed = async () => { const used = (await getCharacter(SLUG, idOf('Aria')))!.spellSlotsUsed ?? []; return [0, 1, 2].map(i => used[i] ?? 0); };
export const hpOf = (f: { z: Record<string, Participant> }, id: string) => f.z[id]!.creature!.currentHp;
/** A spell attack roll (Chromatic Orb, Chaos Bolt, Spellfire Flare, Witch Bolt, Guiding Bolt) at a chosen slot. */
export const attackAt = async (spell: string, targetIds: string[], slotLevel: number, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel, targetIds, ...extra });
  await sleep(1500 + 600 * targetIds.length);
};
/** Puts `weapon` in Aria's main hand (replacing her copy of the same id) — the server only swings a held weapon, with its own stats. */
export const hold = (weapon: { id: string }) => updateCharacter(SLUG, idOf('Aria'), c => ({
  ...c,
  inventory: [...(c.inventory ?? []).filter(i => i.id !== weapon.id), weapon as never],
  equipment: { ...c.equipment, mainHand: weapon.id },
}));
/** A weapon swing that carries a bundled smite, cast at `slot`. */
export const smiteSwing = async (spell: string, targetId: string, slot: number, weapon: typeof sword = sword) => {
  await hold(weapon);
  aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, bonusSpell: spellOf(spell), bonusSpellSlotLevel: slot, actionType: 'action' });
  await sleep(1500);
  return swings[swings.length - 1]!;
};
export const plainSwing = async (targetId: string, weapon: typeof sword = sword) => {
  await hold(weapon);
  aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, actionType: 'action' });
  await sleep(1500);
  return swings[swings.length - 1]!;
};
export const turnOf = (id: string) => ({ participantId: id, participantName: id, isPlayer: false, round: 1 });
export const creatureAttack = (f: ReturnType<typeof fight>, id: string, atk: { name: string; bonus: number; damage: string; damageType?: string; extra?: { damage: string; damageType: string }[]; range?: number }) =>
  resolveCreatureAttack(SLUG, f.z[id]!, f.z[id]!.creature!, atk as never, f.aria, dungeon.positions!, dungeon.positions!.Aria);
/** Answers the next reaction offer with `key`, remembering what was offered. */
export const answerReaction = (key: string) => {
  const offers: { options: { key?: string; spellName: string }[] }[] = [];
  const fn = (o: { requestId: string; options: { key?: string; spellName: string }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: key }); };
  aria.on('combat:reaction:offer', fn);
  return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
};
export const chats: string[] = [];
export const absorbed = async (f: ReturnType<typeof fight>) => {
  getStateEngine(SLUG).register(new RetaliationOfferHook({ id: 'reaction-broker:retaliate:aria', ownerId: idOf('Aria'), source: 'Reaction (retaliate)' }));
  const ans = answerReaction('Absorb Elements@2');
  await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Fire Bolt', bonus: 20, damage: '1d4', damageType: 'Fire' }); await sleep(1500); });
  ans.stop();
};

export const saveResults: { outcomes: { targetId: string; saved: boolean; breakdown: { mode: string } }[] }[] = [];
/** A cast at a chosen slot level. */
export const castAt = async (spell: string, targetIds: string[], slotLevel: number, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel, targetIds, ...extra });
  await sleep(1500 + 500 * targetIds.length);
};
export const conditionsOf = (f: { z: Record<string, Participant> }, id: string) => f.z[id]!.creature!.conditions.map(c => c.name);
export const startRound = (f: ReturnType<typeof fight>, n = 1) => { f.enc.rounds.push(new Round(n)); f.aria.refillResources(); };
/** What the engine does when `id`'s turn starts / ends. */
export const beginTurn = (id: string, round = 1, isPlayer = false) => getStateEngine(SLUG).trigger('beforeTurn', { participantId: id, participantName: id, isPlayer, round });
export const endTurn = (id: string, round = 1, isPlayer = false) => getStateEngine(SLUG).trigger('afterTurn', { participantId: id, participantName: id, isPlayer, round });
/** Starts `id`'s turn the way the lifecycle does: refill, then what holds it takes back, then its start-of-turn hooks. */
export const startTurnOf = async (f: ReturnType<typeof fight>, id: string, round = 1) => {
  const p = f.enc.findParticipant(id)!;
  p.refillResources();
  await enforceActionLocks(SLUG, id);
  await beginTurn(id, round, p.isPlayer);
  return p;
};
export const cellDist = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/** Math.random pinned to a sequence (each call takes the next value; 0.5 once it runs out). */
export const withSeq = async <T>(values: number[], fn: () => Promise<T>): Promise<T> => {
  const real = Math.random; const queue = [...values];
  Math.random = () => queue.shift() ?? 0.5;
  try { return await fn(); } finally { Math.random = real; }
};
export const registerBarbs = () => {
  const engine = getStateEngine(SLUG);
  engine.register(new ReactionOfferHook({ id: 'reaction-broker:defend:aria', ownerId: idOf('Aria'), source: 'Reaction (defend)' }));
  engine.register(new RerollOfferHook({ id: 'reaction-broker:reroll-attack', ownerId: idOf('Aria'), source: 'Reaction (reroll)', stage: 'afterAttackRoll' }));
  engine.register(new RerollOfferHook({ id: 'reaction-broker:reroll-save', ownerId: idOf('Aria'), source: 'Reaction (reroll)', stage: 'afterSave' }));
};
export const barbsOwed = (id: string) => getStateEngine(SLUG).getHooksOwnedBy(id, 'grantAdvantageSelf').length;

export const cellsOf = (spell: string) => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === spell);
export const hasCondition = async (id: string, name: string) => ((await getCharacter(SLUG, id))!.conditions ?? []).some(c => c.name === name);

export const rolls: { label: string; breakdown: { mode: string } }[] = [];
export const bow = { ...sword, id: 'bow', name: 'Shortbow', damage: '1d6', damageType: 'Piercing', range: 80, properties: ['ammunition', 'two-handed'] };
/** A weapon swing from Aria — what the client sends for a plain attack. */
export const swingAt = async (targetId: string, weapon: typeof sword | typeof bow = sword) => {
  await hold(weapon);
  aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId, weapon, actionType: 'action' });
  await sleep(1500);
};
export const armed = () => !!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')];
export const concentrationOf = async () => ((await getCharacter(SLUG, idOf('Aria')))!.conditions ?? []).find(c => c.name === 'Concentrating')?.concentration;

/** A leveled spell-attack cast from Aria (Ice Knife). */
export const spellAttackAt = async (spell: string, targetIds: string[], slotLevel: number) => {
  aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel, targetIds });
  await sleep(1500);
};

export const rosterNames = async () => (await loadPartyAllies(SLUG)).map(a => a.name);

export const granted: number[] = [];
export const speedOf = (id: string, base = 30) => effectiveSpeedFor(SLUG, id, base);
export const fireBolt = async (targetId: string) => { await castAttack('Fire Bolt', [targetId]); };

/** Answers every reaction offer with `spellName` (null declines), remembering what was offered. */
export const replyToOffers = (spellName: string | null) => {
  const offers: { options: { kind: string; spellName: string }[] }[] = [];
  const fn = (o: { requestId: string; options: { kind: string; spellName: string }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName }); };
  aria.on('combat:reaction:offer', fn);
  return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
};
export const spent = (p: Participant) => !p.hasResource('reaction');

export const loose = (id: string, name: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type: 'object', name, x, y, discovered: true, width: 1, height: 1, ...extra }) as never;
export const entityOf = (id: string) => dungeon.entities.find(e => e.id === id);

export const studied: { targetId: string; tags: { tagName: string; succeeded: boolean }[] }[] = [];
export const studyIt = (targetId: string, roll: number) => withDice(roll, async () => { aria.emit('combat:illusion:investigate', { targetId, investigatorId: idOf('Aria') }); await sleep(1000); });

export const creatureHit = (f: ReturnType<typeof fight>, id: string, mode?: string) => withDice(0.5, async () => {
  const z = f.z[id]!;
  await resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria);
  await sleep(300);
  if (mode) assert.strictEqual(swings.at(-1)!.breakdown.mode, mode, JSON.stringify(swings.at(-1)!.breakdown.modeSources));
});

export const told: string[] = [];
/** Why the server refused a cast or attack (`combat:attack:blocked`). */
export const blocked: string[] = [];
/** Every `combat:spell:vfx` Aria's socket saw — the cast visual, one per paid cast. */
export const vfxCasts: SpellVfxPayload[] = [];
/** The damage type on every `combat:damage:dealt` (drives the client's element hit flare). */
export const dealtTypes: (string | undefined)[] = [];
export const hasHookOf = (id: string, kind: string) => getStateEngine(SLUG).hasHookOwnedBy(id, kind);

/** Starts this file's own server, campaign and socket. Each spell test file calls it once, with its own slug. */
export async function bootFixture(name: string): Promise<void> {
  SLUG = `__selfcheck-spells-${name}__`;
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

  registerCollectors();
}

/** Stops the socket and deletes the throwaway campaign. */
export async function shutdownFixture(): Promise<void> {
  aria?.close();
  await sleep(500); // a chat line may still be mid-write; deleting the campaign under it fails the write
  await new Promise<void>(r => httpServer.close(() => r()));
  await deleteCampaign(SLUG).catch(() => {});
}

/** Everything the checks listen for on Aria's socket, collected into the arrays below. */
function registerCollectors(): void {
  aria.on('combat:invisible', (e: (typeof invisibleEvents)[number]) => invisibleEvents.push(e));
  aria.on('chat:message', (m: { text: string }) => chats.push(m.text));
  aria.on('combat:spell:save:result', (r: (typeof saveResults)[number]) => saveResults.push(r));
  aria.on('combat:roll', (r: (typeof rolls)[number]) => rolls.push(r));
  aria.on('movement:granted', ({ ft }: { ft: number }) => granted.push(ft));
  aria.on('combat:illusion:investigate:result', (r: (typeof studied)[number]) => studied.push(r));
  aria.on('chat:message', (m: { text?: string }) => { if (m.text) told.push(m.text); });
  aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  aria.on('combat:spell:vfx', (e: SpellVfxPayload) => vfxCasts.push(e));
  aria.on('combat:damage:dealt', ({ damageType }: { damageType?: string }) => dealtTypes.push(damageType));
}
