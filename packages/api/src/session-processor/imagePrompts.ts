import { randomUUID } from 'crypto';
import type { ChatPayload, EnemyStatBlock, AttackResult, SpellAttackResult, SpellSaveResult, WorldState, WorldActor, Goal, NemesisRecord, AbilityKey } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { spotlightOf } from '@/dungeon/narrateEvents.ts';
import { CLEAR_PROSE, LIGHTING, lightLeak } from '@/clearProse.ts';
import { logError } from '../logger.ts';
import { writeGoals } from '../storage.ts';
import { partsFor } from '../combat/bodyParts.ts';
import { planningStream } from '../planningProgress.ts';
import { PLAYERS_TEAM_ID } from '../domain/encounter.ts';

function flattenMessages(messages: { role: string; content: string }[]): string {
  return messages.map(m => m.content).join('\n\n');
}

/** `planning` streams the call and shows it live (Planning VDM work); without it, a plain completion. */
async function llmJson<T>(
  messages: { role: string; content: string }[], adapter: StoryProviderAdapter,
  planning?: { slug: string; kind: string; label: string },
): Promise<T | null> {
  try {
    const prompt = `${flattenMessages(messages)}\n\nReturn ONLY valid JSON, no markdown fences, no explanation.`;
    const raw = planning ? await planningStream(planning.slug, planning.kind, planning.label, adapter, prompt) : await adapter.complete(prompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    return JSON.parse(cleaned) as T;
  } catch (err) { logError('session-processor/imagePrompts:llmJson', err); return null; }
}

async function llmText(messages: { role: string; content: string }[], adapter: StoryProviderAdapter): Promise<string | null> {
  try {
    const raw = await adapter.complete(flattenMessages(messages));
    return raw.trim() || null;
  } catch (err) { logError('session-processor/imagePrompts:llmText', err); return null; }
}

// improvisedAction: the player's own words for a freeform attack (e.g. chat.ts's
// "improvised action" stub weapon carries no real prop, so the flavour LLM would otherwise
// invent one out of thin air — grounding it in what was actually typed stops it hallucinating
// gear the character doesn't own, like a bottle when their weapon is a dagger).
/** What a broken part looks like as it goes — the same effects the engine applies (shared types/combat.ts PART_KIND_RULES). */
function breakShown(part: string): string {
  const p = part.toLowerCase();
  if (/leg/.test(p)) return 'the leg gives way under it, dropping it to a knee for a moment, and it moves slower from now on';
  if (/arm|hand|claw/.test(p)) return 'the limb hangs useless, its grip failing — whatever it wielded with it is lost';
  if (/head|skull|face/.test(p)) return 'its head snaps back and it reels, its every strike less sure';
  if (/wing/.test(p)) return 'the wing crumples, and it can no longer fly as it did';
  if (/tail/.test(p)) return 'the tail goes limp behind it';
  return 'that part of it is wrecked and useless';
}

const flavourQueue = new Map<string, Promise<void>>();
/** Posts a fight's flavour lines in the order the blows landed. Each model call starts at once, but they answer out of
 * order: a hero's part-breaking hit, fired and forgotten, came in after the enemy's next blow. Register synchronously
 * (pass the line's promise, not its awaited text) or the slot is taken late. */
export function postFlavourInOrder(cid: string, line: Promise<string | null>, post: (text: string) => Promise<unknown>): Promise<void> {
  // Caught now, not when its turn comes: a line that fails while an earlier one is pending would go unhandled.
  const text = line.catch(err => { logError('imagePrompts:postFlavourInOrder', err); return null; });
  const next = (flavourQueue.get(cid) ?? Promise.resolve())
    .then(() => text)
    .then(t => t ? post(t) : undefined)
    .then(() => {}, err => logError('imagePrompts:postFlavourInOrder', err));
  flavourQueue.set(cid, next);
  return next;
}

export async function generateCombatFlavour(result: AttackResult | SpellAttackResult, adapter: StoryProviderAdapter, improvisedAction?: string): Promise<string | null> {
  const actionName = 'weaponName' in result ? result.weaponName : result.spellName;
  const outcome = result.hit
    ? `HIT for ${result.damage} ${result.damageFormula ? `(${result.damageFormula})` : ''} damage.${result.targetDead ? ' Target is slain.' : result.partBroken ? ` The blow BREAKS its ${result.partBroken} — ${breakShown(result.partBroken)}. Tell the break (a CRACK, the limb giving way), not a plain hit.` : ''}`
    : `MISS — the blow fails to land (rolled ${result.total} vs AC ${result.ac}).`;
  const actionLine = improvisedAction
    ? `${result.attackerName} attacks ${result.targetName}, described as: "${improvisedAction}". Base the narration on exactly what's described — do not invent a different weapon or prop.`
    : `${result.attackerName} attacks ${result.targetName}${result.targetPart ? `'s ${result.targetPart}` : ''} with their ${actionName}.`;

  return llmText([
    {
      role: 'system',
      content: 'You are a punchy D&D combat narrator. Write ONE short sentence (max 15 words) describing the action — up to two (max 30 words) when a blow breaks part of the target. Style: visceral action verbs and impact sound effects — "looses an arrow, SMACK into the goblin\'s shoulder" — not flowery metaphor. No purple prose: no similes, no "light fading from eyes", no poetic mortality language, no internal feelings. Unless the target is slain, do NOT imply they are dying, fatally wounded, or near death — a hit is a hit, not a death scene. Nor the other way: never say it stays up, keeps fighting or survives — that it isn\'t slain goes without saying, so end on the blow. Never mention dice, numbers, or HP. Never use a gendered pronoun (he/him/she/her) for a character — use their name instead.',
    },
    {
      role: 'user',
      content: `${actionLine} ${outcome}`,
    },
  ], adapter);
}

// Fired once, right after the last enemy drops — deliberately its own narrow prompt rather than
// routing through the general dungeon/world narrator (getDungeonNarrationResponse), which sees
// the full chat history and open-ended DM instructions and tends to recap the whole fight instead
// of just landing this one short beat.
/** A room the party fought their way into, never told: the aftermath takes in the room too (dungeon/runtime.ts
 * `takeFightRoom`) — one message, not the aftermath and then "You step into…" for a room they came in fighting. */
export type AftermathRoom = { name: string; brief?: string; told: string[]; details: string[]; spotlight: string[]; creatures: string[]; things: string[]; firstEntry: boolean };

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();

export async function generateCombatAftermath(defeatedNames: string[], adapter: StoryProviderAdapter, room?: AftermathRoom, where?: string): Promise<string | null> {
  const lit = room && spotlightOf(room.spotlight, room.details, room.creatures);
  const roomPart = room && lit ? `

The party fought their way into this room and only now, with the fight over, take it in. After the fall, turn to the room in ${room.firstEntry ? '1-2' : '1'} more short sentence${room.firstEntry ? 's' : ''} — about 60 words in all, lit with the lights sorted below: the spotlight gets the detail, everything else only enough to place it. They came in fighting: never write that they step, walk or enter in.
Room: ${room.name}
${room.brief ? `Fill — where they are (background only — ${room.firstEntry ? 'one short clause in your own words that says what kind of place this is; never its wording, never a list of what it holds' : 'never quote it'}; the defeated are dead, whatever it says they were doing): ${room.brief}\n` : ''}${room.told.length ? `Already told — do not mention again: ${room.told.join('; ')}\n` : ''}${lit.spot.length ? `Spotlight — where their eyes go now; give it the most detail${lit.hasWho ? ', showing (never stating) the stance of each, plainly where they are' : ''}: ${lit.spot.join('; ')}\n` : ''}${lit.others.length ? `Also here — name each plainly where they are, showing (never stating) their stance: ${lit.others.join('; ')}\n` : ''}${lit.rest.length ? room.firstEntry ? `Edge — atmosphere: pick the one detail that best gives the room its mood and leave the rest out: ${lit.rest.join('; ')}\n` : `Details to get across — every one: ${lit.rest.join('; ')}\n` : ''}${room.things.length ? `Practicals — things here a player could use or search. Name each plainly where it stands, a few words, never spotlit — never what is or could be in it: ${room.things.join('; ')}\n` : ''}Use nothing beyond what is listed above. Never invent a person, creature, event, sound or clue. Write it all as running sentences in one paragraph — never a list, never a line above copied out as it stands.` : '';
  const text = await llmText([
    {
      role: 'system',
      content: `${CLEAR_PROSE}\n\n${LIGHTING}\n\n` + 'You are narrating the immediate aftermath of a combat encounter that just ended in the party\'s total victory, in a tabletop RPG. Write 2-4 sentences covering ONLY the beat right after the last blow lands: the enemy falling, the immediate physical/sensory aftermath (sound, smell, the sudden quiet). End on the scene itself — never ask the players what they do, in any phrasing ("What do you do?", "What now?", ...). Do NOT recap the fight blow-by-blow, do NOT restate earlier narration, do NOT list every enemy killed, do NOT introduce new plot hooks or NPCs. This is a short beat, not a scene.',
    },
    {
      role: 'user',
      content: `Defeated: ${defeatedNames.join(', ')}.${where ? `\nWhere: ${where} — the sounds and smells belong to this place; never call it something it isn't.` : ''}${roomPart}`,
    },
  ], adapter);
  // Asked for sentences, a small model still copies the room's lines out under its prose ("A low vault…", "Stone
  // altar.") — a line that is only one of them, as given, is cut. Then a reply that names the lights is asked once more.
  const given = new Set(room ? [room.brief ?? '', ...room.details, ...room.things].map(norm).filter(Boolean) : []);
  // A line made only of them, however it's joined ("A low vault…; a crack…; stone altar."), is cut whole.
  const copied = (l: string) => { const parts = l.split(/[;.]\s*/).map(norm).filter(Boolean); return parts.length > 0 && parts.every(p => given.has(p)); };
  let out = text?.split('\n').filter(l => !copied(l)).join('\n').trim() ?? null;
  if (out && lightLeak(out).length) out = (await llmText([{ role: 'user', content: `Rewrite this without the words "${lightLeak(out).join('", "')}" — say what the party sees instead. Keep everything else. Return only the text.\n\n${out}` }], adapter)) ?? out;
  // The prompt forbids it, but a closing "What do you do?" still slips through — cut it.
  return out?.replace(/\s*[^.!?]*\bwhat\b[^.!?]*\b(you|we)\b[^.!?]*\?\s*$/i, '').trim() || null;
}

export async function generateSpellSaveFlavour(result: SpellSaveResult, adapter: StoryProviderAdapter): Promise<string | null> {
  const outcomeLines = result.outcomes.map(o => {
    // A failed save with no immediate damage (e.g. Tasha's Caustic Brew — no on-cast damage,
    // just a lingering effect that ticks next turn) still needs to read as a failure, not a
    // no-op — 'is affected' was vague enough that narration sometimes came out sounding like
    // everyone saved.
    const fate = o.targetDead ? 'is slain' : o.saved ? 'resists the effect' : o.damage != null ? `takes ${o.damage} damage` : 'fails to resist and is affected';
    return `${o.targetName} ${fate}`;
  }).join('; ');

  return llmText([
    {
      role: 'system',
      content: 'You are a punchy D&D combat narrator. Write ONE short sentence (max 20 words) describing a spell taking effect on its target(s). Style: visceral action verbs and impact — not flowery metaphor. No purple prose: no similes, no "light fading from eyes", no poetic mortality language, no internal feelings. Unless a target is slain, do NOT imply they are dying, fatally wounded, or near death. Never mention dice, numbers, DCs, or HP. Never use a gendered pronoun (he/him/she/her) for a character — use their name instead.',
    },
    {
      role: 'user',
      content: `${result.casterName} casts ${result.spellName}. ${outcomeLines}.`,
    },
  ], adapter);
}

export interface ImprovisedActionResult {
  type: 'strike' | 'attack' | 'aoe_damage' | 'question' | 'parley';
  /** strike / attack: the listed part of the target aimed at ("right arm"); absent or "body" = the body. */
  part?: string;
  /** strike only: the player's own equipped weapon, or one of their attack spells (spellName). */
  with?: 'weapon' | 'spell';
  /** attack only: the stunt is meant to stop what its target is readying (combat/battlefield.ts) — a hit stops it. */
  interrupts?: boolean;
  spellName?: string;
  answer: string;
  /** parley only (see combat/parley.ts) — the game sums the DC; the model only reads the attempt. */
  approach?: string;
  ask?: string;
  side?: string;
  levers?: string[];
  quality?: number;
  yieldLine?: string;
  refuseLine?: string;
  dc?: number;
  stat?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  damageFormula?: string;
  damageType?: string;
  targetId?: string;
  radiusFt?: number;
  originObjectId?: string;
  originGx?: number;
  originGy?: number;
  saveAbility?: AbilityKey;
}

export async function resolveImprovisedAction(
  context: {
    playerName: string; playerClass: string; message: string; enemies: EnemyStatBlock[]; recentChat: string;
    inventory: { id: string; name: string; quantity: number }[];
    knownSpells: string[];
    objects: { id: string; name: string }[];
    roomBounds?: { x: number; y: number; width: number; height: number };
    /** Bosses' readied battlefield actions, by enemy id — what an interrupting stunt would be aimed at. */
    readying?: Record<string, { name: string; telegraph: string }>;
  },
  adapter: StoryProviderAdapter,
): Promise<ImprovisedActionResult | null> {
  const partList = (e: EnemyStatBlock) => partsFor(e).map(p => `${p.name}${p.holds.length ? ` [carries ${p.holds.join(', ')}]` : ''}`).join(', ');
  const readyingLine = (e: EnemyStatBlock) => { const r = context.readying?.[e.id]; return r ? `; READYING ${r.name}: "${r.telegraph}"` : ''; };
  const enemyList = context.enemies.map(e => `${e.name} (id: ${e.id}, ${e.size}, HP: ${e.hp}, AC: ${e.ac}${e.side ? `, side: ${e.side}` : ''}; parts: body${partsFor(e).length ? `, ${partList(e)}` : ''}${readyingLine(e)})`).join('; ');
  const inventoryList = context.inventory.map(i => `${i.name} (id: ${i.id}, qty: ${i.quantity})`).join(', ') || 'none';
  const knownSpellsList = context.knownSpells.join(', ') || 'none';
  const objectList = context.objects.map(o => `${o.name} (id: ${o.id})`).join(', ') || 'none';
  const roomBoundsLine = context.roomBounds
    ? `Room grid bounds (only relevant if targeting something NOT in the Objects list): x ${context.roomBounds.x}-${context.roomBounds.x + context.roomBounds.width}, y ${context.roomBounds.y}-${context.roomBounds.y + context.roomBounds.height}`
    : '';

  return llmJson<ImprovisedActionResult>([
    {
      role: 'system',
      content: `You are a D&D 5e DM running a live combat encounter. A player says something during their turn.
Determine if it is: (S) a strike — an ordinary attack on a listed enemy with the player's own weapon or one of their attack spells, at its body or at one of its listed parts ("I swing my sword at the goblin's sword arm", "I shoot the dragon's wing", "I fire bolt its eye stalk", "I hit the orc"), (A) an improvised attack on a creature by unusual means — the environment, a thrown object, a stunt ("I kick the brazier onto him", "I throw my chair at it"), (B) an area-of-effect action against a location or object (igniting something explosive, burning a structure, etc.), (C) a question or statement requiring a DM response, or (D) a parley — words meant to end the fight with a side of enemies: getting them to surrender, to leave or run, or to fight beside the party against another side.

Enemies present: ${enemyList}
Inventory: ${inventoryList}
Known spells: ${knownSpellsList}
Objects in the room: ${objectList}
${roomBoundsLine}

Respond with JSON only:
{ "type": "strike"|"attack"|"aoe_damage"|"question"|"parley", "answer": "narrative text (always required)", "interrupts": true (attack only, when it is meant to stop a READYING action), "part": "<for strike/attack: one of the target's listed parts, or body>", "with": "weapon|spell (strike only)", "spellName": "<strike with a spell: one of Known spells>", "dc": <save/attack DC>, "stat": "str|dex|con|int|wis|cha", "damageFormula": "XdY+Z", "damageType": "bludgeoning|piercing|slashing|fire|...", "targetId": "<enemy id if attack>", "radiusFt": <blast radius if aoe_damage>, "originObjectId": "<object id if aoe_damage targets something in Objects list>", "originGx": <grid x if aoe_damage has no matching object>, "originGy": <grid y if aoe_damage has no matching object>, "saveAbility": "str|dex|con|int|wis|cha" }

If type is "strike", give targetId and part: the listed part the player names or plainly means, whatever words they use for it — pick the closest listed part ("hind leg" or "haunch" is a back leg, "wing" is a left or right wing), never body when they aimed somewhere ("its sword arm" is the arm that wields its weapon — the right arm unless told otherwise; "the eye that turns people to stone" is the part that carries that ability), or "body" when no part is named. The game rolls the attack against the real weapon or spell, so "answer" narrates only the swing or cast beginning — never whether it hits, and give no dc or damage. A strike with a spell needs the spell in Known spells. Everything that is not the player's own weapon or spell aimed at a creature is not a strike.
If an enemy is READYING something and the player's improvised stunt is meant to stop it (sand in the dragon's eyes as it breathes, a spear wedged in its jaws, the chandelier dropped on it mid-ritual), it is type "attack" against that enemy with "interrupts": true — the game stops what it is readying if the attack lands, so judge the DC by how plausible the stunt is. Hitting it with an ordinary weapon or spell is a strike, never an interrupt.
If type is "aoe_damage" and the target matches something in Objects, set originObjectId to its id and do NOT invent originGx/originGy. Only fall back to originGx/originGy (within Room grid bounds) when nothing in Objects matches. If the player names a specific spell by name (e.g. "I cast firebolt") that does NOT appear in Known spells above, this is invalid — return type "question" with an answer explaining they don't know that spell, and do not resolve any attack/damage for it. Improvised (non-spell) actions are unaffected by this check. If type is "question", only "type" and "answer" are needed. Be fair but decisive on DCs.
If type is "parley", also give: "approach": "Persuasion"|"Intimidation"|"Deception" (reasoning or an offer is Persuasion, a threat is Intimidation, a bluff is Deception); "ask": "surrender"|"flee"|"truce" (truce = fight beside the party against another side); "side": the side name (or a creature's name) it is aimed at; "levers": any of "wealth","safety","cause","threat","lie" the words pull on; "quality": -3 (insulting, senseless) to 3 (a real reason to stop, said well); "yieldLine": one line of what they say or do as they give in; "refuseLine": one hostile, defiant line as they refuse. The game decides whether it works — "answer" narrates only the words being delivered, never their effect. Taunts and battle cries that ask for nothing are not a parley: they are a "question" whose "answer" is the enemy's reaction in the story — a sneer, a cold line back, a snarl.
Every "answer" is the DM speaking inside the story: never a word about rules, terms, types or what the game made of the words.`,
    },
    { role: 'user', content: `Recent events:\n${context.recentChat}\n\n${context.playerName} (${context.playerClass}) says: "${context.message}"` },
  ], adapter);
}

// Raw LLM output shape — kept identical to the pre-Goal-framework format (a good schema for the
// model to fill in) and split into a slim WorldActor + a Goal record right after generation.
interface GeneratedWorldActor {
  id: string; name: string; type: 'bbeg' | 'faction';
  ultimateGoal: string; totalDays: number; daysElapsed: number;
  milestones: Array<{ day: number; description: string; completed: boolean }>;
  currentStatus: string; status: 'active' | 'defeated' | 'succeeded';
}
interface GeneratedWorldState { dayNumber: number; totalHoursElapsed: number; actors: GeneratedWorldActor[] }

export async function generateWorldState(slug: string, worldMd: string, factionsMd: string, adapter: StoryProviderAdapter): Promise<WorldState | null> {
  const raw = await llmJson<GeneratedWorldState>([
    {
      role: 'system',
      content: `You are creating a world state tracker for a D&D campaign. Based on the world lore and factions provided, generate a JSON object with this exact structure:
{
  "dayNumber": 1,
  "totalHoursElapsed": 0,
  "actors": [
    {
      "id": "kebab-case-id",
      "name": "Actor Name",
      "type": "bbeg",
      "ultimateGoal": "What they ultimately want to achieve",
      "totalDays": 30,
      "daysElapsed": 0,
      "milestones": [
        { "day": 7, "description": "First major step", "completed": false },
        { "day": 14, "description": "Second major step", "completed": false },
        { "day": 21, "description": "Third major step", "completed": false },
        { "day": 28, "description": "Final preparation", "completed": false }
      ],
      "currentStatus": "Present-tense description of what they are doing right now, at the start of the campaign",
      "status": "active"
    }
  ]
}
Rules:
- The BBEG gets type "bbeg" with totalDays: 30 and 4 milestones evenly spaced (days 7, 14, 21, 28)
- Each faction gets type "faction" with totalDays: 30 and 3 milestones
- milestones must be grounded in the faction's specific goals from the lore
- currentStatus is a brief (one sentence) present-tense description at campaign start
- totalDays is generous — players should have time to act
- Return valid JSON only`,
    },
    { role: 'user', content: `World lore:\n${worldMd}\n\nFactions:\n${factionsMd}` },
  ], adapter, { slug, kind: 'worldState', label: 'Villain and faction plans' });
  if (!raw) return null;

  const goals: Goal[] = [];
  const actors: WorldActor[] = raw.actors.map(a => {
    const goalId = randomUUID();
    goals.push({
      id: goalId,
      ownerType: a.type,
      ownerId: a.id,
      tier: 'long',
      description: a.ultimateGoal,
      status: a.status === 'succeeded' ? 'succeeded' : 'active',
      milestones: a.milestones.map(m => ({ id: randomUUID(), description: m.description, completed: m.completed, day: m.day })),
      totalDays: a.totalDays,
      daysElapsed: a.daysElapsed,
      createdAt: new Date().toISOString(),
    });
    return { id: a.id, name: a.name, type: a.type, goalId, currentStatus: a.currentStatus, status: a.status };
  });

  await writeGoals(slug, goals);
  return { dayNumber: raw.dayNumber, totalHoursElapsed: raw.totalHoursElapsed, actors };
}

export async function tickWorldNarrative(
  state: WorldState,
  hoursElapsed: number,
  worldMd: string,
  newlyCompleted: string[],
  adapter: StoryProviderAdapter,
  goals: Goal[],
): Promise<string | null> {
  const actorSummaries = state.actors
    .filter(a => a.status === 'active')
    .map(a => {
      const goal = goals.find(g => g.id === a.goalId);
      const nextMilestone = goal?.milestones.find(m => !m.completed);
      return `${a.name} (${a.type}): Goal — ${goal?.description ?? 'unknown'}. Currently: ${a.currentStatus}. Next milestone: ${nextMilestone?.description ?? 'none — approaching final goal'}`;
    })
    .join('\n');

  const completedLine = newlyCompleted.length
    ? `\nMilestones just reached during this rest: ${newlyCompleted.join('; ')}`
    : '';

  return llmText([
    {
      role: 'system',
      content: `You are a D&D narrator reporting what the world's antagonists and factions have been doing while the players rested. Write 2-3 ominous sentences. Be specific — name actors, reference their current goals. Make it feel like the world is moving without the players.`,
    },
    {
      role: 'user',
      content: `The players rested for ${hoursElapsed} hours (${(hoursElapsed / 24).toFixed(1)} days passed).\n\nActive actors:\n${actorSummaries}${completedLine}\n\nWorld context (brief): ${worldMd.slice(0, 400)}`,
    },
  ], adapter);
}

export interface NemesisCandidate {
  name: string;
  boundTo: string;
  detail: string;
}

export async function evaluateNemesisCandidates(
  transcript: ChatPayload[],
  roster: EnemyStatBlock[],
  statusLines: string[],
  existingNemeses: NemesisRecord[],
  characterNames: string[],
  adapter: StoryProviderAdapter,
): Promise<{ candidates: NemesisCandidate[] }> {
  if (!roster.length || !transcript.length) return { candidates: [] };

  const transcriptText = transcript.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  const rosterText = roster.map(e => `${e.name} (CR ${e.cr}, HP ${e.hp}, AC ${e.ac}, attacks: ${(e.attacks ?? []).map(a => a.name).join(', ') || 'none'})`).join('\n');
  const statusText = statusLines.join('\n') || 'unknown';
  const activeNemeses = existingNemeses.filter(n => n.status === 'active');
  const existingText = activeNemeses.length
    ? activeNemeses.map(n => `${n.name} (bound to ${n.boundTo}, ${n.deathCount}/3 deaths survived)`).join('\n')
    : 'none';

  const systemPrompt = `You are analysing a just-finished D&D combat encounter to decide whether it produced a "nemesis" — a recurring enemy who can return later, escalated.

Original enemy roster for this fight:
${rosterText}

Final status (mechanically accurate — HP/alive-dead is reliable regardless of how the fight was narrated):
${statusText}

Existing active nemeses already bound to this party (a candidate matching one of these names is a RETURN, not a new creation):
${existingText}

Party members: ${characterNames.join(', ') || 'unknown'}

Full transcript of this encounter:
${transcriptText}

Most encounters should produce ZERO candidates. Do NOT propose a candidate just because an enemy survived, fled, or was hit — that describes most enemies in most fights and is not sufficient on its own.

Propose a candidate ONLY if the party's specific actions or the fight's narrative turned this one individual into someone distinct from the rest of the mob. Valid reasons include (not exhaustive):
- The party used a distinctive tactic on this one specific enemy (charmed it, dominated it, made it turn on its own allies)
- A uniquely memorable manner of near-death or death with a visible lasting consequence (burned, maimed, scarred) — this enemy can still return later if the world/campaign supports revival, resurrection, or simply wasn't fully finished off; note the visible consequence in "detail" so it can be referenced when they return
- The enemy was given a name, spoke, or had a personal exchange with a specific PC
- Disproportionate party attention or effort was spent on this one target specifically

An enemy having been hit, having fled, or merely being "one of the survivors" among several identical enemies is NOT sufficient on its own.

If the enemy doesn't have an established name, invent one that fits the scene.

boundTo should be a specific party member's name if the moment was personal to them, or "party" if it was a group confrontation.

Return ONLY valid JSON:
{
  "candidates": [
    { "name": "string", "boundTo": "string — a party member name or \\"party\\"", "detail": "string — 1-2 sentences: what made them distinct, including any visible lasting consequence" }
  ]
}
Empty array if nothing qualifies — this should be the common case.

Return ONLY valid JSON, no markdown fences, no explanation.`;

  try {
    const raw = await adapter.complete(systemPrompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { candidates?: NemesisCandidate[] };
    return { candidates: parsed.candidates ?? [] };
  } catch (err) {
    logError('session-processor/imagePrompts:evaluateNemesisCandidates', err);
    return { candidates: [] };
  }
}

export interface CombatSide { id: string; name: string }

/** The generic side, used when there's nothing to judge (one creature, no provider, a bad reply). */
export const DEFAULT_ENEMY_SIDE: CombatSide = { id: 'enemies', name: 'Enemies' };

/** A side name to the team it means: a side already in the fight (any case), "party" for the players' own team, or a new side. */
export function sideNamed(name: string, existing: CombatSide[]): CombatSide {
  const trimmed = name.trim();
  const key = trimmed.toLowerCase();
  if (key === 'party' || key === PLAYERS_TEAM_ID) return { id: PLAYERS_TEAM_ID, name: 'Players' };
  const known = existing.find(e => e.name.toLowerCase() === key);
  if (known) return known;
  const slug = key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || DEFAULT_ENEMY_SIDE.id;
  return { id: slug, name: trimmed };
}

/** A generator's `side` value, cleaned — anything that isn't a usable name is no side at all. */
export const sideText = (raw: unknown): string | undefined =>
  typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 60) : undefined;

const sidesSchema = (ids: string[]) => ({
  type: 'object', additionalProperties: false, required: ['assignments'],
  properties: {
    assignments: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['id', 'side'], properties: { id: { type: 'string', enum: ids }, side: { type: 'string' } } },
    },
  },
});

