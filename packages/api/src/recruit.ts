// Talking someone into joining the party — the out-of-combat sibling of parley (combat/parley.ts). Everyone joins by
// these rules (Max, 2026-10-09): the game sums the DC from who they are (their temperament, CR), where they stand
// (in danger here, rescued by the party, how they feel about the speaker, how often they've been asked) and a few
// bounded circumstances the model reads off the talk. The model never sets the DC. The DC has no floor: a negative
// one is a sure thing. Whether a roll is needed is parley's rule: one the speaker can't miss yields, one they can't
// reach is refused, anything else is the approach's roll.
import { randomUUID } from 'crypto';
import type { CheckRequest, Dungeon, EnemyStatBlock, Temperament } from 'shared';
import { cleanTemperament, PICKABLE_ROLES } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';
import { LEVERS, parleyVerdict, skillBounds, temperamentOf, temperamentTerms, type Approach, type DcTerm, type Lever } from './combat/parley.ts';
import { listCharacters, loadPartyAllies, readEntity, readNpcTemperament, saveDungeon, savePartyAllies, writeNpcTemperament } from './storage.ts';
import { applyNpcRel, ensureNpc, feelingsOf } from './session-processor/npcMemory.ts';
import { onPartySide } from './dungeon/narrateEvents.ts';
import { recordFact } from './dungeon/facts.ts';
import { broadcastDungeon } from './dungeon/index.ts';
import { findOpenAdjacent } from './combat/ai/executor.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { logDebug, logError } from './logger.ts';

