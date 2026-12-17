import type { BattlefieldAction, Spell, VfxShape } from 'shared';
import { closedDoorCells, footprint, hasLineOfSight, inArea, vfxElementOf } from 'shared';
import type { Creature } from '../domain/creature.ts';
import type { Participant } from '../domain/encounter.ts';
import type { TacticalContext } from './ai/types.ts';
import { dungeonOf, fightOf, getStateEngine, toFightOf } from '../state.ts';
import { getConfig, saveDungeon } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { LIGHTING } from '@/clearProse.ts';
import { logError } from '../logger.ts';
import { broadcastDungeon, resolveRoom, roomKey } from '../dungeon/index.ts';
import { TELL_RULE } from '@/dungeon/bossKit.ts';
import { postChat } from '../partyGroups.ts';
import { rollDice } from './dice.ts';
import { bestAreaPlacement } from './tactics/areaCast.ts';
import { posOf, sizeOf, tokenKey } from './ai/planEvaluator.ts';
import { delay } from './runtime/shared.ts';
import { dealDamage } from './ai/executor.ts';
import { clearHazardsOf } from './runtime/hazards.ts';
import { rollSavingThrow, emitCombatRoll, isMagicalEffect } from './runtime/rolls.ts';
import { applyCondition } from './runtime/statusEffects.ts';
import { walkParticipant } from './runtime/movement.ts';
import { restrictionsOf } from './conditions/restrictions.ts';
import { RoundExpiryHook } from './stateEngine/hooks/ExpiryHook.ts';
import { damageAfterSave } from '@/combat/runtime/evasion.ts';
import { RecurringDamageHook } from './stateEngine/hooks/RecurringDamageHook.ts';

/** How long the landing plays (its VFX) before the boss's turn goes on. */
const LANDING_PAUSE_MS = 1600;

/**
 * Battlefield actions — a boss's telegraphed set pieces. At the end of its turn, with nothing pending and its cooldown
 * run down, it readies the next one: it may first move into position without provoking Opportunity Attacks, the area
 * is fixed to the cells that catch the most of the party, they're painted on the map, and the DM reads the telegraph.
 * At the start of its next turn it lands on whoever is still standing there — then the cooldown starts, and every action
 * is used once before any repeats. Stopping it: the boss can't act when it would land (Stunned, Incapacitated...), the
 * part holding it breaks, or an improvised attack meant to interrupt it lands (cancelBattlefieldAction).
 */

/** What the readied area's cells are tagged with on the map, so they go with the boss, the action or the fight. */
export const BATTLEFIELD_CELLS = 'Battlefield action';
const WARNING_COLOR = '#c62828';
/** How far a point-centred (sphere) action can be put down. */
const SPHERE_RANGE_FT = 90;

export interface BattlefieldState {
  pending?: { name: string; cells: { gx: number; gy: number }[]; aim: Aim; telling?: string };
  cooldown: number;
  /** Used since the cycle last restarted — every action goes once before any repeats. */
  cycled: Set<string>;
  /** How many times each action has been told this fight — which of its tellings comes next. */
  told?: Map<string, number>;
  /** Its tellings and setback lines re-dressed for this fight's room, once (dressForRoom). */
  dressed?: Promise<void>;
}

/**
 * Turns to wait after it lands: harder-hitting and harder-to-escape actions wait longer (0 = readied again at the end of
 * the very turn it lands). ponytail: a flat formula off average damage, area size and whether a save halves it — tune
 * the divisors once real fights show how often bosses fire.
 */
export function battlefieldCooldown(a: BattlefieldAction): number {
  const avg = averageDice(a.damage);
  return Math.max(0, Math.min(10, Math.floor(avg / 7) + Math.floor(a.sizeFt / 30) + (a.halfOnSave ? 0 : 1) - 1));
}

