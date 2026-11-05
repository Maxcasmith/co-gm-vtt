import type { Character } from 'shared';
import { stripDmTags } from 'shared';
import { getConfig } from './storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from './providers/index.ts';
import { readChatContext } from './partyGroups.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { logError } from './logger.ts';

/** The base DC table (Max, 2026-11-05). Every roll is against one of these, then the situation's terms (light). */
export const DC_TIERS = { easy: 8, medium: 13, hard: 18, extreme: 23 } as const;
export type Difficulty = keyof typeof DC_TIERS;
const TIERS = Object.keys(DC_TIERS) as Difficulty[];

/** A tier word ("hard") as its DC, or a number the model wrote anyway as its nearest tier's. */
export function tierDc(word: string): number | undefined {
  const w = word.trim().toLowerCase();
  if ((TIERS as string[]).includes(w)) return DC_TIERS[w as Difficulty];
  const n = Number(w);
  if (!Number.isFinite(n) || w === '') return undefined;
  const nearest = TIERS.reduce((best, t) => (Math.abs(DC_TIERS[t] - n) < Math.abs(DC_TIERS[best] - n) ? t : best), 'medium' as Difficulty);
  console.warn(`[dc] a roll tag set DC ${n} instead of a difficulty — read as ${nearest} (${DC_TIERS[nearest]})`);
  return DC_TIERS[nearest];
}

const SCHEMA = { type: 'object', additionalProperties: false, required: ['difficulty'], properties: { difficulty: { enum: TIERS } } };

/**
 * The backstop for a roll that reached the dice with no DC (no tag set one, nothing in the game settles it): one cheap
 * classifier call reads what the player is attempting from the recent chat and picks its difficulty. Falls back to
 * medium. `what` names the roll ("Athletics check", "Wisdom save").
 */
export async function inferDc(cid: string, char: Pick<Character, 'name'>, what: string): Promise<number> {
  let tier: Difficulty = 'medium';
  try {
    const config = await getConfig();
    const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
    const chat = (await readChatContext(cid, [char.name])).slice(-10).map(m => `${m.senderName}: ${stripDmTags(m.text)}`).join('\n');
    const raw = parseLlmJson<{ difficulty?: unknown }>(await provider.chat(`In a tabletop RPG, ${char.name} is about to make a ${what}. From the chat, judge how hard what they are attempting is, for an ordinary person with no special talent. You never decide whether it works.
Answer with one JSON object: {"difficulty": "easy|medium|hard|extreme"}
- easy: most people manage it most of the time.
- medium: a fair chance either way.
- hard: most people fail without real skill.
- extreme: only the very best stand a chance.
Judge the task itself, not how well the player described it.`, [{ role: 'user', content: chat || '(no chat)' }], { name: 'roll_difficulty', schema: SCHEMA }));
    tier = TIERS.find(t => t === raw?.difficulty) ?? 'medium';
  } catch (err) {
    logError('inferDifficulty', err);
  }
  console.warn(`[dc] ${char.name}'s ${what} had no DC — inferred ${tier} (${DC_TIERS[tier]})`);
  return DC_TIERS[tier];
}
