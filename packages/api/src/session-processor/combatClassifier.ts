// Combat chat, pass one (socketHandlers/chat.ts, the speaker's own turn): a light classifier reads the player's line and says
// what they do with what they have — their weapon, a spell, an item, a class feature — named by id from the fight, so the
// line runs through the same pipeline the dock's buttons and the AI party use, and spends that thing's own cost. Anything
// else ("other": a stunt, the room, a thrown chair, talk) goes to the improvised resolver (imagePrompts.ts) as before.
import type { Character } from 'shared';
import { ABILITY_DEFS, FAVORED_ENEMY_FEATURE, combatFeatures, consumableHealDice, ownedFeatureSpells } from 'shared';
import type { ChatMessage, StoryProviderAdapter } from '@/providers/index.ts';
import type { Encounter } from '@/domain/encounter.ts';
import { PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { partsFor } from '@/combat/bodyParts.ts';
import { weaponFor } from '@/combat/runtime/ai.ts';
import { logError } from '@/logger.ts';

/** What the classifier is told about the fight, by id. */
export interface CombatScene {
  speaker: string;
  weapon: string;
  enemies: { id: string; name: string; parts: string[] }[];
  /** The speaker's side, the speaker excluded — downed ones too (a potion is for them). */
  allies: { id: string; name: string }[];
  spells: string[];
  /** Carried items whose effect the game applies in a fight (it heals): id → name. Anything else — a flask of oil thrown,
   * a scroll — is the improvised resolver's, never just used up (20b once "used" a flask of oil meant for a ghoul). */
  items: Record<string, string>;
  /** Class features with uses left to spend: key → label. */
  features: Record<string, string>;
}

export type CombatCommand = Record<string, string> & { cmd: 'strike' | 'cast' | 'use' | 'feature' | 'other' };

/** At most two things a turn: an action and a bonus action ("I drink my potion and swing at it"). */
export const MAX_COMBAT_COMMANDS = 2;

export function buildCombatScene(encounter: Encounter, char: Character): CombatScene {
  const living = encounter.turnOrder.filter(p => !p.isDead());
  return {
    speaker: char.name,
    weapon: weaponFor(char).name,
    enemies: living.filter(p => p.teamId !== PLAYERS_TEAM_ID && p.creature).map(p => ({
      id: p.id, name: p.name, parts: partsFor(p.creature!.toStatBlock()).map(part => part.name),
    })),
    allies: living.filter(p => p.teamId === PLAYERS_TEAM_ID && p.id !== char.id).map(p => ({ id: p.id, name: p.name })),
    // Features that play out as spells (Divine Spark, Turn Undead) are named and cast like spells.
    spells: [...(char.spells ?? []), ...ownedFeatureSpells(char).map(s => s.name)],
    items: Object.fromEntries((char.inventory ?? []).filter(i => consumableHealDice(i) && i.quantity > 0).map(i => [i.id, i.name])),
    features: Object.fromEntries(combatFeatures(char).map(f => [f.key, f.label])),
  };
}

const RULES = `You read one player's message in a fight, on their turn, and say what they do with what they have.

Commands, one per thing the message does, in the order said — at most ${MAX_COMBAT_COMMANDS}:
  strike   attack an enemy with their own weapon (named below) — at its body, or at one of its listed parts when they aim there
  cast     cast one of their own spells (listed below): on themselves, on a party member, on an enemy, or "area" when it is aimed at a spot or a group rather than one creature
  use      drink, eat or apply one of their own items (listed below), on themselves or on a party member (pouring it down their throat, rubbing it into a wound) — throwing, smashing or lighting an item at an enemy or the room is "other"
  feature  use one of their own class features (listed below)
  other    anything else: a stunt with the room or something in it, a thrown object, a shove or trick, talking, a question, calling on the enemy to give up, or a spell or item they don't have. "other" is always the only command.

Rules:
- Only what the message itself does, never a step they didn't state.
- Only their own weapon, spells, items and features, as listed. Something not listed is "other".
- A part only when the message aims at one; otherwise "body". A part they name in other words is the closest listed part.
- When in doubt: "other".

Answer with one JSON object and nothing else:
{"commands": [ ... ]}
{"cmd": "strike", "target": "<enemy id>", "part": "body" | "<one of its parts>"}
{"cmd": "cast", "spell": "<one of their spells>", "on": "self" | "area" | "<party member or enemy id>", "part": "body" | "<one of the target's parts>"}
{"cmd": "use", "item": "<their item id>", "on": "self" | "<party member id>"}
{"cmd": "feature", "key": "<feature key>", "on": "self" | "<party member or enemy id, for a feature used on someone>"}
{"cmd": "other"}`;

export function combatClassifierPrompt(scene: CombatScene): string {
  const list = (r: Record<string, string>) => Object.entries(r).map(([id, n]) => `${n} [${id}]`).join(', ') || 'none';
  return [
    RULES,
    `${scene.speaker}'s weapon: ${scene.weapon}`,
    `Enemies: ${scene.enemies.map(e => `${e.name} [${e.id}] (parts: body${e.parts.length ? `, ${e.parts.join(', ')}` : ''})`).join('; ') || 'none'}`,
    `Party members: ${scene.allies.map(a => `${a.name} [${a.id}]`).join(', ') || 'none'}`,
    `Spells: ${scene.spells.join(', ') || 'none'}`,
    `Items: ${list(scene.items)}`,
    `Features: ${list(scene.features)}`,
  ].join('\n');
}

/** Every command the model might reach gets a legal slot, ids from the fight only. */
export function combatClassifierSchema(scene: CombatScene) {
  const enemyIds = scene.enemies.map(e => e.id), allyIds = scene.allies.map(a => a.id);
  const parts = ['body', ...new Set(scene.enemies.flatMap(e => e.parts))];
  const variant = (cmd: string, fields: Record<string, string[]>) => Object.values(fields).every(v => v.length)
    ? [{ type: 'object', properties: { cmd: { const: cmd }, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { enum: v }])) }, required: ['cmd', ...Object.keys(fields)], additionalProperties: false }]
    : [];
  return {
    type: 'object',
    properties: {
      commands: { type: 'array', minItems: 1, maxItems: MAX_COMBAT_COMMANDS, items: { anyOf: [
        ...variant('strike', { target: enemyIds, part: parts }),
        ...variant('cast', { spell: scene.spells, on: ['self', 'area', ...allyIds, ...enemyIds], part: parts }),
        ...variant('use', { item: Object.keys(scene.items), on: ['self', ...allyIds] }),
        ...variant('feature', { key: Object.keys(scene.features), on: ['self', ...allyIds, ...enemyIds] }),
        { type: 'object', properties: { cmd: { const: 'other' } }, required: ['cmd'], additionalProperties: false },
      ] } },
    },
    required: ['commands'], additionalProperties: false,
  };
}

