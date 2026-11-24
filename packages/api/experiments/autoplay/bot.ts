// The bot player's lines (docs/AUTOPLAY-PLAN.md, phases 2–3): the local model reads the recent chat as the player sees
// it (tags stripped) and writes what the character says or does next — out of combat, or one action on its own turn.
import type { Character, ChatPayload } from 'shared';
import { stripDmTags } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { PERSONAS, type PersonaName } from './personas.ts';
import { overlap, wordSet } from './detectors.ts';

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
anyone else, never write the DM's part. Stay in character unless your persona says otherwise.
Never repeat or reword a line you already said (your recent lines are listed). Once a deal or plan is settled, act on it
instead of restating it: do the job, go where it leads, or wait for what you're waiting on ("I keep watch until noon").
Never invent what a notice, letter, sign or document says, or anything else the DM hasn't shown you: read it or ask,
and wait for the DM to tell you. If the scene has stalled, move it: go somewhere, ask about something new, or act.`;

/** Strips what a small model wraps a line in: its own name as a speaker label — bare, bold, or inside a quote that
 * wraps the whole reply ("\"Name: I nod, then say, 'Fine.'\""). */
export function cleanLine(raw: string, name: string): string {
  let line = raw.trim().replace(/^```\w*\n?|\n?```$/g, '').trim();
  const label = new RegExp(`^(["“]?)\\s*(?:\\*\\*)?${name}(?:\\*\\*)?\\s*:\\s*`, 'i');
  const quoted = line.match(label)?.[1];
  line = line.replace(label, '');
  if (quoted) line = line.replace(/["”]\s*$/, '');
  return line.split(/\n{2,}/)[0]!.trim().slice(0, 500);
}

/** The bot's own last lines all ask the same thing (the repeatedReply measure) — it's going round in circles. */
export function stuck(chat: ChatPayload[], name: string, n = 3): boolean {
  const mine = chat.filter(m => m.senderName === name).slice(-n).map(m => wordSet(m.text));
  return mine.length === n && mine.every((w, i) => i === 0 || overlap(w, mine[i - 1]!) >= 0.6);
}

/** One line for the bot. `goal` (a scenario step) steers what it's after; `unstick` says the last approach failed. */
export async function nextLine(llm: StoryProviderAdapter, c: Character, persona: PersonaName, chat: ChatPayload[], goal?: string, unstick = false): Promise<string> {
  const steer = [
    goal ? `Your goal right now: ${goal} Work towards it the way your persona would; once it's done, carry on naturally.` : '',
    unstick ? 'Your last few lines kept asking the same thing and it is not working: drop that approach and try something different.' : '',
  ].filter(Boolean).join('\n');
  const system = `You are a player in a tabletop roleplaying game, playing ${c.name}.\n${sheetOf(c)}\nPersona: ${PERSONAS[persona]}\n${steer ? `${steer}\n` : ''}\n${RULES}`;
  const mine = chat.filter(m => m.senderName === c.name).slice(-4).map(m => `- ${m.text.replace(/\s+/g, ' ').slice(0, 200)}`);
  const recent = mine.length ? `Your last lines (say something new):\n${mine.join('\n')}\n\n` : '';
  const raw = await llm.chat(system, [{ role: 'user', content: `The game so far:\n${transcript(chat)}\n\n${recent}What does ${c.name} say or do next?` }]);
  return cleanLine(raw, c.name) || 'I look around.';
}

export async function combatLine(llm: StoryProviderAdapter, c: Character, persona: PersonaName, chat: ChatPayload[], foes: string[]): Promise<string> {
  const system = `You are a player in a tabletop roleplaying game, playing ${c.name}, and it is your turn in a fight.\n${sheetOf(c)}\nPersona: ${PERSONAS[persona]}\n
Write one sentence: the one thing ${c.name} does this turn — attack a named enemy with a weapon you carry, cast one of your
spells at a named target, move, hide, or help. Use only spells and items on your sheet. No narration of the result.`;
  const raw = await llm.chat(system, [{ role: 'user', content: `The fight so far:\n${transcript(chat, 16)}\n\nEnemies: ${foes.join(', ') || 'unknown'}.\nWhat does ${c.name} do?` }]);
  return cleanLine(raw, c.name) || `I attack ${foes[0] ?? 'the nearest enemy'}.`;
}