/** What the talk and the world bring to one recruiting attempt. */
export interface RecruitContext {
  approach: Approach;
  levers: Lever[];
  /** The model's read of the argument, -3 (insulting) to +3 (a real reason to come). */
  quality: number;
  /** Up to three circumstances the model saw that the game can't (a debt owed, a fear of the dark), -5 to +5 each. */
  circumstances: DcTerm[];
  cr: number;
  /** Already on the party's side — a captive owes nothing to whoever held them. */
  partySide: boolean;
  /** Staying here is dangerous for them: a prisoner, a hostile dungeon. */
  inDanger: boolean;
  /** The party freed or saved them. */
  rescued: boolean;
  /** Their relationship with the speaker, 0-100, neutral 50 (relationships.md). */
  relationship: number;
  /** Earlier asks in this conversation. */
  attempts: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

/** The recruiting DC. `reasonable` false = it can never be talked into anything (bargaining 0) — refused outright. */
export function recruitDc(t: Temperament, c: RecruitContext): { dc: number; terms: DcTerm[]; reasonable: boolean } {
  const has = (l: Lever) => c.levers.includes(l);
  const terms: DcTerm[] = [
    { label: 'base', value: 10 },
    { label: 'CR', value: Math.min(8, Math.round(c.cr / 2)) },
    ...temperamentTerms(t, c.approach, c.levers),
    { label: 'loyal elsewhere', value: c.partySide ? 0 : Math.round(t.faith * 6) },
    { label: 'safety here', value: has('safety') ? (c.inDanger ? -4 : -1) : 0 },
    { label: 'shared stake', value: has('cause') ? -3 : 0 },
    { label: 'rescued by the party', value: c.rescued ? -4 : 0 },
    { label: 'feelings for the speaker', value: -clamp((c.relationship - 50) / 10, -5, 5) },
    { label: 'argument', value: -2 * clamp(c.quality, -3, 3) },
    { label: 'asked before', value: 2 * c.attempts },
    ...c.circumstances.slice(0, 3).map(x => ({ label: x.label, value: clamp(x.value, -5, 5) })),
  ].filter(x => x.value !== 0);
  return { dc: Math.min(40, terms.reduce((n, x) => n + x.value, 0)), terms, reasonable: t.bargaining > 0 };
}

// ── Runtime: who they are, reading the attempt, the roll, joining ───────────────────────────────

const TEMPERAMENT_SHAPE = '{"bargaining": 0-1, "bravery": 0-1, "faith": 0-1, "greed": 0-1, "pride": 0-1, "suspicion": 0-1}';

/**
 * An NPC's temperament: its temperament.json; else, for a dungeon creature, the one its stat block was generated
 * with; else one guessed once from what's known of them, by a cheap model call. Whatever is found is saved to
 * temperament.json, so the NPC is the same person next time (Laterbase: a guessed temperament is never re-guessed).
 */
export async function npcTemperament(cid: string, npcName: string, provider: StoryProviderAdapter, creature?: EnemyStatBlock): Promise<Temperament> {
  const slug = await ensureNpc(cid, npcName);
  const saved = await readNpcTemperament(cid, slug);
  if (saved) return saved;
  let t = creature?.temperament;
  if (!t) {
    const known = (await readEntity(cid, 'npc', slug, ['profile', 'background', 'notes'])) ?? npcName;
    try {
      t = cleanTemperament(parseLlmJson(await provider.complete(`Rate this tabletop RPG character's temperament — how they can be talked into things. Each trait 0 to 1: bargaining (will they deal at all — 0 only for the mindless or the utterly bound), bravery (stands against threats), faith (devotion to their master or cause), greed (swayed by coin), pride (takes threats badly), suspicion (sees through lies).
Return ONLY ${TEMPERAMENT_SHAPE}

${creature ? `${creature.name}: ${creature.creatureType ?? ''} ${creature.appearance ?? ''}\n` : ''}${known}`)));
    } catch (err) { logError('recruit:npcTemperament', err); }
    t ??= creature ? temperamentOf(creature) : { bargaining: 0.5, bravery: 0.5, faith: 0.3, greed: 0.4, pride: 0.4, suspicion: 0.5 };
  }
  await writeNpcTemperament(cid, slug, t);
  return t;
}

/** The model's read of one attempt: what it pulls on, how good it is, anything the game can't see. Never the DC. */
export interface RecruitRead { levers: Lever[]; quality: number; circumstances: DcTerm[] }

export async function readRecruitAttempt(provider: StoryProviderAdapter, speaker: string, npcName: string, approach: Approach, chat: string): Promise<RecruitRead> {
  try {
    const raw = parseLlmJson<{ levers?: unknown; quality?: unknown; circumstances?: unknown }>(await provider.complete(`In a tabletop RPG, ${speaker} is trying to get ${npcName} to join the party (${approach}). Read the attempt from the chat — you never decide whether it works.
Return ONLY {"levers": [...], "quality": -3..3, "circumstances": [{"label": "...", "value": -5..5}]}
- levers: which of these the attempt actually pulls on — ${LEVERS.join(', ')} (safety: they'd be safer with the party; cause: what the party does serves them; wealth: pay; threat; lie).
- quality: how good the attempt is, -3 (insulting, nonsense) to +3 (a real reason to come).
- circumstances: at most 3 things in the chat that make joining easier (negative) or harder (positive) and that the levers don't already cover — a debt owed, a promise made, a fear, a grudge. Empty when there are none.

Chat:
${chat}`));
    return {
      levers: (Array.isArray(raw.levers) ? raw.levers : []).filter((l): l is Lever => LEVERS.includes(l as Lever)),
      quality: Number(raw.quality) || 0,
      circumstances: (Array.isArray(raw.circumstances) ? raw.circumstances as { label?: unknown; value?: unknown }[] : [])
        .flatMap(c => typeof c.label === 'string' && Number.isFinite(Number(c.value)) ? [{ label: c.label, value: Number(c.value) }] : []),
    };
  } catch (err) {
    logError('recruit:readRecruitAttempt', err);
    return { levers: [], quality: 0, circumstances: [] };
  }
}

/** A recruiting roll waiting on the speaker's button, by `${cid}:${speaker}`. */
interface PendingRecruit { npcName: string; approach: Approach; dc: number; owner: string; dungeonId?: string }
const pending = new Map<string, PendingRecruit>();
/** Asks so far, by `${cid}:${npc}` — each makes the next harder. Cleared when the conversation ends. */
const asked = new Map<string, number>();

/** A recruiting roll waits on one of `players`: whether the NPC comes is the roll's, so the world holds its turn. */
export const awaitingRecruitRoll = (cid: string, players: string[]) => players.some(p => pending.has(`${cid}:${p}`));

/** `speaker` said something else instead of rolling: the button is stale, and the world stops waiting on it. */
export const dropRecruitRoll = (cid: string, speaker: string) => { pending.delete(`${cid}:${speaker}`); };

/** The conversation with `npcName` ended (effects.ts applyConversation): a fresh talk starts clean. */
export function endRecruiting(cid: string, npcName: string): void {
  asked.delete(`${cid}:${npcName.toLowerCase()}`);
  for (const [k, p] of pending) if (k.startsWith(`${cid}:`) && p.npcName.toLowerCase() === npcName.toLowerCase()) pending.delete(k);
}

/** The NPC's feelings for `character`, 0-100, neutral 50 (relationships.md). Haggling reads it too (shops/haggle.ts). */
export const relationshipWith = async (cid: string, npcSlug: string, character: string) => {
  const feelings = await feelingsOf(cid, npcSlug);
  return Object.entries(feelings).find(([n]) => n.toLowerCase() === character.toLowerCase())?.[1] ?? 50;
};

export interface RecruitOutcome { results: string[]; checkRequests: CheckRequest[]; fallback: string }

/**
 * `speaker` asks `npcName` — the one their group is talking with — to join, by `approach`. The game sums the DC;
 * a sure thing joins them now, an impossible one is refused, anything else shows the speaker the approach's roll
 * button and waits for it (resolveRecruitRoll).
 */
export async function attemptRecruit(cid: string, speaker: string, npcName: string, approach: Approach, chat: string, provider: StoryProviderAdapter, dungeon?: Dungeon): Promise<RecruitOutcome> {
  const char = (await listCharacters(cid)).find(c => c.name === speaker);
  const creature = dungeon?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === npcName.toLowerCase());
  if (!char) return { results: [], checkRequests: [], fallback: '' };
  // One who was already the party's, left waiting: they come along again when asked.
  if (creature?.statBlock?.ownerId) {
    const joined = await joinParty(cid, npcName, speaker, provider, dungeon);
    return { results: [joined ? `${npcName} was waiting for the party and comes along again — no roll needed` : `${npcName} couldn't rejoin the party`], checkRequests: [], fallback: `${npcName} comes along.` };
  }
  const slug = await ensureNpc(cid, npcName);
  const [t, read, relationship] = await Promise.all([
    npcTemperament(cid, npcName, provider, creature?.statBlock),
    readRecruitAttempt(provider, speaker, npcName, approach, chat),
    relationshipWith(cid, slug, speaker),
  ]);
  const key = `${cid}:${npcName.toLowerCase()}`;
  const partySide = !!creature && onPartySide(creature);
  const { dc, terms, reasonable } = recruitDc(t, {
    approach, ...read, cr: creature?.statBlock?.cr ?? 0, partySide,
    // Inside a dungeon a non-hostile is somewhere dangerous; one on the party's side there was its prisoner.
    inDanger: !!dungeon, rescued: !!dungeon && partySide, relationship, attempts: asked.get(key) ?? 0,
  });
  const verdict = parleyVerdict(dc, reasonable, skillBounds(char, approach));
  logDebug(`[recruit] ${speaker} → ${npcName} (${approach}): DC ${dc} = ${terms.map(x => `${x.label} ${x.value >= 0 ? '+' : ''}${x.value}`).join(', ')} → ${verdict}`);
  asked.set(key, (asked.get(key) ?? 0) + 1);
  if (verdict === 'yield') {
    const joined = await joinParty(cid, npcName, speaker, provider, dungeon);
    return { results: [joined ? `${npcName} agreed to join the party — no roll needed (DC ${dc})` : `${npcName} agreed to come, but couldn't join the party`], checkRequests: [], fallback: `${npcName} agrees to come.` };
  }
  if (verdict === 'refuse') {
    return { results: [`${npcName} refused to join — nothing ${speaker} could say would move them (DC ${dc})`], checkRequests: [], fallback: `${npcName} refuses.` };
  }
  pending.set(`${cid}:${speaker}`, { npcName, approach, dc, owner: speaker, ...(dungeon ? { dungeonId: dungeon.id } : {}) });
  return {
    results: [`showed ${speaker} a ${approach} check button to win ${npcName} over. Write only ${speaker}'s attempt and ${npcName}'s hesitation, and stop; the roll decides it`],
    checkRequests: [{ player: speaker, skill: approach, type: 'check' }],
    fallback: `${speaker} makes their case.`,
  };
}

