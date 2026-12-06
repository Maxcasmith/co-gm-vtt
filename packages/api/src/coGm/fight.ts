import { randomUUID } from 'node:crypto';
import { PICKABLE_ROLES, type EnemyStatBlock, type GmCreatureOption, type GmFightPick } from 'shared';
import type { Encounter } from '../domain/encounter.ts';
import { getWorldMeta, listCharacters } from '../storage.ts';
import type { Socket } from 'socket.io';
import { fightDungeon, fightsIn, toFight } from '../state.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { getPartyGroups, postChat } from '../partyGroups.ts';
import { claimVictory, grantXp } from '../combat/runtime/damage.ts';
import { endCombat, endCombatFled, syncFight } from '../combat/runtime/lifecycle.ts';
import { dropGmTurn, gmTurnNow } from './creatureTurn.ts';
import { catalogueGenre, parseTemplateKey, readCreatureBucket, slotTemplates, templatePortraitUrl, templateStatBlock } from '../dungeon/creatureCatalogue.ts';
import { buildEnemy, randomName } from '../testBattle/enemies.ts';
import { startPickedFight } from '../testBattle/fight.ts';
import { GmRefusal } from './refusal.ts';
import { liveScene } from './scenes.ts';
import { readLibraryArena } from '../storageArenas.ts';
import { readGmBoss } from '../storageBosses.ts';
import { readGmEncounter } from '../storageEncounters.ts';
import { encounterBlocks } from './encounterPrice.ts';
import { partyFor } from './bossPrice.ts';

// A co-GM game's fights, started by hand from the GM's seat (docs/CO-GM.md, chunk 2a): the creatures the GM picked,
// a fresh battle room, no model call. Creature turns then wait on the GM (coGm/creatureTurn.ts).

/** Most creatures one fight takes: a crowded battle room still has to fit them. */
export const MAX_FIGHT_CREATURES = 30;
const ENEMIES = 'enemies';

type Pickable = typeof PICKABLE_ROLES[number];

/** Every creature catalogue template this game's genre has, for the GM's picker. */
export async function creatureOptions(cid: string): Promise<GmCreatureOption[]> {
  const bucket = await readCreatureBucket((await getWorldMeta(cid))?.genre);
  return Object.entries(bucket).flatMap(([type, sizes]) => Object.entries(sizes ?? {}).flatMap(([size, slugs]) =>
    Object.entries(slugs ?? {}).map(([slug, t]) => ({ key: `${type}/${size}/${slug}`, name: t.statBlock.name, cr: t.statBlock.cr, type, size }))))
    .sort((a, b) => a.cr - b.cr || a.name.localeCompare(b.name));
}

/** The picks, as one stat block per creature — or the reason they can't be fought. Several of one kind are numbered. */
async function buildPicks(cid: string, picks: unknown): Promise<EnemyStatBlock[] | string> {
  if (!Array.isArray(picks) || !picks.length) return 'Pick at least one creature';
  const genre = (await getWorldMeta(cid))?.genre;
  const bucket = await readCreatureBucket(genre);
  let total = 0;
  const out: EnemyStatBlock[] = [];
  const taken = new Set<string>();
  for (const pick of picks as Partial<GmFightPick & { template: unknown; role: unknown; bossId: unknown; encounterId: unknown }>[]) {
    const count = pick?.count;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return 'Each pick needs a whole number of creatures';
    if ((total += count) > MAX_FIGHT_CREATURES) return `A fight takes at most ${MAX_FIGHT_CREATURES} creatures`;
    if (typeof pick.template === 'string') {
      const key = parseTemplateKey(pick.template);
      const template = key && slotTemplates(bucket, key.type, key.size)[key.slug];
      if (!key || !template) return `No creature "${pick.template}" in this game's bestiary`;
      const base = templateStatBlock(key.slug, template.statBlock);
      const portraitSrc = templatePortraitUrl(catalogueGenre(genre), pick.template);
      for (let i = 1; i <= count; i++) {
        out.push({ ...structuredClone(base), id: randomUUID(), name: count > 1 ? `${base.name} ${i}` : base.name, portraitSrc });
      }
    } else if (typeof pick.role === 'string' && (PICKABLE_ROLES as readonly string[]).includes(pick.role)) {
      const role = pick.role as Pickable;
      for (let i = 0; i < count; i++) {
        const name = randomName(role, taken);
        taken.add(name);
        out.push(buildEnemy(role, name));
      }
    } else if (typeof pick.bossId === 'string') {
      // A boss is one of a kind: exactly as the GM saved it (docs/CO-GM.md, chunk 2c), under a fresh id each fight.
      if (count !== 1) return 'A boss fights alone: pick it once';
      const saved = await readGmBoss(cid, pick.bossId);
      if (!saved) return "No such boss in this game's library";
      out.push({ ...structuredClone(saved.boss), id: randomUUID(), isBoss: true });
    } else if (typeof pick.encounterId === 'string') {
      // A saved encounter (Encounter Design): each unit fitted for the encounter's party as it stands, one per body.
      if (count !== 1) return 'An encounter is picked once';
      const enc = await readGmEncounter(cid, pick.encounterId);
      if (!enc) return "No such encounter in this game";
      const chars = await partyFor(cid, enc.party);
      if (!chars.length) return 'There is no one in the party to fight it';
      const units = await encounterBlocks(cid, enc, chars);
      total += units.reduce((t, u) => t + u.count, 0) - 1;
      if (!units.length) return 'That encounter has no creatures yet';
      if (total > MAX_FIGHT_CREATURES) return `A fight takes at most ${MAX_FIGHT_CREATURES} creatures`;
      for (const { block, count: n } of units) {
        for (let i = 1; i <= n; i++) out.push({ ...structuredClone(block), id: randomUUID(), name: n > 1 ? `${block.name} ${i}` : block.name });
      }
    } else return 'Each pick is a bestiary creature, a quick role, a boss or a saved encounter';
  }
  return out;
}

