// A game's narrator (Game settings → Narrator): the voice of the audio workflow that reads DM narration is the global
// narrator; a game can swap in another voice of the same provider (HouseRules.narratorVoice) for everything that
// workflow speaks. Shared so the client plays it, Game settings lists it and the API's TTS route accepts it alike.
import type { AiWorkflow, AudioFeature, AudioWorkflow, CustomProvider } from "./types/config.ts";
import { OPENAI_TTS_VOICES } from "./types/config.ts";

/** The enabled audio workflow reading DM narration — the global narrator — or undefined when narration is off. */
export function narratorWorkflow(workflows: AiWorkflow[]): AudioWorkflow | undefined {
  return workflows.find((w): w is AudioWorkflow => w.type === "audio" && w.enabled && w.features.includes("dmNarration") && !!w.voices[0]);
}

/** The voices a character of `gender` can pick in character creation: the narration workflow's Masculine or Feminine
 * list, both for Other (or no gender yet). Empty when narration is off, reads with browser speech, or has no lists. */
export function characterVoiceOptions(workflows: AiWorkflow[], gender: string | undefined): string[] {
  const w = narratorWorkflow(workflows);
  if (!w || w.voices[0]?.provider === "browser") return []; // browser speech has no voice names
  const lists = w.npcVoices;
  const male = lists?.male.filter(v => v.trim()) ?? [], female = lists?.female.filter(v => v.trim()) ?? [];
  return gender === "Male" ? male : gender === "Female" ? female : [...new Set([...male, ...female])];
}

/** The voice names a game can pick as its narrator: the narrator's provider's voices. Browser speech and an inline
 * custom voice have no list to pick from, so none. */
export function narratorVoiceOptions(workflows: AiWorkflow[], providers: CustomProvider[]): string[] {
  const voice = narratorWorkflow(workflows)?.voices[0];
  if (voice?.provider === "openai") return [...OPENAI_TTS_VOICES];
  if (voice?.provider === "customProvider") {
    const p = providers.find(c => c.id === voice.providerId);
    return p?.type === "audio" ? p.voices : [];
  }
  return [];
}

/** The voice name a line of `feature` is read in, or undefined for the workflow's own voice. An NPC's own voice wins;
 * then the game's narrator, for the narrator workflow's features, while its provider still lists that name. */
export function lineVoiceName(
  feature: AudioFeature,
  npcVoice: string | undefined,
  gameNarrator: string | undefined,
  workflows: AiWorkflow[],
  providers: CustomProvider[],
): string | undefined {
  if (npcVoice) return npcVoice;
  if (!gameNarrator || !narratorWorkflow(workflows)?.features.includes(feature)) return undefined;
  return narratorVoiceOptions(workflows, providers).includes(gameNarrator) ? gameNarrator : undefined;
}

/** A line cut into what's said aloud ("…" or “…”) and the narration around it, in order. Pieces with nothing to say
 * (a bare "," between two quotes) are dropped; an unclosed quote stays narration. */
export function speechSegments(text: string): { text: string; quoted: boolean }[] {
  const out: { text: string; quoted: boolean }[] = [];
  const push = (t: string, quoted: boolean) => { if (/[\p{L}\p{N}]/u.test(t)) out.push({ text: t.trim(), quoted }); };
  let at = 0;
  for (const m of text.matchAll(/["“]([^"”]*)["”]/g)) {
    push(text.slice(at, m.index), false);
    push(m[1]!, true);
    at = m.index + m[0].length;
  }
  push(text.slice(at), false);
  return out;
}
