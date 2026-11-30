// Forcing an obstacle — a locked door, or a sprung seal trap that blocks the way with no door of its own. The game
// sums the DC at the moment of the roll (Max, 2026-10-18): the obstacle's own DC, what the party has done to it
// that lasts (its obstacleEffects, capped together so it never becomes trivial), the light the roller works in, and
// the tool this attempt uses. The model only names the tool and the lasting changes — like hostility's
// labels, it never sets a number. A natural 20 always gets through: no obstacle is truly impossible. The game
// settles the roll and changes the map itself, and the narrator tells what it posted — Castle Black test 3's
// narrator opened the chapel doors on a failed roll while the map kept them locked.
import type { ChatPayload, Character, Dungeon, DungeonEntity, ObstacleEffect } from 'shared';
import { characterSenses, illuminationAt, stripDmTags } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { listCharacters, saveDungeon } from '../storage.ts';
import { broadcastDungeon } from './index.ts';
import { feetToEntity } from './runtime.ts';
import { recordFact } from './facts.ts';
import { litAt, DARKVISION_THRESHOLD, getWorldTimeSecs } from '../combat/runtime/environment.ts';
import type { DcTerm } from '../combat/parley.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logDebug, logError } from '../logger.ts';

export type Light = 'bright' | 'dim' | 'dark';
export type Tool = 'none' | 'improvised' | 'proper';

/** What each label is worth — the game's numbers, never the model's. */
export const OBSTACLE_VALUES = { dark: 5, dim: 2, improvised: -2, proper: -5, weakened: -2, badlyWeakened: -5 } as const;
/** Everything done to an obstacle together lowers it by at most this much. */
export const WEAKENED_CAP = -5;

/** A door sealed with no key (the Director locking a keyless door, toolkit.ts) — barred from the other side. Hard,
 * never impossible: Castle Black test 4's Solar, its only way in, took Athletics 19 and 18 and nothing could open it. */
export const SEALED_DC = 20;

/** The DC this obstacle starts from, if it's one: a locked door's lock, a sealed door's bar, a doorless seal trap's escape. */
export function obstacleBase(e: DungeonEntity): number | undefined {
  if (e.puzzleLock || e.arcaneLock) return undefined; // an Arcane Lock can't be forced (no nonmagical means)
  if (e.type === 'door' && e.doorState === 'locked') return e.lockpickDC ?? 15;
  if (e.type === 'door' && e.doorState === 'sealed') return SEALED_DC;
  if (e.type === 'loot' && e.locked) return e.lockpickDC ?? 15;
  if (e.type === 'trap' && e.trap?.kind === 'seal' && e.trap.sprung && !e.trap.locksDoorId) return e.trap.escapeDC ?? 15;
  return undefined;
}

/** The obstacle's DC right now, term by term. */
export function obstacleDc(e: DungeonEntity, light: Light, tool: Tool): { dc: number; terms: DcTerm[] } {
  const base = obstacleBase(e) ?? 15;
  const done = (e.obstacleEffects ?? []).reduce((n, x) => n + OBSTACLE_VALUES[x.factor], 0);
  const terms: DcTerm[] = [
    { label: 'base', value: base },
    ...(done ? [{ label: `weakened (${(e.obstacleEffects ?? []).map(x => x.label).join('; ')})`, value: Math.max(WEAKENED_CAP, done) }] : []),
    ...(light !== 'bright' ? [{ label: light, value: OBSTACLE_VALUES[light] }] : []),
    ...(tool !== 'none' ? [{ label: `${tool} tool`, value: OBSTACLE_VALUES[tool] }] : []),
  ];
  return { dc: terms.reduce((n, t) => n + t.value, 0), terms };
}

/** How well the roller sees a spot (an obstacle, or where they stand): lit by a light that reaches it, or by the place's
 * own light; in darkness, darkvision that reaches it sees it as dim (2024 PHB). Same thresholds as the canvas and darkness in combat. */
export function lightFor(dungeon: Dungeon, e: { x: number; y: number; width?: number; height?: number }, roller: Pick<Character, 'name' | 'species' | 'inventory' | 'equipment' | 'attuned' | 'activePotions'>): Light {
  if (litAt(dungeon, dungeon.positions ?? {}, e.x, e.y)) return 'bright';
  const illumination = illuminationAt(dungeon, e.x, e.y);
  if (illumination > DARKVISION_THRESHOLD) return illumination >= 0.7 ? 'bright' : 'dim';
  const at = dungeon.positions?.[roller.name];
  const dist = at ? feetToEntity(at, e) : Infinity;
  return characterSenses(roller).some(s => s.rangeFt >= dist) ? 'dim' : 'dark';
}

