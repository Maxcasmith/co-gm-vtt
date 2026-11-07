import { attackDamageType, type Character, type Dungeon, type DungeonEntity, type DungeonRoom, type EnemyAction, type EnemyStatBlock, type Manoeuvre, type RosterKit, type RosterVariant } from 'shared';
import { CR_XP } from '@/state.ts';
import { randomUUID } from 'node:crypto';
import { tacticsForRole } from '@/combat/ai/roleTemplates.ts';
import { measureParty, poolFor, wardCut } from './bossBudget.ts';
import { buyEncounter, groupNumbers, roomTarget, type Bought, type GroupNumbers, type Option } from './encounterBudget.ts';
import { crSpace, fitDice } from './bossKit.ts';
import { castsIn, weightsOf } from './rosterStage.ts';
import { findFreeCell, occupiedCells, pendingSpawnEntity } from './placer.ts';
import { broadcastDungeon, roomAt } from './index.ts';
import { generateCreaturePortraits } from './creaturePortraits.ts';
import { getConfig, getWorldMeta, listCharacters, saveDungeon } from '@/storage.ts';
import { logError } from '@/logger.ts';

/**
 * A dungeon's ordinary fights, bought for the party (Max, 2026-10-28): each room generation planned a fight for
 * (RoomEncounter) is bought at session start from the roster (encounterBudget.ts) and its bodies placed; a later session
 * start buys it again for the party as it now stands, until any of it has been seen — then only its numbers are
 * refitted, the bodies the party saw stay. A fight starting refits it for the group in it and marks it fought: never
 * touched again. The story's own fighters standing in the room are bought first, as they are. Every body attacks on
 * sight; temperament still lets the party talk one down (combat/parley.ts). One stat block per group, placed per body.
 */

/** The story's own fighters standing in the room when it's bought — never the boss, a bystander or the party's side.
 * ponytail: one the story brought in later (`appears`) and not yet fought is bought too at the next session start; mark
 * spawned entities if a creature meant to be fled gets scaled down that way. */
const castOf = (d: Dungeon, room: DungeonRoom): DungeonEntity[] => d.entities.filter(e => e.type === 'creature' && e.statBlock
  && !room.encounter?.groups?.some(g => g.entities.includes(e.id)) && roomAt(d, e.x, e.y)?.id === room.id
  && !e.statBlock.isBoss && e.statBlock.role !== 'Civilian' && e.statBlock.side?.toLowerCase() !== 'party' && !e.surrendered);

/** What a story creature is to the shop: a variant of its own, its role and moves fixed, from its block as written. */
const castOption = (id: string, b: EnemyStatBlock): Option => ({ variant: { id, rank: 'regular', weights: weightsOf(b) }, role: b.role ?? 'Infantry', ladder: 0, free: b.actions?.length ?? 0 });
/** Each story fighter's block as generation wrote it — from its group once bought, else as it stands. */
const basesOf = (room: DungeonRoom, cast: DungeonEntity[]) => new Map(cast.map(e => [e.id, room.encounter?.groups?.find(g => g.variant === e.id)?.base ?? e.statBlock!]));

/** The roster's kinds expected here, in each role they may fill. */
function optionsFor(d: Dungeon, room: DungeonRoom): Option[] {
  return (d.roster ?? []).filter(v => room.encounter!.variants.includes(v.id)).flatMap(v => v.roles.map(role => ({
    variant: v, role, ladder: v.kits[role]?.ladder.length ?? 0, free: v.kits[role]?.actions.length ?? 0,
  })));
}

/** The room's limit: a body to about every six floor cells, and never more than the party's size twice over and two. */
const maxBodies = (room: DungeonRoom, heroes: number) => Math.max(1, Math.min(heroes * 2 + 2, Math.floor((room.width * room.height) / 6)));

/** The CR its numbers match (crSpace), so XP, parley and loot read what it really is. */
function crOf(n: GroupNumbers): number {
  const off = (cr: number) => { const s = crSpace(cr); return Math.abs(Math.log(n.hp / s.hp)) + Math.abs(Math.log(Math.max(1, n.round) / Math.max(1, s.dpr))); };
  return CR_XP.map(([cr]) => cr).reduce((a, b) => (off(b) < off(a) ? b : a));
}

/** Dice for `target` on the model's die, stepped down while it's far bigger than the target — "1d8-4" averages 0.5 but
 * crits for 12, a one-shot on a 7 HP hero; "1d4-2" averages the same and never can. */
function fitTo(dice: string, target: number): string {
  let die = Number(dice.match(/d(\d+)/)?.[1] ?? 6);
  for (const step of [12, 10, 8, 6, 4]) if (step < die && (die + 1) / 2 > target * 1.5) die = step;
  return fitDice(`1d${die}`, target);
}