function averageDice(formula: string): number {
  return [...formula.replace(/\s/g, '').matchAll(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/g)].reduce((sum, m) => {
    if (m[3]) return sum + (m[1] === '-' ? -1 : 1) * Number(m[2] || 1) * (Number(m[3]) + 1) / 2;
    return sum + (m[4] === '-' ? -1 : 1) * Number(m[5]);
  }, 0);
}

/** The action as the area-placement search sees a spell: cones, lines and emanations from the boss, spheres anywhere near. */
function asAreaSpell(a: BattlefieldAction): Spell {
  const fromSelf = a.shape !== 'sphere';
  return { name: a.name, range: fromSelf ? 'Self' : `${SPHERE_RANGE_FT} feet`, combat: { area: { shape: a.shape, size: a.sizeFt, origin: fromSelf ? 'self' : 'point' } } } as unknown as Spell;
}

/** Hostiles caught count for it, its own side against. */
const worth = (actor: Participant) => (p: Participant) => p.id === actor.id ? 0 : p.teamId === actor.teamId ? -1 : 1;

/** Where the area was put down — what its landing visual is drawn from. */
interface Aim { originGx: number; originGy: number; aimGx: number; aimGy: number }

/** The fixed cells the action covers from where the boss stands now, aimed to catch the most of the other side. */
export function aimCells(cid: string, actor: Participant, a: BattlefieldAction, ctx: TacticalContext): { cells: { gx: number; gy: number }[]; aim: Aim } | undefined {
  const spell = asAreaSpell(a);
  const placed = bestAreaPlacement(spell, ctx, worth(actor));
  const dungeon = dungeonOf(cid, actor.id);
  if (!placed || !dungeon) return undefined;
  const area = spell.combat!.area!;
  const isSelf = area.origin === 'self';
  const ox = Math.floor(placed.originGx), oy = Math.floor(placed.originGy);
  const doors = closedDoorCells(dungeon, { forMovement: false });
  const reach = Math.ceil(a.sizeFt / 5) + 1;
  const cells: { gx: number; gy: number }[] = [];
  for (let gy = oy - reach; gy <= oy + reach; gy++) for (let gx = ox - reach; gx <= ox + reach; gx++) {
    if (dungeon.cells[gy]?.[gx] !== 1) continue;
    if (!inArea(area, placed.originGx, placed.originGy, placed.aimGx, placed.aimGy, gx + 0.5, gy + 0.5, isSelf)) continue;
    if (hasLineOfSight(dungeon.cells, ox, oy, gx, gy, doors)) cells.push({ gx, gy });
  }
  return cells.length ? { cells, aim: { originGx: placed.originGx, originGy: placed.originGy, aimGx: placed.aimGx, aimGy: placed.aimGy } } : undefined;
}

const VFX_SHAPE: Record<BattlefieldAction['shape'], VfxShape> = { cone: 'cone', line: 'line', sphere: 'explosion', emanation: 'explosion' };

/** The landing, drawn with the spell visuals (Cinematic VFX): its shape, in its damage type's element — force for blades and claws. */
function emitLanding(cid: string, actor: Participant, a: BattlefieldAction, aim: Aim, caught: Participant[]): void {
  toFightOf(cid, actor.id).emit('combat:spell:vfx', {
    casterId: actor.id, casterName: actor.name, shape: VFX_SHAPE[a.shape], element: vfxElementOf(a.damageType) ?? 'force',
    targetIds: caught.map(p => p.id), fromSelf: a.shape !== 'sphere', areaFt: a.sizeFt, ...aim,
  });
}

/** Hostiles the action would catch with the boss standing at `at` — what a repositioning move is chosen by. */
function caughtFrom(cid: string, actor: Participant, a: BattlefieldAction, ctx: TacticalContext, at: { gx: number; gy: number }): number {
  const key = tokenKey(actor);
  const was = ctx.positions[key];
  ctx.positions[key] = at;
  const placed = bestAreaPlacement(asAreaSpell(a), ctx, worth(actor));
  if (was) ctx.positions[key] = was; else delete ctx.positions[key];
  return placed ? placed.hostiles - placed.friends : 0;
}