/** A check roll came in (socketHandlers/rolls.ts): if it settles a pending recruiting attempt, settle it and return the
 * line to post; else null. Success joins them (an Intimidation success costs the relationship); failure is a refusal. */
/** The DC a pending recruit attempt by `speaker` with `skill` will be settled against — read before the roll (rollDcs.ts). */
export function pendingRecruitDc(cid: string, speaker: string, skill: string | undefined): number | undefined {
  const p = pending.get(`${cid}:${speaker}`);
  return p && p.approach.toLowerCase() === skill?.toLowerCase() ? p.dc : undefined;
}

export async function resolveRecruitRoll(cid: string, speaker: string, skill: string | undefined, total: number, provider: StoryProviderAdapter, dungeon?: Dungeon): Promise<string | null> {
  const p = pending.get(`${cid}:${speaker}`);
  if (!p || p.approach.toLowerCase() !== skill?.toLowerCase()) return null;
  pending.delete(`${cid}:${speaker}`);
  if (total < p.dc) return `${speaker} rolls ${p.approach}: ${total} vs DC ${p.dc} — ${p.npcName} refuses to come.`;
  if (p.approach === 'Intimidation') await applyNpcRel(cid, await ensureNpc(cid, p.npcName), speaker, -15, 'cowed into joining');
  const joined = await joinParty(cid, p.npcName, p.owner, provider, dungeon?.id === p.dungeonId ? dungeon : undefined);
  return `${speaker} rolls ${p.approach}: ${total} vs DC ${p.dc} — ${joined ? `${p.npcName} joins the party` : `${p.npcName} agrees, but couldn't join the party`}.`;
}

