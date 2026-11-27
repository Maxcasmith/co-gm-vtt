// `npx tsx src/narrator.selfcheck.ts` from packages/shared — the game-narrator voice rule (narrator.ts).
import type { AiWorkflow, CustomProvider } from "./types/config.ts";
import { characterVoiceOptions, lineVoiceName, narratorVoiceOptions, narratorWorkflow, speechSegments } from "./narrator.ts";

const openai: AiWorkflow = { id: "n", name: "Narration", type: "audio", enabled: true, features: ["dmNarration", "combatVoice"], voices: [{ provider: "openai", model: "gpt-4o-mini-tts", voice: "cedar" }] };
const other: AiWorkflow = { id: "s", name: "Story", type: "audio", enabled: true, features: ["storyboardVoice"], voices: [{ provider: "openai", model: "gpt-4o-mini-tts", voice: "nova" }] };
const tts: CustomProvider = { id: "k", name: "Kokoro", type: "audio", host: "http://x", endpoint: "/tts", textAttribute: "t", voiceAttribute: "v", voices: ["bella", "adam"], params: [] };
const wf = [openai, other];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const assert = {
  equal: (a: unknown, b: unknown, m = "") => { if (a !== b) throw new Error(`${m}: ${String(a)} !== ${String(b)}`); },
  deepEqual: (a: unknown, b: unknown, m = "") => { if (!same(a, b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); },
  ok: (v: unknown, m = "") => { if (!v) throw new Error(m || "expected truthy"); },
};

assert.equal(narratorWorkflow(wf)?.id, "n");
assert.equal(narratorWorkflow([{ ...openai, enabled: false }]), undefined, "disabled narration is no narrator");
assert.ok(narratorVoiceOptions(wf, []).includes("onyx"));
assert.deepEqual(narratorVoiceOptions([{ ...openai, voices: [{ provider: "customProvider", providerId: "k", voice: "bella" }] } as AiWorkflow], [tts]), ["bella", "adam"]);
assert.deepEqual(narratorVoiceOptions([{ ...openai, voices: [{ provider: "browser" }] } as AiWorkflow], []), [], "browser speech has no names");

assert.equal(lineVoiceName("dmNarration", undefined, undefined, wf, []), undefined, "global narrator = the workflow's own voice");
assert.equal(lineVoiceName("dmNarration", undefined, "onyx", wf, []), "onyx", "game narrator replaces it");
assert.equal(lineVoiceName("combatVoice", undefined, "onyx", wf, []), "onyx", "for every feature of the narrator's workflow");
assert.equal(lineVoiceName("storyboardVoice", undefined, "onyx", wf, []), undefined, "another workflow keeps its voice");
assert.equal(lineVoiceName("dmNarration", "ash", "onyx", wf, []), "ash", "an NPC's own voice wins");
assert.equal(lineVoiceName("dmNarration", undefined, "bella", wf, []), undefined, "a name the provider doesn't list falls back to global");
assert.deepEqual(speechSegments('She leans in. "Three silver," she says, “and not a copper less.”'),
  [{ text: "She leans in.", quoted: false }, { text: "Three silver,", quoted: true }, { text: "she says,", quoted: false }, { text: "and not a copper less.", quoted: true }]);
assert.deepEqual(speechSegments('"Hello."'), [{ text: "Hello.", quoted: true }], "all dialogue");
assert.deepEqual(speechSegments("The door creaks open."), [{ text: "The door creaks open.", quoted: false }], "no dialogue");
assert.deepEqual(speechSegments('He mutters "never mind'), [{ text: 'He mutters "never mind', quoted: false }], "unclosed quote stays narration");
// Character creation's voice picker: the gender's list, both for Other or none yet, nothing for browser speech.
const listed = { ...openai, npcVoices: { male: ["onyx", "ash"], female: ["nova", "onyx"] } } as AiWorkflow;
assert.deepEqual(characterVoiceOptions([listed], "Male"), ["onyx", "ash"]);
assert.deepEqual(characterVoiceOptions([listed], "Female"), ["nova", "onyx"]);
assert.deepEqual(characterVoiceOptions([listed], "Other"), ["onyx", "ash", "nova"], "Other gets both lists, once each");
assert.deepEqual(characterVoiceOptions([listed], undefined), ["onyx", "ash", "nova"]);
assert.deepEqual(characterVoiceOptions([{ ...listed, voices: [{ provider: "browser" }] } as AiWorkflow], "Male"), [], "browser speech has no names");
assert.deepEqual(characterVoiceOptions([openai], "Male"), [], "no lists, no picker");
console.log("narrator selfcheck ok");