/** Moves the boss (no Opportunity Attacks) to the spot within `moveFt` its action catches the most from. */
async function moveIntoPosition(cid: string, actor: Participant, creature: Creature, a: BattlefieldAction, ctx: TacticalContext): Promise<void> {
  const from = posOf(ctx, actor);
  const dungeon = dungeonOf(cid, actor.id);
  if (!a.moveFt || !from || !dungeon) return;
  const occupied = new Set(Object.values(ctx.positions).map(p => `${p.gx},${p.gy}`));
  const steps = Math.floor(a.moveFt / 5);
  let best = { at: from, caught: caughtFrom(cid, actor, a, ctx, from) };
  for (let dy = -steps; dy <= steps; dy++) for (let dx = -steps; dx <= steps; dx++) {
    const at = { gx: from.gx + dx, gy: from.gy + dy };
    if ((dx || dy) && dungeon.cells[at.gy]?.[at.gx] === 1 && !occupied.has(`${at.gx},${at.gy}`)) {
      const caught = caughtFrom(cid, actor, a, ctx, at);
      if (caught > best.caught) best = { at, caught };
    }
  }
  if (best.at === from) return;
  const disengaging = actor.disengaging;
  actor.disengaging = true;
  const to = await walkParticipant(cid, actor, from, 'approach', best.at, a.moveFt, 0, creature.conditions);
  actor.disengaging = disengaging;
  ctx.positions[tokenKey(actor)] = to;
}