/** The obstacles within 5ft of a character. */
export function obstaclesNear(dungeon: Dungeon, name: string): DungeonEntity[] {
  const at = dungeon.positions?.[name];
  return at ? dungeon.entities.filter(e => e.discovered && obstacleBase(e) !== undefined && feetToEntity(at, e) <= 5) : [];
}

export const obstacleName = (e: DungeonEntity) => e.type === 'door' ? (e.name === 'Door' ? 'the door' : `the ${e.name.toLowerCase()}`) : `the ${e.name}`;

/** A skill that could force it: brute force or deft hands, or the escape a seal trap names (Arcana for a ward). */
export function forcesWith(e: DungeonEntity, skill: string): boolean {
  // A bar on the far side has no lock to work: only brute force.
  if (e.type === 'door' && e.doorState === 'sealed') return /^athletics$/i.test(skill);
  return /^(athletics|sleight of hand)$/i.test(skill) || (!!e.trap?.escapeSkill && e.trap.escapeSkill.toLowerCase() === skill.toLowerCase());
}

/** The model's read of one attempt — never the DC. */
export interface ObstacleRead { tool: Tool; lasting: { label: string; factor: ObstacleEffect['factor'] }[] }

// ponytail: word overlap, not meaning — two shared words ("beam", "charred") is the same change. Telling the model
// harder traded it against missing new ones (READ=already vs READ=fire); a real duplicate slipping through costs at
// most -2 under the cap.
const words = (label: string) => new Set(label.toLowerCase().match(/[a-z]{3,}/g)?.filter(w => !['the', 'and', 'from', 'with', 'above', 'below', 'over', 'into', 'by'].includes(w)) ?? []);
/** Is this change one already on record, in other words? */
export function alreadyNoted(label: string, noted: readonly string[]): boolean {
  const mine = words(label);
  return noted.some(n => [...words(n)].filter(w => mine.has(w)).length >= 2);
}

const READ_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['tool', 'lasting'],
  properties: {
    tool: { enum: ['none', 'improvised', 'proper'] },
    lasting: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'factor'], properties: { label: { type: 'string' }, factor: { enum: ['weakened', 'badlyWeakened'] } } } },
  },
};

/** `lines` are the chat since the last attempt, "Name: text". The roller's last line is the attempt; what's before it
 * is where lasting damage comes from. Told apart for the model: given one block, 20b took Cress's fire bolt for part
 * of Shifter's kick and left the charring out half the time (experiments/obstacle/bench.ts READ=fire). */
export async function readObstacleAttempt(provider: StoryProviderAdapter, roller: string, e: DungeonEntity, lines: string[]): Promise<ObstacleRead> {
  const at = lines.findLastIndex(l => l.startsWith(`${roller}:`));
  const before = at < 0 ? lines : lines.slice(0, at);
  const attempt = at < 0 ? '' : lines.slice(at).join('\n');
  try {
    const raw = parseLlmJson<{ tool?: unknown; lasting?: unknown }>(await provider.chat(`In a tabletop RPG, ${roller} is about to roll to force their way past ${obstacleName(e)}. You read the chat; you never decide whether it works.
Answer with one JSON object: {"tool": "none|improvised|proper", "lasting": [{"label": "...", "factor": "weakened|badlyWeakened"}]}
THIS ATTEMPT hasn't happened yet: it is what ${roller} is about to roll for, so it has changed nothing.
- tool: what ${roller} uses in THIS ATTEMPT — "improvised" (a pew as a lever, a chair leg), "proper" (a crowbar, a ram, the right tool), "none" (bare hands, a boot).
- lasting: each physical change done to ${obstacleName(e)} or what holds it BEFORE THIS ATTEMPT that is still there — burned or charred, cracked, bent, a hinge or bolt pulled, a support kicked loose, a chain cut — by anyone, by any means (a spell, a blow, a tool). One entry per change; the label says what changed in a few words ("beam charred by fire"). "badlyWeakened" only when what holds it is broken or nearly so. Leave out anything that left it as it was (a kick that glanced off) and anything in THIS ATTEMPT. A change under ALREADY NOTED is never listed again, even when the chat mentions it again.`, [{ role: 'user', content: `ALREADY NOTED: ${e.obstacleEffects?.map(x => x.label).join('; ') || '(nothing)'}\n\nBEFORE THIS ATTEMPT:\n${before.join('\n') || '(nothing)'}\n\nTHIS ATTEMPT:\n${attempt || '(not in the chat)'}` }], { name: 'obstacle_read', schema: READ_SCHEMA }));
    const tool = (['none', 'improvised', 'proper'] as const).find(t => t === raw.tool) ?? 'none';
    const lasting: ObstacleRead['lasting'] = [];
    for (const x of Array.isArray(raw.lasting) ? raw.lasting as { label?: unknown; factor?: unknown }[] : []) {
      const factor = (['weakened', 'badlyWeakened'] as const).find(f => f === x.factor);
      const label = typeof x.label === 'string' ? x.label.trim() : '';
      if (label && factor && !alreadyNoted(label, [...(e.obstacleEffects ?? []).map(n => n.label), ...lasting.map(n => n.label)])) lasting.push({ label, factor });
    }
    return { tool, lasting };
  } catch (err) {
    logError('obstacle:readObstacleAttempt', err);
    return { tool: 'none', lasting: [] };
  }
}