/** The boss's cast-only manoeuvres — a fighter that bought an action uses it before it swings (its role has none). */
const CASTS = (): Manoeuvre[] => tacticsForRole('Boss').filter(m => m.id === 'boss-unleash' || m.id === 'boss-rally');

/** One group's stat block: its base (the catalogue block), its kit at what it bought, the engine's numbers. */
function compose(base: EnemyStatBlock, who: Pick<RosterVariant, 'name' | 'appearance' | 'side' | 'temperament'>, role: Option['role'], kit: RosterKit, g: Bought, n: GroupNumbers): EnemyStatBlock {
  const fit = (a: EnemyAction): EnemyAction =>
    a.kind === 'aoe' ? { ...a, damage: fitTo(a.damage, n.actionDamage + wardCut(n.wards, a.damageType)), saveDC: n.dc }
      : a.kind === 'debuff' ? { ...a, saveDC: n.dc }
        : a.kind === 'heal' ? { ...a, healFormula: fitTo(a.healFormula, n.actionDamage) } : a;
  const actions = [...kit.actions, ...kit.ladder.slice(0, g.upgrades.actions)].map(fit);
  // Each blow fitted with what the party's wards cut off its type added back (wardCut), as a boss's are.
  const attacks = kit.attacks.map(a => ({ ...a, bonus: n.hit, damage: fitTo(a.damage, n.round / n.attacks + wardCut(n.wards, attackDamageType(a))) }));
  const { multiattack: _m, actions: _a, tactics: _t, meets: _me, regard: _r, temperament: _te, ...rest } = base;
  return {
    ...rest, name: who.name, appearance: who.appearance, role, side: who.side, ...(who.temperament ? { temperament: who.temperament } : {}),
    hp: n.hp, ac: n.ac, cr: crOf(n), attacks, ...(n.attacks > 1 ? { multiattack: n.attacks } : {}),
    ...(actions.length ? { actions } : {}),
    // A caster's role already casts; a fighter given an action gets the cast before its own way of fighting.
    ...(actions.length && !castsIn(role) ? { tactics: [...CASTS(), ...tacticsForRole(role)] } : {}),
  };
}

/** Each group's block for this party: a roster kind's from its kit, a story creature's from its own moves. */
function blocksFor(d: Dungeon, groups: Bought[], options: Option[], party: ReturnType<typeof measureParty>, bases: Map<string, EnemyStatBlock>): Map<string, EnemyStatBlock> {
  const out = new Map<string, EnemyStatBlock>();
  for (const g of groups) {
    const o = options.find(x => x.variant.id === g.variant && x.role === g.role)!;
    const n = groupNumbers(g, o, party);
    const v = d.roster?.find(x => x.id === g.variant);
    const cast = v ? undefined : bases.get(g.variant);
    const base = v?.block ?? cast!;
    const kit = v?.kits[g.role] ?? { attacks: cast!.attacks, actions: cast!.actions ?? [], ladder: [] };
    const who = v ?? { name: cast!.name, appearance: cast!.appearance ?? cast!.name, side: cast!.side ?? '', ...(cast!.temperament ? { temperament: cast!.temperament } : {}) };
    const block = compose(base, who, g.role, kit, g, n);
    // A story creature keeps how it meets the party — a talker still talks first.
    out.set(`${g.variant}:${g.role}`, cast ? { ...block, ...(cast.meets ? { meets: cast.meets } : {}), ...(cast.regard !== undefined ? { regard: cast.regard } : {}) } : block);
  }
  return out;
}

/** Buys a room for `party` from nothing: its old bodies gone, new ones placed nearest its centre. */
function buyRoom(d: Dungeon, room: DungeonRoom, chars: Character[]): DungeonEntity[] {
  const enc = room.encounter!;
  const old = new Set(enc.groups?.flatMap(g => g.entities) ?? []);
  d.entities = d.entities.filter(e => !old.has(e.id));
  const party = measureParty(chars), cast = castOf(d, room), bases = basesOf(room, cast), roster = optionsFor(d, room);
  const story = cast.map(e => castOption(e.id, bases.get(e.id)!));
  const { groups } = buyEncounter(roomTarget(enc.tier, `${d.id}:${room.id}`), poolFor(chars.map(c => c.level ?? 1)), party, roster, enc.tier, maxBodies(room, party.size), story);
  const blocks = blocksFor(d, groups, [...roster, ...story], party, bases);
  const placed: DungeonEntity[] = [];
  const centre = { x: room.x + Math.floor(room.width / 2), y: room.y + Math.floor(room.height / 2) };
  enc.groups = groups.map(g => {
    const block = blocks.get(`${g.variant}:${g.role}`)!;
    const castHere = cast.find(e => e.id === g.variant);
    if (castHere) { castHere.statBlock = { ...block, id: castHere.statBlock!.id }; return { ...g, entities: [], base: bases.get(castHere.id)! }; }
    const entities: string[] = [];
    for (let i = 0; i < g.count; i++) {
      const cell = findFreeCell(room, centre.x, centre.y, occupiedCells(d), d.cells, block.size);
      if (!cell) break;
      const e = pendingSpawnEntity({ roomId: room.id, statBlock: { ...block, id: randomUUID() } }, cell.x, cell.y);
      d.entities.push(e);
      placed.push(e);
      entities.push(e.id);
    }
    return { ...g, entities };
  });
  enc.state = 'bought';
  return placed;
}