/**
 * The one way anyone joins the party. A dungeon creature leaves the map and becomes an ally (same stat block and
 * id, so the dungeon's facts still name it — npc_joined). Anyone else gets a stat block made from what's known of
 * them (generateAllyStatBlock). Allies have no token while exploring and fight at their owner's side; they stay
 * until a PARTY_LEAVE. True when they joined.
 */
export async function joinParty(cid: string, npcName: string, ownerName: string, provider: StoryProviderAdapter, dungeon?: Dungeon): Promise<boolean> {
  const owner = (await listCharacters(cid)).find(c => c.name === ownerName);
  if (!owner) return false;
  const allies = await loadPartyAllies(cid);
  if (allies.some(a => a.name.toLowerCase() === npcName.toLowerCase())) return true;
  const creature = dungeon?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === npcName.toLowerCase());
  const temperament = await npcTemperament(cid, npcName, provider, creature?.statBlock);
  let ally: EnemyStatBlock | null;
  if (creature?.statBlock) {
    ally = { ...creature.statBlock, id: creature.id, temperament };
    dungeon!.entities = dungeon!.entities.filter(e => e !== creature);
    if (dungeon!.positions) delete dungeon!.positions[creature.id];
    await recordFact(cid, dungeon!, { kind: 'npc_joined', entityId: creature.id, owner: owner.name });
    await saveDungeon(cid, dungeon!);
    broadcastDungeon(cid, dungeon!);
  } else {
    const known = (await readEntity(cid, 'npc', await ensureNpc(cid, npcName), ['profile', 'background'])) ?? npcName;
    ally = await generateAllyStatBlock(npcName, known, provider);
    if (ally) ally = { ...ally, temperament };
  }
  if (!ally) return false;
  await savePartyAllies(cid, [...allies, { ...ally, ownerId: owner.id, side: 'party' }]);
  logDebug(`[recruit] ${npcName} joined the party (${owner.name}'s ally)`);
  return true;
}

/** An ally parting ways inside a dungeon (the Director's PARTY_LEAVE — told to wait, hide, go no further): off the
 * roster and back on the map beside `at`, the same stat block and id, so they sit out the party's fights (Castle
 * Black: the miller's daughter, told to hide at the gate, still fought at Ginny's side). Its `ownerId` stays on the
 * stat block: asked along again, they come without a roll (attemptRecruit). The name when they stayed, else null. */
export async function allyWaits(cid: string, dungeon: Dungeon, allyId: string, at: { gx: number; gy: number }): Promise<string | null> {
  const allies = await loadPartyAllies(cid);
  const ally = allies.find(a => a.id === allyId);
  if (!ally || ally.summonedBy) return null;
  const pos = findOpenAdjacent(dungeon.positions ?? {}, at.gx, at.gy, dungeon.cells);
  dungeon.entities.push({ id: ally.id, type: 'creature', name: ally.name, x: pos.gx, y: pos.gy, discovered: true, statBlock: ally });
  await savePartyAllies(cid, allies.filter(a => a !== ally));
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  logDebug(`[recruit] ${ally.name} waits at ${pos.gx},${pos.gy}`);
  return ally.name;
}

/** A stat block for someone joining who has none (an open-world NPC): weak unless described as powerful, with the
 * combat role that fits them — a civilian runs from danger (roleTemplates.json). */
export async function generateAllyStatBlock(name: string, description: string, adapter: StoryProviderAdapter): Promise<EnemyStatBlock | null> {
  const prompt = `Generate a D&D 5e stat block for an NPC who has joined the party. Keep them weak — CR 0.125 to 0.5 unless described as powerful.
Return ONLY valid JSON, no markdown fences, no explanation:
{
  "name": "string",
  "cr": 0.25,
  "hp": 8,
  "ac": 11,
  "speed": 30,
  "role": "one of: ${PICKABLE_ROLES.join('|')} — Civilian for anyone who isn't a fighter",
  "stats": { "str": 11, "dex": 12, "con": 12, "int": 10, "wis": 10, "cha": 10 },
  "attacks": [{ "name": "string", "bonus": 2, "damage": "1d6", "damageType": "Bludgeoning|Piercing|Slashing|Fire|..." }]
}

Name: ${name}
Description: ${description}`;
  try {
    const parsed = parseLlmJson<Partial<EnemyStatBlock>>(await adapter.complete(prompt));
    if (!parsed.hp || !parsed.ac) return null;
    const role = PICKABLE_ROLES.find(r => r === parsed.role);
    const { role: _role, ...rest } = parsed;
    return { ...rest, id: randomUUID(), name: parsed.name ?? name, ...(role ? { role } : {}) } as EnemyStatBlock;
  } catch (err) {
    logError('recruit:generateAllyStatBlock', err);
    return null;
  }
}