function paint(cid: string, creature: Creature, cells: { gx: number; gy: number }[]): void {
  const dungeon = dungeonOf(cid, creature.id);
  if (!dungeon) return;
  dungeon.hazardCells = [...dungeon.hazardCells ?? [], ...cells.map(c => ({ ...c, style: 'smudge' as const, color: WARNING_COLOR, spell: { casterId: creature.id, name: BATTLEFIELD_CELLS } }))];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** The next action in the cycle it still can use (a broken part may hold one). */
function nextAction(creature: Creature): BattlefieldAction | undefined {
  const usable = creature.battlefieldActions.filter(a => !creature.hasLost(a.name));
  let fresh = usable.filter(a => !creature.battlefield.cycled.has(a.name));
  if (!fresh.length) { creature.battlefield.cycled.clear(); fresh = usable; }
  return fresh[Math.floor(Math.random() * fresh.length)];
}

/**
 * What the party is told as it's readied: its next prewritten telling, in turn — the same tell, never the same words
 * twice running, and no model call mid-fight. A boss written before it had tellings gets the stored one reworded.
 */
async function tellingOf(cid: string, creature: Creature, a: BattlefieldAction): Promise<string> {
  await dressForRoom(cid, creature);
  a = creature.battlefieldActions.find(b => b.name === a.name) ?? a;
  const tellings = [a.telegraph, ...(a.telegraphs ?? [])].filter((t, i, all) => all.indexOf(t) === i);
  if (tellings.length < 2) return reword(creature.name, a);
  const told = creature.battlefield.told ??= new Map();
  const n = told.get(a.name) ?? 0;
  told.set(a.name, n + 1);
  return tellings[n % tellings.length]!;
}

/** The weapon damage types as words a telling can use — "a line of bludgeoning" read as rules. */
const PLAIN_DAMAGE: Record<string, string> = { bludgeoning: 'crushing force', piercing: 'stabbing points', slashing: 'cutting edges' };

const isText = (v: unknown): v is string => typeof v === 'string' && !!v.trim();

/**
 * Once a fight: the boss's tellings and setback lines re-dressed for the room it's fought in. Written at generation they
 * know only its body — one place's swamp read as invented on another's stone floor — so this one call hands the model the
 * room exactly (roomKey) and lets it use that and nothing else. New objects, never edits: the saved boss and the
 * dungeon's own stat block keep what was generated, and a failed call keeps it for this fight too.
 */
export function dressForRoom(cid: string, creature: Creature): Promise<void> {
  return creature.battlefield.dressed ??= dress(cid, creature);
}

async function dress(cid: string, creature: Creature): Promise<void> {
  const dungeon = dungeonOf(cid, creature.id);
  const at = dungeon?.positions?.[creature.id];
  const room = dungeon && at ? resolveRoom(dungeon, at.gx, at.gy).room : undefined;
  if (!dungeon || !room || (!creature.battlefieldActions.length && !creature.setbacks.length)) return;
  try {
    const config = await getConfig();
    if (!hasFeatureProvider(config, 'combatNarration', 'bossMoments')) return;
    const provider = getFeatureProvider(config, 'combatNarration', 'bossMoments');
    const prompt = dressPrompt(creature, roomKey(dungeon, room));
    // A small model sometimes answers for only some of them: asked once more, so none keeps a place this room hasn't got.
    for (let tries = 0; tries < 2; tries++) {
      if (applyDress(creature, await provider.complete(prompt).catch(() => ''))) break;
    }
    console.log(`[battlefield] ${creature.name}'s set pieces and setbacks dressed for ${room.name}`);
  } catch (err) {
    logError('combat/battlefield:dressForRoom', err);
  }
}

/** The re-dress call: the boss, the room exactly (roomKey), its set pieces' tellings and its setback lines as written. */
export function dressPrompt(creature: Creature, room: string): string {
  // What each move is, never its first tellings: shown them, a small model reworded them, swamp and all.
  const pieces = creature.battlefieldActions.map(a => `- "${a.name}" — a ${a.shape === 'emanation' ? 'burst all around it' : a.shape} of ${PLAIN_DAMAGE[a.damageType.toLowerCase()] ?? a.damageType.toLowerCase()}${a.condition ? `, leaving them ${a.condition.toLowerCase()}` : ''}${a.moveFt ? ', moving into place first' : ''}`).join('\n');
  const turns = creature.setbacks.map((s, i) => `${i + 1}. ${s.idea}`).join('\n');
  return `You are the DM of a D&D boss fight, setting the boss's big moments in the room it is fought in.
The boss: ${creature.name}${creature.appearance ? ` — ${creature.appearance}` : ''}
The room, exactly: ${room}. It is this one room: use only what is listed there, its floor and walls, and the boss's own body — invent nothing else: no water, plants, furniture, corridors or places beyond it that are not listed.
${pieces ? `Its set pieces — give each 4 tellings of the same tell (the same move coming, aimed the same way), each in its own words, one or two vivid present-tense sentences, never mechanics or sizes in feet. ${TELL_RULE} Aim each at the heroes, as it would really be aimed — they are "you" or "the party", never named and never given a class or gear; bring in a listed thing only when the move truly uses it — most tellings need none. Make it its own, out of its body above.\n${pieces}\n` : ''}${turns ? `Its turns as the fight goes against it, in order — for each, one line of what it says or does as the fight turns, cinematic and in character, never mechanics:\n${turns}\n` : ''}
Return ONLY plain lines, one telling or line each, starting with its label and a colon — no JSON, no numbering, nothing else:
${[...creature.battlefieldActions.flatMap(a => Array.from({ length: 4 }, () => `${a.name}: ...`)), ...creature.setbacks.map((_, i) => `Setback ${i + 1}: ...`)].join('\n')}`;
}

/** Its answer — "Name: telling" lines (a small model's JSON broke on a curly quote) — onto this fight's creature, as new
 * objects; anything missing or short keeps what was generated. True when every set piece and setback got new words. */
export function applyDress(creature: Creature, text: string): boolean {
  const lines = text.split('\n').map(l => l.trim().replace(/^[-*•\d.)\s]+/, '').replace(/^\*\*([^*]+)\*\*/, '$1'));
  // The label need only start with its name — a small model adds to it ("Obsidian Wall (line):").
  const said = (label: string) => lines.flatMap(l => {
    const at = l.indexOf(':');
    return at > 0 && l.slice(0, at).trim().toLowerCase().replace(/^["“]/, '').startsWith(label.toLowerCase()) && isText(l.slice(at + 1)) ? [l.slice(at + 1).trim().replace(/^["“]|["”]$/g, '')] : [];
  });
  let whole = true;
  creature.battlefieldActions = creature.battlefieldActions.map(a => {
    const kept = said(a.name);
    if (kept.length < 2) { whole = false; return a; }
    return { ...a, telegraph: kept[0]!, telegraphs: kept };
  });
  const turns = creature.setbacks.map((_, i) => said(`setback ${i + 1}`)[0]);
  if (turns.every(isText)) creature.setbacks = creature.setbacks.map((s, i) => ({ ...s, line: turns[i]! }));
  else whole = false;
  return whole;
}

/** The telegraph in fresh words each time it's readied — the same tell, never the same sentence twice. Falls back to the stored one. */
async function reword(boss: string, a: BattlefieldAction): Promise<string> {
  try {
    const config = await getConfig();
    if (!hasFeatureProvider(config, 'combatNarration', 'bossMoments')) return a.telegraph;
    const text = (await getFeatureProvider(config, 'combatNarration', 'bossMoments').complete(`${LIGHTING}\n\nRewrite this moment from a D&D boss fight in fresh words: ${boss} is readying ${a.name}, and the party sees it coming. Keep exactly what they can see and where it's aimed, so they know what is about to happen — but never reuse its sentences. Present tense, one or two sentences, no game mechanics. Return only the new text.\n\n${a.telegraph}`)).trim();
    return text || a.telegraph;
  } catch (err) {
    logError('combat/battlefield:reword', err);
    return a.telegraph;
  }
}

/** End of the boss's turn: count the cooldown down, or ready the next action. */
export async function endBossTurn(cid: string, actor: Participant, creature: Creature, ctx: TacticalContext): Promise<void> {
  const state = creature.battlefield;
  if (!creature.battlefieldActions.length || state.pending) return;
  if (state.cooldown > 0) { state.cooldown--; return; }
  const action = nextAction(creature);
  if (!action) return;
  await moveIntoPosition(cid, actor, creature, action, ctx);
  await readyBattlefieldAction(cid, actor, creature, action, ctx); // nobody to catch from here: it tries again next turn
}

/** Readies `action` from where it stands, aimed at whoever it catches most: its cells painted, its telling said. It
 * lands at the start of its next turn (startBossTurn). False when nobody is in reach of it from here. */
export async function readyBattlefieldAction(cid: string, actor: Participant, creature: Creature, action: BattlefieldAction, ctx: TacticalContext): Promise<boolean> {
  const state = creature.battlefield;
  const aimed = aimCells(cid, actor, action, ctx);
  if (!aimed) return false;
  state.pending = { name: action.name, cells: aimed.cells, aim: aimed.aim };
  paint(cid, creature, aimed.cells);
  console.log(`[battlefield] ${creature.name} readies ${action.name} over ${aimed.cells.length} cells`);
  const telling = await tellingOf(cid, creature, action);
  state.pending.telling = telling; // what the landing carries on from
  await postChat(cid, { text: telling, senderName: 'Virtual DM', timestamp: Date.now() }, [actor.id]);
  return true;
}

/** A boss turn that readied nothing counts toward its set pieces' rest — what endBossTurn does when it can't ready one
 * yet; a co-GM game's GM-run turn ends through here. */
export function restBattlefield(creature: Creature): void {
  const state = creature.battlefield;
  if (creature.battlefieldActions.length && !state.pending && state.cooldown > 0) state.cooldown--;
}

function settle(cid: string, creature: Creature, action: BattlefieldAction | undefined): void {
  const state = creature.battlefield;
  delete state.pending;
  clearHazardsOf(cid, creature.id, BATTLEFIELD_CELLS);
  if (!action) return;
  state.cycled.add(action.name);
  state.cooldown = battlefieldCooldown(action);
}

/** Stops the readied action before it lands; its cooldown starts as if it had. False when nothing was pending. */
export async function cancelBattlefieldAction(cid: string, creature: Creature, why: string): Promise<boolean> {
  const pending = creature.battlefield.pending;
  if (!pending) return false;
  settle(cid, creature, creature.battlefieldActions.find(a => a.name === pending.name));
  console.log(`[battlefield] ${creature.name}'s ${pending.name} is stopped: ${why}`);
  await postChat(cid, { text: `${creature.name}'s ${pending.name} is stopped — ${why}.`, senderName: 'Combat', timestamp: Date.now(), rulesNote: true }, [creature.id]);
  return true;
}

/** Boss gone (dead, fled, the fight over): whatever it had readied goes with it. */
export function clearBattlefield(cid: string, creatureId: string): void {
  clearHazardsOf(cid, creatureId, BATTLEFIELD_CELLS);
}

/** Start of the boss's turn: the readied action lands — or fizzles, if the boss can't act. */
export async function startBossTurn(cid: string, actor: Participant, creature: Creature): Promise<void> {
  void dressForRoom(cid, creature); // started now, ready by the time its first set piece is told
  const pending = creature.battlefield.pending;
  if (!pending) return;
  if (restrictionsOf(creature.conditions).noActions) { await cancelBattlefieldAction(cid, creature, `${creature.name} can't act`); return; }
  const action = creature.battlefieldActions.find(a => a.name === pending.name);
  settle(cid, creature, action);
  const encounter = fightOf(cid, actor.id);
  if (!action || !encounter) return;
  await landArea(cid, actor, creature, action, pending.cells, pending.aim, pending.telling);
  // Let it land before the turn goes on: its attacks straight after read as the set piece hitting someone who got out.
  await delay(LANDING_PAUSE_MS);
}

/**
 * An area the boss puts down landing now, on whoever stands in `cells`: each saves, takes its damage (half on a save if
 * it says so) and, failing, its condition — then the table is told who was caught and how they fared. A readied set
 * piece lands through this at the start of its turn; its room's lair action (combat/legendary.ts) at the top of a round.
 */
export async function landArea(cid: string, actor: Participant, creature: Creature, action: BattlefieldAction, cells: { gx: number; gy: number }[], aim: Aim, telling: string | undefined): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;
  const positions = dungeonOf(cid, actor.id)?.positions ?? {};
  const covered = new Set(cells.map(c => `${c.gx},${c.gy}`));
  const caught = encounter.turnOrder.filter(p => {
    const at = positions[tokenKey(p)];
    return p.id !== actor.id && !p.isDown() && !!at && footprint(at, sizeOf(p)).some(c => covered.has(`${c.gx},${c.gy}`));
  });
  console.log(`[battlefield] ${creature.name}'s ${action.name} lands on ${caught.map(p => p.name).join(', ') || 'nobody'}`);
  emitLanding(cid, actor, action, aim, caught);
  const round = encounter.currentRound?.number ?? 1;
  const fared: Fared[] = [];
  for (const p of caught) {
    const { saved, breakdown } = await rollSavingThrow(cid, p.id, action.save, action.dc, [], [], isMagicalEffect(action.name, action.damageType));
    emitCombatRoll(cid, p.id, { actorName: p.name, label: `${action.save.toUpperCase()} save vs ${action.name}`, dc: action.dc, success: saved, breakdown });
    const rolled = rollDice(action.damage);
    const damage = await damageAfterSave(cid, p.id, action.save, rolled, saved, !!action.halfOnSave);
    if (damage > 0) await dealDamage(cid, actor.id, action.name, p, damage, action.damageType);
    fared.push({ name: p.name, how: saved ? (damage > 0 ? 'clipped' : 'clear') : 'full', down: p.isDown(), ...(!saved && action.condition ? { condition: action.condition } : {}) });
    if (!saved && action.condition && !p.isDown()) {
      await applyCondition(cid, p.id, action.condition, actor.id);
      // Prone lasts until they stand; anything else wears off at the next round. The boss is its source, as a spell's
      // caster is — what Frightened's Disadvantage and "can't move closer" are measured from (runtime/fear.ts).
      if (action.condition !== 'Prone') {
        const engine = getStateEngine(cid);
        const source = new RecurringDamageHook({ ownerId: p.id, source: action.name, kind: 'recurringDamage', casterId: actor.id, casterLevel: 1, slotLevel: 1, conditionName: action.condition });
        engine.register(source);
        engine.register(new RoundExpiryHook({ ownerId: p.id, source: action.name, targetHookIds: [source.id], expiresOnRound: round + 1, clearCondition: { ownerId: p.id, name: action.condition } }));
      }
    }
  }
  await postChat(cid, { text: await landingOf(cid, creature, action, telling, fared), senderName: 'Virtual DM', timestamp: Date.now() }, [actor.id]);
}

/** One hero the set piece caught, and how they fared — the engine's own outcome. */
export interface Fared { name: string; how: 'full' | 'clipped' | 'clear'; down: boolean; condition?: string }

const CONDITION_WORD: Record<string, string> = { Prone: 'knocked prone', Restrained: 'held fast', Blinded: 'blinded', Frightened: 'shaken with fear', Poisoned: 'poisoned' };

/** Who it caught and how each fared, in the engine's words — the one part of a landing that must be exactly right. */
export function faredLine(fared: Fared[]): string {
  if (!fared.length) return 'It catches no one.';
  return fared.map(f => f.how === 'clear' ? `${f.name} gets clear.`
    : f.how === 'clipped' ? `${f.name} twists half clear, only clipped${f.down ? ' — and goes down' : ''}.`
    : `${f.name} is caught full on${f.down ? ' and goes down' : f.condition ? ` and ${CONDITION_WORD[f.condition] ?? f.condition.toLowerCase()}` : ''}.`).join(' ');
}

/** The landing's call: one sentence of the move striking where it was aimed, carrying on from its warning — no people. */
export function landingPrompt(creature: Creature, a: BattlefieldAction, telling: string | undefined, room?: string): string {
  return `${LIGHTING}\n\nYou are the DM of a D&D boss fight. ${creature.name}${creature.appearance ? ` (${creature.appearance})` : ''} readied ${a.name}${telling ? `, and the party saw it coming: "${telling}"` : ''}. Now that move strikes the place it was aimed — the move itself; ${creature.name} stays where it is.
${room ? `The room, exactly: ${room}. Its floor and everything around are only what is listed — no water, mud or anything else.\n` : ''}Write ONE vivid present-tense sentence of it striking, carrying on from the warning — never repeating its words. No people in it: name no one and say nothing of who it hits or misses — that is told after. No numbers, dice or rules. Return only the sentence.`;
}

/**
 * The set piece landing, told (Max, 2026-10-22: "It catches no one." was all a landing got): the model's sentence of it
 * striking, then who it caught and how — the engine's words, since on 20b the model's own named the wrong heroes, made
 * a graze a collapse, and invented a party when it caught nobody. A failed call says it plain.
 */
async function landingOf(cid: string, creature: Creature, a: BattlefieldAction, telling: string | undefined, fared: Fared[]): Promise<string> {
  const outcome = faredLine(fared);
  try {
    const config = await getConfig();
    if (!hasFeatureProvider(config, 'combatNarration', 'bossMoments')) return `${creature.name} unleashes ${a.name}! ${outcome}`;
    const dungeon = dungeonOf(cid, creature.id);
    const at = dungeon?.positions?.[creature.id];
    const room = dungeon && at ? resolveRoom(dungeon, at.gx, at.gy).room : undefined;
    const strike = (await getFeatureProvider(config, 'combatNarration', 'bossMoments').complete(landingPrompt(creature, a, telling, room && dungeon ? roomKey(dungeon, room) : undefined))).trim();
    return `${strike || `${creature.name} unleashes ${a.name}!`} ${outcome}`;
  } catch (err) {
    logError('combat/battlefield:landingOf', err);
    return `${creature.name} unleashes ${a.name}! ${outcome}`;
  }
}
