import type { BossLoot } from 'shared';
import { Weapon } from 'shared';
import type { Creature } from '../domain/creature.ts';
import type { Encounter, Participant } from '../domain/encounter.ts';
import { getCharacter, getConfig } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { positionsOf, toFight } from '../state.ts';
import { postChat } from '../partyGroups.ts';
import { logError } from '../logger.ts';
import { tokenKey } from './ai/planEvaluator.ts';
import { advanceTurn, turnPayload } from './runtime/lifecycle.ts';
import { claimVictory } from './runtime/damage.ts';
import { applyEffects } from '../effects.ts';

/**
 * Finish Him — a boss at 0 HP doesn't just drop. The fight freezes (no HUD, no movement, nobody's turn) and the adventure
 * log runs a cinematic: the boss's last desperate attacks, one PC at a time, each beat rising higher, the last one
 * finishing it. At least five beats, one per standing PC if there are more; the first goes to whoever landed the blow.
 * The only place the game asks "what do you do?" — the engine adds the question, so it is always there and always to
 * the right PC. Nothing in it can hurt anyone or touch the map: it's narration only.
 *
 * Then, if the boss was the last enemy standing, its killer gets "How would you like to do this?" and the fight is won
 * on their answer. If anything else is still fighting, the cinematic just closes and the battle picks up where it was.
 */

export const MIN_BEATS = 5;

export interface Cinematic {
  bossId: string;
  bossName: string;
  appearance: string;
  /** Participant ids, one beat each, in order. */
  order: string[];
  /** The beat now waiting on its PC; order.length = the "how would you like to do this?" answer. */
  step: number;
  lastHitterId: string;
  /** What has been said so far, for the next beat's prompt. */
  history: string[];
  /** A turn tried to end while frozen — it ends once the cinematic does. */
  advancePending: boolean;
  /** A beat is being written — a reply now would race it. */
  busy: boolean;
}

/** Whose answer the cinematic is waiting on, or undefined when it's frozen on narration. */
export function promptedId(c: Cinematic): string | undefined {
  if (c.busy) return undefined;
  return c.step < c.order.length ? c.order[c.step] : c.lastHitterId;
}

/** Beat order: the killer first, then round the standing PCs in turn order, repeated to fill at least MIN_BEATS. */
export function beatOrder(standing: string[], lastHitterId: string): string[] {
  const at = Math.max(0, standing.indexOf(lastHitterId));
  const ring = [...standing.slice(at), ...standing.slice(0, at)];
  return Array.from({ length: Math.max(MIN_BEATS, ring.length) }, (_, i) => ring[i % ring.length]!);
}

function nearestTo(cid: string, boss: Participant, pcs: Participant[]): Participant | undefined {
  const positions = positionsOf(cid, boss.id);
  const b = positions[boss.id];
  const dist = (p: Participant) => { const q = positions[tokenKey(p)]; return b && q ? Math.max(Math.abs(q.gx - b.gx), Math.abs(q.gy - b.gy)) : Infinity; };
  return [...pcs].sort((x, y) => dist(x) - dist(y))[0];
}

/** What a client's journal needs: whether a finale holds the fight, and whose line it is waiting on. */
export function cinematicState(encounter: Encounter): { active: boolean; promptedName: string | null } {
  const c = encounter.cinematic;
  const id = c && promptedId(c);
  return { active: !!c, promptedName: id ? encounter.findParticipant(id)?.name ?? null : null };
}

function emitPrompted(encounter: Encounter): void {
  toFight(encounter).emit('combat:cinematic', cinematicState(encounter));
}

export type Beat = { kind: 'open'; to: Participant } | { kind: 'beat'; from: Participant; said: string; to: Participant }
  | { kind: 'finale'; from: Participant; said: string; to: Participant } | { kind: 'kill'; from: Participant; said: string }
  | { kind: 'close'; from: Participant; said: string };

async function conditionNote(cid: string, p: Participant): Promise<string> {
  const conds = (await getCharacter(cid, p.id))?.conditions?.map(c => c.name).filter(n => n !== 'Concentrating') ?? [];
  return conds.length ? ` ${p.name} is ${conds.join(' and ')} — they shake it off in the nick of time to see this.` : '';
}

