// An omen about a plan (2024 Augury): the caster names a course of action they mean to take within 30 minutes, and the DM
// answers Weal, Woe, Weal and woe, or Indifference. The engine keeps the rules — a cast after the first before a Long Rest
// has a cumulative 25% chance of no answer (Character.spellCastsSinceLongRest, emptied by applyLongRest) — and the DM model
// picks the omen from what is really on the map (describeDungeonGroundTruth), returned as JSON and checked against the four.
// A reply that isn't one of them is "no answer", never a guessed omen.
import type { Spell } from 'shared';
import { getConfig, getCharacter, updateCharacter } from '@/storage.ts';
import { dungeonOf } from '@/state.ts';
import { describeDungeonGroundTruth } from '@/dungeon/index.ts';
import { getFeatureProvider, getFeatureProviderOr } from '@/providers/index.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';
import { postChat } from '@/partyGroups.ts';
import { logError } from '@/logger.ts';

export const OMENS = ['Weal', 'Woe', 'Weal and woe', 'Indifference'] as const;
export type Omen = (typeof OMENS)[number];
const MEANS: Record<Omen, string> = { Weal: 'good results', Woe: 'bad results', 'Weal and woe': 'good and bad results', Indifference: 'results neither good nor bad' };

/** The omen in a model's reply, or null when it isn't one of the four. */
export function readOmen(raw: string): Omen | null {
  try {
    const omen = parseLlmJson<{ omen?: unknown }>(raw).omen;
    return OMENS.find(o => typeof omen === 'string' && o.toLowerCase() === omen.trim().toLowerCase()) ?? null;
  } catch { return null; }
}

/** The DM's question: general — it judges any plan against whatever the facts are. */
export function omenPrompt(plan: string, facts: string): { system: string; user: string } {
  return {
    system: [
      'You are the Dungeon Master answering the Augury spell. A character names a course of action they plan to take within the next 30 minutes.',
      'Judge how that plan would turn out over those 30 minutes from the facts you are given — they include things the party has not found yet.',
      'Answer with exactly one omen: "Weal" (good results), "Woe" (bad results), "Weal and woe" (both good and bad results), or "Indifference" (neither good nor bad).',
      'Judge the plan as stated; the omen does not account for later changes such as other spells. If the facts say nothing either way, the answer is "Indifference".',
      'Reply with JSON only: {"omen": "<one of the four>", "reason": "<one short sentence, for the DM only>"}.',
    ].join('\n'),
    user: `Facts:\n${facts || 'No map: the party is not in a mapped place.'}\n\nThe plan: ${plan}`,
  };
}

const SCHEMA = { name: 'augury', schema: { type: 'object', properties: { omen: { type: 'string', enum: [...OMENS] }, reason: { type: 'string' } }, required: ['omen', 'reason'], additionalProperties: false } };

/** Why a spell that asks a question (`asks`: Augury's plan, Locate Object's kind) can't be cast: it wasn't answered. */
export function askedBlocker(spell: Spell, question: string | undefined): string | undefined {
  if (spell.combat?.asks && !question?.trim()) return `${spell.name} needs an answer first: ${spell.combat.asks}`;
  const max = spell.combat?.asksMaxWords;
  return max && (question ?? '').trim().split(/\s+/).length > max ? `${spell.name} carries ${max} words or fewer.` : undefined;
}

/** Casts the omen (the cost already paid): the no-answer chance, then the DM's omen, told to the caster's chat. */
export async function castOmen(cid: string, casterId: string, casterName: string, spell: Spell, question: string): Promise<Omen | null> {
  const char = await getCharacter(cid, casterId);
  const before = char?.spellCastsSinceLongRest?.[spell.name] ?? 0;
  await updateCharacter(cid, casterId, c => ({ ...c, spellCastsSinceLongRest: { ...c.spellCastsSinceLongRest, [spell.name]: before + 1 } }));
  const say = (text: string) => postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
  if (before > 0 && Math.random() < 0.25 * before) { await say(`${casterName} casts ${spell.name} about "${question}" — no answer comes.`); return null; }
  const dungeon = dungeonOf(cid, casterName);
  const { system, user } = omenPrompt(question, dungeon ? describeDungeonGroundTruth(dungeon, dungeon.positions ?? {}) : '');
  let omen: Omen | null = null;
  try {
    const config = await getConfig();
    const adapter = getFeatureProviderOr(config, 'improvisedResolution', getFeatureProvider(config, 'dmChatResponse', 'improvisedActions'));
    omen = readOmen(await adapter.chat(system, [{ role: 'user', content: user }], SCHEMA));
  } catch (err) { logError('augury', err); }
  await say(omen ? `${casterName} casts ${spell.name} about "${question}" — the omen: **${omen}** (${MEANS[omen]}).` : `${casterName} casts ${spell.name} about "${question}" — the signs are unclear; no answer comes.`);
  return omen;
}