/** A bought room's numbers for `chars`, its bodies as they stand — the count is never changed once seen. */
function refitRoom(d: Dungeon, room: DungeonRoom, chars: Character[]): void {
  const enc = room.encounter!;
  if (!enc.groups?.length) return;
  const party = measureParty(chars);
  // Only what it bought: its story fighters by the groups that name them, never whoever has walked in since.
  const cast = enc.groups.flatMap(g => d.entities.filter(e => e.id === g.variant && e.statBlock));
  const bases = basesOf(room, cast);
  const options = [...optionsFor(d, room), ...cast.map(e => castOption(e.id, bases.get(e.id)!))];
  // Its purchase again on the same counts: every body it has given to the shop as already bought (no room for more), so
  // only the bricks and ladder are bought for this party.
  const fixed = buyEncounter(roomTarget(enc.tier, `${d.id}:${room.id}`), poolFor(chars.map(c => c.level ?? 1)), party, [], enc.tier, 0, enc.groups.flatMap(g => {
    const o = options.find(x => x.variant.id === g.variant && x.role === g.role);
    return o ? Array.from({ length: g.count }, () => o) : [];
  }));
  const blocks = blocksFor(d, fixed.groups, options, party, bases);
  for (const g of enc.groups) {
    const block = blocks.get(`${g.variant}:${g.role}`);
    if (!block) continue;
    for (const e of d.entities) if (g.entities.includes(e.id) || e.id === g.variant) e.statBlock = { ...block, id: e.statBlock?.id ?? e.id };
  }
}

/**
 * Session start (and a dungeon made mid-play): every room not yet fought, bought for the party as it stands — a room
 * none of whose bodies has been seen is bought anew, one seen only refitted. Returns the bodies placed, for their
 * portraits; the caller saves and sends the dungeon.
 */
export function buildEncounters(d: Dungeon, chars: Character[]): DungeonEntity[] {
  if (!chars.length) return [];
  const placed: DungeonEntity[] = [];
  for (const room of d.rooms) {
    const enc = room.encounter;
    if (!enc || enc.state === 'fought') continue;
    const seen = enc.groups?.some(g => d.entities.some(e => e.discovered && (g.entities.includes(e.id) || e.id === g.variant)));
    if (seen) refitRoom(d, room, chars);
    else placed.push(...buyRoom(d, room, chars));
  }
  return placed;
}

/** A fight starting: each bought room it touches refitted for the group fighting it, then marked fought. */
export function fightEncounters(d: Dungeon, entities: DungeonEntity[], chars: Character[]): boolean {
  let changed = false;
  for (const room of d.rooms) {
    const enc = room.encounter;
    if (enc?.state !== 'bought' || !entities.some(e => roomAt(d, e.x, e.y)?.id === room.id)) continue;
    if (chars.length) refitRoom(d, room, chars);
    enc.state = 'fought';
    changed = true;
  }
  return changed;
}

/** Session start, or a dungeon made mid-play: each of the campaign's dungeons with a fight left in it bought for its
 * party as it stands, saved and sent — the bodies placed get their portraits (drawn already, if their kind's was). */
export async function prepareEncounters(cid: string, dungeons: Dungeon[]): Promise<void> {
  const open = dungeons.filter(d => d.rooms.some(r => r.encounter && r.encounter.state !== 'fought'));
  if (!open.length) return;
  const [chars, config, meta] = await Promise.all([listCharacters(cid), getConfig(), getWorldMeta(cid)]);
  for (const d of open) {
    const placed = buildEncounters(d, chars);
    await saveDungeon(cid, d);
    broadcastDungeon(cid, d);
    if (placed.length) void generateCreaturePortraits(placed, config, meta?.genre).catch(err => logError('dungeon/encounterBuild:portraits', err));
  }
}