/** Starts the GM's fight, on a library arena when `arenaId` names one (a fresh copy of it), else a fresh battle room.
 * Throws the reason to show the GM when it can't. */
export async function startGmFight(cid: string, picks: unknown, arenaId?: unknown): Promise<void> {
  const built = await buildPicks(cid, picks);
  if (typeof built === 'string') throw new GmRefusal(built);
  const arena = arenaId === undefined || arenaId === null ? null : typeof arenaId === 'string' ? await readLibraryArena(cid, arenaId) : null;
  if ((arenaId ?? null) !== null && !arena) throw new GmRefusal('No such arena');
  // A scene a group stands on is fought on as it stands (chunk 4c); any other is a fresh copy.
  const onTable = arena && Object.values((await getPartyGroups(cid)).locations ?? {}).includes(arena.id) ? await liveScene(cid, arena.id) : undefined;
  try {
    await startPickedFight(cid, built.map(statBlock => ({ teamId: ENEMIES, statBlock })), new Map([[ENEMIES, 'Enemies']]), arena, onTable);
  } catch (err) {
    // startPickedFight's own refusals (nobody free to fight) are the GM's to read, not bugs.
    throw err instanceof Error && PICKED_FIGHT_REFUSALS.has(err.message) ? new GmRefusal(err.message) : err;
  }
}
const PICKED_FIGHT_REFUSALS = new Set(['Nobody is connected', 'Add at least one enemy']);

/** The fight the GM is running: the one open fight. ponytail: with the party split into two fights at once, the first;
 * the GM picking which one is in the Laterbase. */
function gmFight(cid: string): Encounter {
  const f = fightsIn(cid).find(e => !e.ended);
  if (!f) throw new GmRefusal('There is no fight to end');
  return f;
}

/** A GM sitting down mid-fight saw none of it: the battle map, where everyone stands, the turn order, the stat blocks
 * and the creature turn waiting on them. With no fight on, that there's none and nothing waits. */
export function sendGmFight(cid: string, socket: Socket): void {
  const fight = fightsIn(cid).find(e => !e.ended);
  const arena = fight && fightDungeon(cid, fight);
  if (arena) {
    broadcastDungeon(cid, arena, socket);
    for (const [tokenId, pos] of Object.entries(arena.positions ?? {})) socket.emit('token:moved', { tokenId, ...pos, teleport: true });
  }
  if (fight) syncFight(fight, socket as unknown as ReturnType<typeof toFight>);
  else socket.emit('combat:state', false); // a GM reconnecting after the fight ended drops the one it still shows
  socket.emit('gm:turn', gmTurnNow(cid));
}

/** Ends the GM's fight: won (a full-AI victory, XP for every enemy), fled (no XP), or called off (no XP, no win). */
export async function endGmFight(cid: string, how: unknown): Promise<void> {
  if (how !== 'won' && how !== 'fled' && how !== 'off') throw new GmRefusal('End it as won, fled, or called off');
  const fight = gmFight(cid);
  if (how === 'won') {
    // claimVictory counts every enemy not yet out as beaten: the GM has called it.
    claimVictory(cid, fight);
    if (!fight.ended) throw new GmRefusal("It can't be won yet: a side that turned on the party is still fighting");
  } else if (how === 'fled') endCombatFled(cid, fight);
  else {
    // A fight brought back after an API restart knows its players only by name (pendingPlayerNames) until they rejoin it.
    const fighters = [...new Set([...fight.players.filter(p => p.isPlayer).map(p => p.name), ...fight.pendingPlayerNames])];
    void postChat(cid, { text: 'The GM calls the fight off.', senderName: 'System', timestamp: Date.now() }, fighters);
    const audience = toFight(fight, cid);
    await endCombat(cid, fight);
    audience.emit('combat:state', false);
  }
  dropGmTurn(cid, fight);
}

/** Most XP one hand-out gives: well past a level 20 hero's whole track, so a typo can't. */
const MAX_XP = 1_000_000;

/** The GM hands these characters XP. */
export async function giveXp(cid: string, characterIds: unknown, amount: unknown): Promise<void> {
  if (!Array.isArray(characterIds) || !characterIds.length) throw new GmRefusal('Pick who gets the XP');
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > MAX_XP) throw new GmRefusal(`XP is a whole number from 1 to ${MAX_XP.toLocaleString()}`);
  const party = new Set((await listCharacters(cid)).map(c => c.id));
  if (characterIds.some(id => typeof id !== 'string' || !party.has(id))) throw new GmRefusal("That character isn't in this game");
  await grantXp(cid, characterIds as string[], amount);
}