/** The classifier's answer to sides: ids not joining are dropped, a blank side keeps the fallback, a name in the fight joins it. */
export function sidesFromAnswer(
  creatures: { id: string }[], existing: CombatSide[], answer: { assignments?: { id?: unknown; side?: unknown }[] } | null,
): Record<string, CombatSide> {
  const known = [...existing];
  const out = Object.fromEntries(creatures.map(c => [c.id, existing[0] ?? DEFAULT_ENEMY_SIDE]));
  for (const a of answer?.assignments ?? []) {
    const name = sideText(a.side);
    if (typeof a.id !== 'string' || !(a.id in out) || !name) continue;
    const side = sideNamed(name, known);
    if (!known.some(k => k.id === side.id)) known.push(side);
    out[a.id] = side;
  }
  return out;
}

/**
 * The quick classifier for creatures whose generator didn't name a side (blocks saved before sides
 * existed): groups them by who would fight whom — cooperating creatures share a side, rivals get
 * different ones, and one fighting for the players takes "party". Every different side is hostile
 * to every other. `existing` are sides already in the fight; a newcomer can join one. Returns
 * creature id → side; anyone the model skips gets the first existing side.
 */
export async function assignCombatTeams(
  creatures: EnemyStatBlock[],
  existing: { side: CombatSide; members: string[] }[],
  context: string,
  adapter: StoryProviderAdapter | undefined,
): Promise<Record<string, CombatSide>> {
  const sides = existing.map(e => e.side);
  if (!adapter || !creatures.length || (creatures.length + existing.reduce((n, e) => n + e.members.length, 0)) < 2) return sidesFromAnswer(creatures, sides, null);

  const describe = (c: EnemyStatBlock) => `- ${c.id}: ${c.name}${c.creatureType ? ` (${c.creatureType}${c.role ? `, ${c.role}` : ''})` : ''}`;
  const existingBlock = existing.length
    ? `Sides already in this fight:\n${existing.map(e => `- "${e.side.name}": ${e.members.join(', ')}`).join('\n')}\nA newcomer that belongs with one of these uses that side's exact name.\n\n`
    : '';
  const system = `You decide who fights whom as creatures enter a D&D fight. Give each creature a side name.
Creatures that would cooperate share the SAME side name. Creatures that would attack each other — rival factions, predator and prey, a guard and the thieves it hunts — get DIFFERENT side names. A creature fighting for the players (a freed captive, a guard come to help them) gets the side "party". Most fights are one side against the party; only split when the scene clearly supports it.
Answer as JSON: {"assignments":[{"id":"<creature id>","side":"<short side name, e.g. The Thieves' Guild>"}]}`;
  const user = `${existingBlock}Creatures joining now:\n${creatures.map(describe).join('\n')}\n\nRecent scene:\n${context || '(none)'}`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await adapter.chat(system, [{ role: 'user', content: user }], { name: 'combat_sides', schema: sidesSchema(creatures.map(c => c.id)) });
      return sidesFromAnswer(creatures, sides, JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()));
    } catch (err) {
      if (attempt === 2) logError('session-processor/imagePrompts:assignCombatTeams', err);
    }
  }
  return sidesFromAnswer(creatures, sides, null);
}

export { generateEncounterEnemies } from './encounterEnemies.ts';
export type { ArenaTerrain } from './encounterEnemies.ts';
export { buildDynamicTilesetPrompt, buildCreaturePortraitPrompt, buildPropSpritePrompt, buildIconAtlasPrompt, buildStoryboardBeatsPrompt, buildStoryboardPrompt, buildScenarioStoryboardBeatsPrompt, buildScenarioStoryboardPrompt, buildWorldStoryboardBeatsPrompt, buildWorldStoryboardPrompt } from './artPrompts.ts';
export type { CreaturePortraitEntry, PropSpriteEntry, IconEntry, StoryboardSubject, StoryboardBeat, ScenarioStoryboardSubject, WorldStoryboardSubject } from './artPrompts.ts';