/** An obstacle roll waiting on its button, by `${cid}:${roller}`: the read starts as soon as the roll is asked for,
 * over the chat as it stood then. Help is help.ts's — the helper's own line, proficiency checked. */
interface PendingObstacle { entityId: string; dungeonId: string; skill: string; read: Promise<ObstacleRead> }
const pending = new Map<string, PendingObstacle>();
/** When each obstacle was last attempted, by `${cid}:${entityId}` — the read looks only at the chat since. */
const lastAttempt = new Map<string, number>();

/** A check was asked of `roller` against `e` (the classifier's target, or the narrator's check beside it): hold it for
 * the roll and start reading the attempt. */
export function holdObstacleCheck(cid: string, dungeon: Dungeon, e: DungeonEntity, roller: string, skill: string, log: ChatPayload[], provider: StoryProviderAdapter): void {
  const since = lastAttempt.get(`${cid}:${e.id}`) ?? 0;
  const chat = log.filter(m => m.timestamp > since).slice(-15).map(m => `${m.senderName}: ${stripDmTags(m.text)}`);
  pending.set(`${cid}:${roller}`, { entityId: e.id, dungeonId: dungeon.id, skill: skill.toLowerCase(), read: readObstacleAttempt(provider, roller, e, chat) });
}

/** A new check for `roller` that isn't at an obstacle: an old one they never rolled isn't what this roll settles. */
export const dropObstacleCheck = (cid: string, roller: string) => { pending.delete(`${cid}:${roller}`); };

/** A check roll came in (socketHandlers/rolls.ts): if it was against an obstacle, settle it on the map and return the
 * line to post; else null. The DC is never shown. */
/** The DC a pending attempt on a barred way will be settled against — read before the roll (rollDcs.ts). */
export async function pendingObstacleDc(cid: string, roller: string, skill: string | undefined, dungeon: Dungeon | undefined, char: Character): Promise<number | undefined> {
  const p = pending.get(`${cid}:${roller}`);
  if (!p || p.skill !== skill?.toLowerCase() || dungeon?.id !== p.dungeonId) return undefined;
  const e = dungeon.entities.find(x => x.id === p.entityId);
  if (!e || obstacleBase(e) === undefined) return undefined;
  return obstacleDc(e, lightFor(dungeon, e, char), (await p.read).tool).dc;
}

export async function resolveObstacleRoll(cid: string, roller: string, skill: string | undefined, total: number, d20: number, dungeon?: Dungeon): Promise<string | null> {
  const key = `${cid}:${roller}`;
  const p = pending.get(key);
  if (!p || p.skill !== skill?.toLowerCase()) return null;
  pending.delete(key);
  const e = dungeon?.id === p.dungeonId ? dungeon.entities.find(x => x.id === p.entityId) : undefined;
  const char = (await listCharacters(cid)).find(c => c.name === roller);
  if (!dungeon || !e || !char || obstacleBase(e) === undefined) return null;
  const read = await p.read;
  const now = await getWorldTimeSecs(cid);
  if (read.lasting.length) e.obstacleEffects = [...e.obstacleEffects ?? [], ...read.lasting.map(x => ({ ...x, at: now }))];
  lastAttempt.set(`${cid}:${e.id}`, Date.now());
  const { dc, terms } = obstacleDc(e, lightFor(dungeon, e, char), read.tool);
  const through = d20 === 20 || total >= dc;
  logDebug(`[obstacle] ${roller} vs ${e.name}: ${total}${d20 === 20 ? ' (nat 20)' : ''} vs DC ${dc} = ${terms.map(t => `${t.label} ${t.value >= 0 ? '+' : ''}${t.value}`).join(', ')} → ${through ? 'through' : 'holds'}`);
  const name = obstacleName(e);
  if (!through) {
    await saveDungeon(cid, dungeon);
    return `${roller} can't get past ${name}.`;
  }
  if (e.type === 'door') {
    e.doorState = 'open';
    await recordFact(cid, dungeon, { kind: 'door_state', doorId: e.id, state: 'open' });
  } else if (e.type === 'loot') {
    e.locked = false;
  } else {
    dungeon.entities = dungeon.entities.filter(x => x !== e);
  }
  for (const [k, x] of pending) if (x.entityId === e.id) pending.delete(k);
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  return e.type === 'door' || e.type === 'loot' ? `${roller} forces ${name} open.` : `${roller} gets past ${name}.`;
}
