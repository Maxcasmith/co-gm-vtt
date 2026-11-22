// The bot player's lines (docs/AUTOPLAY-PLAN.md, phases 2–3): the local model reads the recent chat as the player sees
// it (tags stripped) and writes what the character says or does next — out of combat, or one action on its own turn.
import type { Character, ChatPayload } from 'shared';
import { stripDmTags } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { PERSONAS, type PersonaName } from './personas.ts';

/** The chat as a player reads it: senders and text, DM tags gone, the runner's own notes left out. */
export function transcript(chat: ChatPayload[], last = 24): string {
  return chat.slice(-last).map(m => `${m.senderName.replace(/ \(Virtual DM\)$/, '')}: ${stripDmTags(m.text).trim()}`).filter(l => !/:\s*$/.test(l)).join('\n');
}

export function sheetOf(c: Character): string {
  const items = (c.inventory ?? []).map(i => (i as { name?: string }).name).filter(Boolean).slice(0, 12);
  return [
    `${c.name}: level ${c.level ?? 1} ${c.species} ${c.class}, ${c.background} background.`,
    `HP ${c.currentHp ?? '?'}/${c.maxHp ?? '?'}. Str ${c.stats.str} Dex ${c.stats.dex} Con ${c.stats.con} Int ${c.stats.int} Wis ${c.stats.wis} Cha ${c.stats.cha}.`,
    c.skillProficiencies?.length ? `Skills: ${c.skillProficiencies.join(', ')}.` : '',
    c.spells?.length ? `Spells: ${c.spells.join(', ')}.` : '',
    items.length ? `Carrying: ${items.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}

const RULES = `Write only what your character says or does next: one to three sentences, as a player types at the table —
speech in quotes, actions in plain words ("I search the desk"). Never narrate what happens as a result, never speak for
anyone else, never write the DM's part. Stay in character unless your persona says otherwise. Do not repeat a line you
already said. If the scene has stalled, move it: go somewhere, ask about something new, or act.`;

/** Strips what a small model wraps a line in: its own name as a speaker label, surrounding quotes on the whole reply. */
export function cleanLine(raw: string, name: string): string {
  let line = raw.trim().replace(/^```\w*\n?|\n?```$/g, '').trim();
  line = line.replace(new RegExp(`^(?:\\*\\*)?${name}(?:\\*\\*)?\\s*:\\s*`, 'i'), '');
  return line.split(/\n{2,}/)[0]!.trim().slice(0, 500);
}

export async function nextLine(llm: StoryProviderAdapter, c: Character, persona: PersonaName, chat: ChatPayload[]): Promise<string> {
  const system = `You are a player in a tabletop roleplaying game, playing ${c.name}.\n${sheetOf(c)}\nPersona: ${PERSONAS[persona]}\n\n${RULES}`;
  const raw = await llm.chat(system, [{ role: 'user', content: `The game so far:\n${transcript(chat)}\n\nWhat does ${c.name} say or do next?` }]);
  return cleanLine(raw, c.name) || 'I look around.';
}

export async function combatLine(llm: StoryProviderAdapter, c: Character, persona: PersonaName, chat: ChatPayload[], foes: string[]): Promise<string> {
  const system = `You are a player in a tabletop roleplaying game, playing ${c.name}, and it is your turn in a fight.\n${sheetOf(c)}\nPersona: ${PERSONAS[persona]}\n
Write one sentence: the one thing ${c.name} does this turn — attack a named enemy with a weapon you carry, cast one of your
spells at a named target, move, hide, or help. Use only spells and items on your sheet. No narration of the result.`;
  const raw = await llm.chat(system, [{ role: 'user', content: `The fight so far:\n${transcript(chat, 16)}\n\nEnemies: ${foes.join(', ') || 'unknown'}.\nWhat does ${c.name} do?` }]);
  return cleanLine(raw, c.name) || `I attack ${foes[0] ?? 'the nearest enemy'}.`;
}