export async function promptFor(cid: string, c: Cinematic, beat: Beat): Promise<string> {
  const n = c.order.length;
  const arc = `Beat ${Math.min(c.step + 1, n)} of ${n}: each beat rises higher than the last, and the last one finishes ${c.bossName} for good.`;
  const recap = c.history.length ? `\nSo far:\n${c.history.join('\n')}\n` : '';
  const head = `You are the DM narrating the cinematic finale of a boss fight in D&D. ${c.bossName} (${c.appearance}) has been beaten — this is its last desperate stand. Pure cinema: it cannot truly hurt anyone and nothing here changes the battlefield, whatever the narration implies. Present tense, second person to whoever acts, vivid and physical, 2-4 sentences. Never ask a question — the game asks it.${recap}`;
  switch (beat.kind) {
    case 'open': return `${head}\n${arc}\n${c.bossName} has just been struck down to its last. Narrate its desperate final surge, ending on it lunging at, seizing or threatening ${beat.to.name}.${await conditionNote(cid, beat.to)}`;
    case 'beat': return `${head}\n${arc}\n${beat.from.name} answers: "${beat.said}". Narrate what that does to ${c.bossName} — it works, spectacularly — then the boss's next, more desperate move, ending on it turning on ${beat.to.name}.${await conditionNote(cid, beat.to)}`;
    case 'finale': return `${head}\n${beat.from.name} answers: "${beat.said}". This is the blow that breaks it: narrate ${c.bossName} collapsing, beaten and helpless, with ${beat.to.name} standing over what is left of it.`;
    case 'kill': return `${head}\n${beat.from.name} delivers the final blow: "${beat.said}". Narrate it — the end of ${c.bossName}, and the silence after.`;
    case 'close': return `${head}\n${beat.from.name} answers: "${beat.said}". This is the blow that ends ${c.bossName} for good: narrate its end in 2-3 sentences, then the battle around them crashing back in — it isn't over yet.`;
  }
}

const FALLBACK: Record<Beat['kind'], (c: Cinematic) => string> = {
  open: c => `${c.bossName} refuses to fall — with a last desperate roar it surges forward.`,
  beat: c => `${c.bossName} reels, and in its desperation strikes out again.`,
  finale: c => `${c.bossName} collapses, broken, at your feet.`,
  kill: c => `${c.bossName} is no more.`,
  close: c => `${c.bossName} is finished — and the battle crashes back in around you.`,
};

