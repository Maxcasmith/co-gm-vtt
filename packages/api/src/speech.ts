import type { ChatPayload, Character, Dungeon } from 'shared';
import { characterLanguages, defaultLanguages, scramble, sharedLanguage } from 'shared';
import { npcLanguages } from './npcLanguages.ts';
import { listCharacters } from './storage.ts';
import type { ChatAudience } from './partyGroups.ts';
import { getPartyGroups } from './partyGroups.ts';
import { io, playerSocketIds, dungeonOf, type Audience } from './state.ts';
import type { GroupColor } from 'shared';
import { trackOf } from 'shared';

/**
 * Who understands an NPC (shared rules/languages.ts). A speaker uses Common with a listener who knows it, else the first
 * tongue they share; with none shared, the listener sees the speaker's words in its own tongue — scrambled, quoted lines
 * only, the narration around them left as written. The narrator is told (languageNote) when nobody in the group shares
 * one, so the NPC can't follow them either.
 */

/** A speaker's languages: a dungeon creature's stat block (or what its type and people would speak), else the world NPC's. */
export async function speakerLanguages(cid: string, name: string, dungeon?: Dungeon): Promise<string[]> {
  const creature = dungeon?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === name.toLowerCase())?.statBlock;
  if (creature) return creature.languages ?? defaultLanguages({ species: creature.species, creatureType: creature.creatureType, int: creature.stats?.int, templateKey: creature.templateKey });
  return npcLanguages(cid, name);
}

/** The narrator's note when nobody in the group shares a language with `speaker` — undefined when someone does. */
export function languageNote(speaker: string, spoken: readonly string[], listeners: Character[]): string | undefined {
  if (!listeners.length || listeners.some(c => sharedLanguage(spoken, characterLanguages(c)))) return undefined;
  return spoken.length
    ? `${speaker} speaks only ${spoken.join(', ')} — no one here shares a language with them: they understand none of the words said to them.`
    : `${speaker} has no language anyone here can share.`;
}

const QUOTED = /“[^”]*”|"[^"]*"/g;

/** What one listener sees of `text` said by someone with `spoken` languages: plain with the shared language's name, or the quoted lines scrambled. */
export function speechFor(text: string, spoken: readonly string[], listener: Character): { text: string; language?: string } {
  if (!spoken.length) return { text };
  const shared = sharedLanguage(spoken, characterLanguages(listener));
  if (shared) return shared === 'Common' ? { text } : { text, language: shared };
  const tongue = spoken.find(l => l !== 'Common') ?? spoken[0]!;
  return { text: text.replace(QUOTED, q => scramble(q, tongue)) };
}

/** The narrator's Languages note for the group (`audience`) talking with `npc` — undefined when someone shares a tongue. */
export async function groupLanguageNote(cid: string, npc: string, audience: ChatAudience, dungeon?: Dungeon): Promise<string | undefined> {
  const listeners = (await listCharacters(cid)).filter(c => audience === 'all' || audience.includes(c.name));
  return languageNote(npc, await speakerLanguages(cid, npc, dungeon), listeners);
}

/**
 * Sends a line someone says to each listener as they understand it (speechFor): to every connected character on
 * `tracks` (null: everyone) its own copy when there's a speaker; to the whole audience, unchanged, when there isn't.
 */
export async function sendSpeech(
  cid: string, tracks: GroupColor[] | null, speaker: string | undefined, text: string, everyone: Audience,
  send: (to: Audience, view: { text: string; language?: string }) => void,
): Promise<void> {
  if (!speaker) { send(everyone, { text }); return; }
  const [groups, chars] = await Promise.all([getPartyGroups(cid), listCharacters(cid)]);
  const listeners = chars.filter(c => !tracks || tracks.includes(trackOf(groups, c.name)));
  const spoken = await speakerLanguages(cid, speaker, listeners[0] ? dungeonOf(cid, listeners[0].name) : undefined);
  for (const c of listeners) {
    const sid = playerSocketIds.get(c.id);
    if (sid) send(io.to(sid), speechFor(text, spoken, c));
  }
}

/** Chat history as `character` heard it: each NPC's line (ChatPayload.speaker) rendered for them, the rest untouched. */
export async function historyAsHeard(cid: string, character: Character, history: ChatPayload[]): Promise<ChatPayload[]> {
  const spoken = new Map<string, string[]>();
  const dungeon = dungeonOf(cid, character.name);
  const out: ChatPayload[] = [];
  for (const m of history) {
    if (!m.speaker) { out.push(m); continue; }
    if (!spoken.has(m.speaker)) spoken.set(m.speaker, await speakerLanguages(cid, m.speaker, dungeon));
    const view = speechFor(m.text, spoken.get(m.speaker)!, character);
    out.push({ ...m, text: view.text, ...(view.language ? { language: view.language } : {}) });
  }
  return out;
}