/** The answer back to commands, held to the fight: an id that isn't in it, a part the target doesn't have (→ body), or
 * "other" beside anything else makes the whole line "other" — the improvised resolver's. */
export function fromCombatClassifier(scene: CombatScene, answer: { commands?: CombatCommand[] }): CombatCommand[] {
  const other: CombatCommand[] = [{ cmd: 'other' }];
  const commands = (answer.commands ?? []).slice(0, MAX_COMBAT_COMMANDS);
  if (!commands.length || commands.some(c => c.cmd === 'other')) return other;
  const enemy = (id?: string) => scene.enemies.find(e => e.id === id);
  const ally = (id?: string) => id === 'self' || scene.allies.some(a => a.id === id);
  const partOf = (id: string | undefined, part: string | undefined) => (part && enemy(id)?.parts.includes(part) ? part : 'body');
  const out: CombatCommand[] = [];
  for (const c of commands) {
    if (c.cmd === 'strike' && enemy(c.target)) out.push({ cmd: 'strike', target: c.target!, part: partOf(c.target, c.part) });
    else if (c.cmd === 'cast' && scene.spells.includes(c.spell ?? '') && (c.on === 'area' || ally(c.on) || enemy(c.on))) out.push({ cmd: 'cast', spell: c.spell!, on: c.on!, part: partOf(c.on, c.part) });
    else if (c.cmd === 'use' && scene.items[c.item ?? ''] && ally(c.on)) out.push({ cmd: 'use', item: c.item!, on: c.on! });
    else if (c.cmd === 'feature' && scene.features[c.key ?? '']) {
      // Favored Enemy marks an enemy; an ally feature (Lay on Hands) needs who; the rest (Second Wind) are the user's own.
      const needs = c.key === FAVORED_ENEMY_FEATURE ? 'enemy' : ABILITY_DEFS[c.key!]?.target === 'ally' ? 'ally' : undefined;
      if (needs === 'enemy' ? !enemy(c.on) : needs === 'ally' ? !ally(c.on) : false) return other;
      out.push({ cmd: 'feature', key: c.key!, on: needs ? c.on! : 'self' });
    } else return other;
  }
  return out;
}

/** The classifier call. Any failure — a refused or unparseable reply, twice — is "other": the improvised resolver has the line. */
export async function classifyCombatAction(provider: StoryProviderAdapter, scene: CombatScene, recent: string, said: string): Promise<CombatCommand[]> {
  const messages: ChatMessage[] = [{ role: 'user', content: `Recent chat:\n${recent}\n\nThe message to decide — ${scene.speaker}: "${said}"` }];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await provider.chat(combatClassifierPrompt(scene), messages, { name: 'combat_action', schema: combatClassifierSchema(scene) });
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      return fromCombatClassifier(scene, JSON.parse(json) as { commands?: CombatCommand[] });
    } catch (err) {
      if (attempt === 2) logError('combatClassifier:classifyCombatAction', err);
    }
  }
  return [{ cmd: 'other' }];
}