/** The model's beat as posted: any question it asked anyway goes (and any echoed "DM:" label), and the game's own goes on the end. */
export function withQuestion(text: string, c: Cinematic, beat: Beat): string {
  // The history it was shown reads "DM: …" — a model that echoes the label loses it here.
  const told = text.replace(/^\s*(DM|Narrator)\s*:\s*/i, '').replace(/["“]?[^.!?"“”]*\?["”]?\s*$/, '').trim() || FALLBACK[beat.kind](c);
  if (beat.kind === 'open' || beat.kind === 'beat') return `${told} ${beat.to.name}, what do you do?`;
  if (beat.kind === 'finale') return `${told} ${beat.to.name}, how would you like to do this?`;
  return told;
}

/** Writes and posts one beat, with the engine's own question on the end. */
async function narrate(cid: string, encounter: Encounter, beat: Beat): Promise<void> {
  const c = encounter.cinematic!;
  c.busy = true;
  emitPrompted(encounter);
  let text = '';
  try {
    const config = await getConfig();
    if (hasFeatureProvider(config, 'combatNarration')) text = (await getFeatureProvider(config, 'combatNarration').complete(await promptFor(cid, c, beat))).trim();
  } catch (err) { logError('combat/finishHim:narrate', err); }
  text = withQuestion(text, c, beat);
  c.history.push(`DM: ${text}`);
  c.busy = false;
  await postChat(cid, { text, senderName: 'Virtual DM', timestamp: Date.now() }, encounter.players.filter(p => p.isPlayer).map(p => p.name));
  emitPrompted(encounter);
}

/**
 * The boss just hit 0 HP. Freezes the fight and opens the cinematic — false when no PC is standing to see it, and the
 * fight carries on as any other death.
 */
export function startFinishHim(cid: string, encounter: Encounter, boss: Creature, sourceId: string | undefined): boolean {
  if (encounter.cinematic || encounter.ended) return false;
  const standing = encounter.turnOrder.filter(p => p.isPlayer && !p.isDown());
  const bossP = encounter.findParticipant(boss.id);
  if (!standing.length || !bossP) return false;
  const killer = standing.find(p => p.id === sourceId) ?? nearestTo(cid, bossP, standing) ?? standing[0]!;
  encounter.cinematic = {
    bossId: boss.id, bossName: boss.name, appearance: boss.appearance ?? boss.name,
    order: beatOrder(standing.map(p => p.id), killer.id), step: 0, lastHitterId: killer.id,
    history: [], advancePending: false, busy: false,
  };
  if (boss.loot) encounter.bossLoot.push({ killerId: killer.id, bossName: boss.name, cr: boss.cr, loot: boss.loot });
  console.log(`[finishHim] ${boss.name} falls — ${encounter.cinematic.order.length} beats, ${killer.name} first`);
  // Nobody's turn: every client's HUD and map moves go dark (resync, so nobody's resources are refilled).
  toFight(encounter).emit('combat:turn', { actorId: '', actorName: '', resync: true });
  void narrate(cid, encounter, { kind: 'open', to: killer });
  return true;
}

/** A line from the prompted PC. False when it isn't theirs to answer (the caller refuses it). */
export async function answerFinishHim(cid: string, encounter: Encounter, participantId: string, said: string): Promise<boolean> {
  const c = encounter.cinematic;
  if (!c || promptedId(c) !== participantId) return false;
  const from = encounter.findParticipant(participantId)!;
  c.history.push(`${from.name}: ${said}`);
  if (c.step >= c.order.length) {
    await narrate(cid, encounter, { kind: 'kill', from, said });
    finish(cid, encounter);
    return true;
  }
  c.step++;
  if (c.step < c.order.length) {
    const to = encounter.findParticipant(c.order[c.step]!)!;
    await narrate(cid, encounter, { kind: 'beat', from, said, to });
  } else if (encounter.allEnemiesOut()) {
    await narrate(cid, encounter, { kind: 'finale', from, said, to: encounter.findParticipant(c.lastHitterId)! });
  } else {
    await narrate(cid, encounter, { kind: 'close', from, said });
    finish(cid, encounter);
  }
  return true;
}

/** Unfreezes: the fight is won, or picks up exactly where it stood. */
function finish(cid: string, encounter: Encounter): void {
  const c = encounter.cinematic!;
  encounter.cinematic = undefined;
  toFight(encounter).emit('combat:cinematic', cinematicState(encounter));
  console.log(`[finishHim] ${c.bossName}'s finale is over`);
  if (encounter.allEnemiesOut()) { claimVictory(cid, encounter); return; }
  if (c.advancePending) { advanceTurn(cid, encounter); return; }
  const actor = encounter.currentActor;
  // resync with what movement is left, as a rejoin replay does — or the client would refill the actor's movement.
  if (actor) toFight(encounter).emit('combat:turn', { ...turnPayload(cid, actor), resync: true, ...(actor.movementRemainingFt !== undefined ? { movementRemainingFt: actor.movementRemainingFt } : {}) });
}

/** A boss weapon's magic bonus is its CR's call. ponytail: three CR bands, tune with real campaigns past CR 8. */
export function lootBonus(cr: number): number {
  return cr <= 8 ? 1 : cr <= 15 ? 2 : 3;
}
/** 2024 DMG price by rarity: uncommon, rare, very rare. */
const LOOT_PRICE = [0, 400, 4000, 40000];

/** The boss's weapon as an inventory item: its stats, the engine's +N, and its extras written into the description. */
export function lootWeapon(loot: BossLoot, cr: number, salt: string): Weapon {
  const bonus = lootBonus(cr);
  const extras = loot.extras.length ? ` ${loot.extras.join(' ')}` : '';
  return new Weapon({
    id: `${loot.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${salt.slice(-8)}`,
    name: loot.name,
    description: `+${bonus} ${loot.base.toLowerCase()}. ${loot.description}${extras}`,
    quantity: 1, cost: LOOT_PRICE[bonus] ?? 0, weight: 3,
    damage: loot.damage, damageType: loot.damageType, attackBonus: bonus, range: loot.range,
    ...(loot.properties.includes('ammunition') || loot.properties.includes('thrown') ? { extendedRange: loot.range * 4 } : {}),
    properties: loot.properties, isFinesse: loot.properties.includes('finesse'), twoHanded: loot.properties.includes('two-handed'),
  });
}

/** The fight is won: every fallen boss's weapon goes to whoever brought it down, with the line that finds it. */
export async function awardBossLoot(cid: string, encounter: Encounter): Promise<void> {
  const owed = encounter.bossLoot.splice(0);
  const pcs = encounter.players.filter(p => p.isPlayer).map(p => p.name);
  for (const { killerId, bossName, cr, loot } of owed) {
    const killer = encounter.findParticipant(killerId);
    if (!killer) continue;
    const weapon = lootWeapon(loot, cr, killerId);
    console.log(`[finishHim] ${killer.name} takes ${weapon.name} from ${bossName}`);
    await postChat(cid, { text: loot.found, senderName: 'Virtual DM', timestamp: Date.now() }, pcs);
    await applyEffects(cid, [{ type: 'inventory_add', player: killer.name, items: [weapon] }], pcs);
    await postChat(cid, { text: `${killer.name} takes ${weapon.name}, a +${weapon.attackBonus} ${loot.base.toLowerCase()}.`, senderName: 'System', timestamp: Date.now() }, pcs);
  }
}
