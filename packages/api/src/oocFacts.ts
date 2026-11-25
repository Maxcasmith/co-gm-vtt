import { stripDmTags } from 'shared';
import type { TagEffect } from './tag-processor.ts';

const TITLES = new Set(['captain', 'reeve', 'lord', 'lady', 'sir', 'dame', 'mother', 'father', 'brother', 'sister', 'master', 'mistress', 'commander', 'factor', 'count', 'countess', 'watchkeeper', 'old', 'young']);

/** The words a person goes by in a line: their full name, given name and family name — never a title. */
function names(person: string): string[] {
  const parts = person.split(/\s+/).filter(w => w.length >= 3 && /^[A-Z]/.test(w) && !TITLES.has(w.toLowerCase()));
  return [person, ...new Set([parts[0], parts.at(-1)].filter((w): w is string => !!w))];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const named = (text: string, person: string) => names(person).some(n => new RegExp(`\\b${escape(n)}\\b`, 'i').test(text));

/** Backup for an out-of-character answer that settles something about a person the player asked about: written onto
 * them as an NPC_BUILD, or the next reply says the other thing again (veyr-c3 2026-11-24: Coll "serves under Pell",
 * corrected out of character, nothing kept; gpt-oss-20b skipped the prompt's rule 0/10, experiments/narrator-facts).
 * `people` are the ones in the scene; one the DM tagged itself is left alone. */
export function oocFacts(said: string, reply: string, people: string[], effects: TagEffect[]): TagEffect[] {
  const text = stripDmTags(reply).trim();
  const m = text.match(/^\(\s*out of character\s*[:—-]\s*([\s\S]+?)\)?\s*$/i);
  if (!m) return [];
  const answer = m[1]!.replace(/\)\s*$/, '').trim();
  const tagged = new Set(effects.flatMap(e => e.type === 'npc_build' ? [e.npcName.toLowerCase()] : []));
  return people.filter(p => !tagged.has(p.toLowerCase()) && named(said, p) && named(answer, p)).sort()
    .map(npcName => ({ type: 'npc_build' as const, npcName, detail: `Settled out of character: ${answer}` }));
}

/** Asking where someone is, or whether they stand by someone or something. */
const WHERE = /\bwhere(?:'s| is| are| does| did)\b|\b(?:is|are|was|were|isn't|aren't|wasn't|weren't)\s+(?:\w+\s+){0,4}(?:next to|beside|near|by|with|at|over by|right next to|close to|standing)\b/i;

/** Backup for a "where is…?" answered with no state tag: the sentences of the answer naming each one asked about are
 * their NPC_STATE — else the next reply places them somewhere else (veyr-c3 2026-11-24: Edrin "by the wagon", then "at
 * the weighing table", one reply apart; gpt-oss-20b skipped the prompt's rule 0/9, experiments/narrator-facts). */
export function whereFacts(said: string, reply: string, people: string[], effects: TagEffect[]): TagEffect[] {
  if (!WHERE.test(said) || effects.some(e => e.type === 'scene_state' || e.type === 'npc_state')) return [];
  const sentences = stripDmTags(reply).replace(/^\(\s*out of character\s*[:—-]\s*/i, '').replace(/\)\s*$/, '').match(/[^.!?]+[.!?]+/g) ?? [];
  return people.filter(p => named(said, p)).sort().flatMap(npcName => {
    const state = sentences.filter(s => named(s, npcName)).map(s => s.trim()).join(' ');
    return state ? [{ type: 'npc_state' as const, npcName, state }] : [];
  });
}
