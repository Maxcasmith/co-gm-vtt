import type { AiWorkflow, AudioFeature, CustomProvider, GmState, VoiceTier } from 'shared';
import { aiAllowed, lineVoiceName, narratorWorkflow, speechSegments } from 'shared';
import { API } from './characterSheet/helpers.tsx';
import { adminTokenHeader } from './adminAuth.ts';

interface State {
  /** Each audio feature's voice, from the enabled audio workflow that owns it. Missing = silent. */
  voices: Partial<Record<AudioFeature, VoiceTier>>;
  /** One queue for every feature, so a combat line never talks over the DM. */
  queue: { text: string; feature: AudioFeature; npcVoice: string | undefined; lineVoice: string | undefined; done: () => void }[];
  playing: boolean;
  /** The line being spoken right now, and how to cut it off. */
  current: { feature: AudioFeature; text: string; stop: () => void } | null;
  /** While set, only this feature's lines play; everything else waits its turn (a storyboard holding the screen). */
  exclusive: AudioFeature | null;
  /** The saved workflows and providers, to tell which lines the game's narrator reads (shared narrator.ts). */
  workflows: AiWorkflow[];
  providers: CustomProvider[];
  /** This game's narrator voice name (HouseRules.narratorVoice); undefined = the global narrator. */
  gameNarrator: string | undefined;
  /** A co-GM game's AI settings (gm:state): a voice whose section or area is off isn't read aloud. Null: full AI. */
  gm: GmState | null;
}

const state: State = { voices: {}, queue: [], playing: false, current: null, exclusive: null, workflows: [], providers: [], gameNarrator: undefined, gm: null };

export function initNarration(workflows: AiWorkflow[], providers: CustomProvider[]): void {
  state.workflows = workflows;
  state.providers = providers;
  state.voices = {};
  for (const w of workflows) {
    if (w.type !== 'audio' || !w.enabled || !w.voices[0]) continue;
    for (const f of w.features) state.voices[f] = w.voices[0];
  }
}

/** Reads the narrator's lines in this game's own narrator voice (Game settings → Narrator); undefined = the global one. */
export function setGameNarrator(voiceName: string | undefined): void {
  state.gameNarrator = voiceName;
}

/** A co-GM game's AI settings: the voices switched off are silent until they're back on. */
export function setGameVoices(gm: GmState | null): void {
  state.gm = gm;
}

/** Whether an enabled audio workflow owns `feature` (and the game allows voices) — nothing is spoken for it otherwise. */
export const hasVoice = (feature: AudioFeature) => (!state.gm || aiAllowed({ mode: 'co-gm', gm: state.gm }, feature)) && !!state.voices[feature];

/** A line the DM wrote — "<NPC> (Virtual DM)" is still the DM. */
export const isDmLine = (senderName: string) => senderName === 'Virtual DM' || senderName.endsWith('(Virtual DM)');

/** The voice a chat line is read in: its own, or the DM's for a DM line. */
export function voiceFor(msg: { senderName: string; voiceAs?: AudioFeature | undefined }): AudioFeature | undefined {
  return msg.voiceAs ?? (isDmLine(msg.senderName) ? 'dmNarration' : undefined);
}

/** Queues `text`; resolves once it has been spoken, cut off or dropped (immediately if `feature` has no voice).
 * `npcVoice` (ChatPayload.npcVoice) reads its quoted words in that NPC's voice; `lineVoice` reads the whole line in
 * that voice name (a character's own, for their storyboard). */
export function narrate(text: string, feature: AudioFeature, npcVoice?: string, lineVoice?: string): Promise<void> {
  if (!hasVoice(feature)) return Promise.resolve();
  return new Promise(done => {
    state.queue.push({ text, feature, npcVoice, lineVoice, done });
    if (!state.playing) void drain();
  });
}

/** Drops `feature`'s queued lines and cuts off its line if one is speaking — e.g. a skipped storyboard. */
export function stopNarration(feature: AudioFeature): void {
  for (const l of state.queue) if (l.feature === feature) l.done();
  state.queue = state.queue.filter(l => l.feature !== feature);
  if (state.current?.feature === feature) state.current.stop();
}

/** Drops one line, queued or speaking, and nothing else — a page read aloud, closed (documents/DocumentReader.tsx). */
export function stopLine(text: string): void {
  for (const l of state.queue) if (l.text === text) l.done();
  state.queue = state.queue.filter(l => l.text !== text);
  if (state.current?.text === text) state.current.stop();
}

/** Lets only `feature` speak until called again with null — other lines stay queued, then play in order. */
export function holdNarrationFor(feature: AudioFeature | null): void {
  state.exclusive = feature;
  if (!state.playing) void drain();
}

/** Plays `text` in voice `name` of the narration workflow's provider — character creation's voice preview. Anyone may:
 * the API only takes a name its lists hold (routes/narration.ts). */
export function sampleVoice(workflows: AiWorkflow[], name: string, text: string): Promise<void> {
  const voice = narratorWorkflow(workflows)?.voices[0];
  return voice ? playText(text, withVoiceName(voice, name), 'dmNarration') : Promise.resolve();
}

/** `adminToken` is only used by custom voices, whose host the API only fetches for the admin. */
export async function previewVoice(voice: VoiceTier, adminToken: string): Promise<void> {
  const name = voice.provider === 'openai' || voice.provider === 'customProvider' ? voice.voice : voice.provider === 'custom' ? voice.voiceName : 'your browser';
  const text = `Hi, I'm ${name}, I will be your narrator today.`;
  if (voice.provider !== 'custom' && voice.provider !== 'customProvider') { await playText(text, voice, 'dmNarration'); return; }
  const r = await fetch(`${API}/api/narration/tts/custom/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) },
    body: JSON.stringify({ text, voice }),
  }).catch(() => null);
  if (!r?.ok) return;
  const url = URL.createObjectURL(await r.blob());
  await playUrl(url);
  URL.revokeObjectURL(url);
}

async function drain(): Promise<void> {
  const i = state.queue.findIndex(l => !state.exclusive || l.feature === state.exclusive);
  if (i < 0) { state.playing = false; return; }
  const [line] = state.queue.splice(i, 1);
  state.playing = true;
  const voice = state.voices[line.feature];
  if (voice) {
    // A line the DM spoke as an NPC: their quoted words in their voice, the narration around them in the narrator's.
    // A line's own voice (a character's) is a name on the narration workflow's lists: only that workflow can read it.
    const own = line.lineVoice && narratorWorkflow(state.workflows)?.features.includes(line.feature) ? line.lineVoice : undefined;
    const narrator = withVoiceName(voice, own ?? lineVoiceName(line.feature, undefined, state.gameNarrator, state.workflows, state.providers));
    const parts = line.npcVoice && voice.provider !== 'browser'
      ? speechSegments(line.text).map(p => ({ text: p.text, voice: p.quoted ? withVoiceName(voice, line.npcVoice) : narrator }))
      : [{ text: line.text, voice: narrator }];
    await playParts(parts, line.feature, stop => { state.current = { feature: line.feature, text: line.text, stop }; });
  }
  state.current = null;
  line.done();
  void drain();
}

type OnStart = (stop: () => void) => void;

/** The feature's voice with its name swapped (an NPC's, or the game's narrator); browser speech has no names, so it stays as is. */
function withVoiceName(voice: VoiceTier, name: string | undefined): VoiceTier {
  if (!name || voice.provider === 'browser') return voice;
  return voice.provider === 'custom' ? { ...voice, voiceName: name } : { ...voice, voice: name };
}

function playText(text: string, voice: VoiceTier, feature: AudioFeature, onStart?: OnStart): Promise<void> {
  if (voice.provider === 'browser') return playBrowser(text, onStart);
  return playAudio(new Audio(ttsUrl(text, voice, feature)), onStart);
}

function ttsUrl(text: string, voice: Exclude<VoiceTier, { provider: 'browser' }>, feature: AudioFeature): string {
  // The API looks the custom host up from saved config by feature, so only the text travels; it only takes a voice name
  // the config allows — an NPC voice, or the game's narrator (routes/narration.ts).
  if (voice.provider === 'custom' || voice.provider === 'customProvider') {
    const name = voice.provider === 'custom' ? voice.voiceName : voice.voice;
    return `${API}/api/narration/tts/custom?${new URLSearchParams({ text, feature, voice: name })}`;
  }
  return `${API}/api/narration/tts?${new URLSearchParams({ text, voice: voice.voice })}`;
}

/** Several voices in one line, back to back. Every part's audio is fetched at once, so the next is ready the moment
 * the last ends; stopping cuts the whole line. */
async function playParts(parts: { text: string; voice: VoiceTier }[], feature: AudioFeature, onStart: OnStart): Promise<void> {
  const [first] = parts;
  if (!first) return;
  if (parts.length === 1 || first.voice.provider === 'browser') { await playText(first.text, first.voice, feature, onStart); return; }
  const audios = parts.map(p => {
    const audio = new Audio(ttsUrl(p.text, p.voice as Exclude<VoiceTier, { provider: 'browser' }>, feature));
    audio.preload = 'auto';
    return audio;
  });
  let stopped = false;
  let stopCurrent = () => {};
  onStart(() => { stopped = true; stopCurrent(); for (const a of audios) a.removeAttribute('src'); });
  for (const audio of audios) {
    if (stopped) break;
    await playAudio(audio, stop => { stopCurrent = stop; });
  }
}

function playBrowser(text: string, onStart?: OnStart): Promise<void> {
  return new Promise(resolve => {
    const utt = new SpeechSynthesisUtterance(text);
    utt.onend = () => resolve();
    utt.onerror = () => resolve(); // cancel() lands here too
    onStart?.(() => speechSynthesis.cancel());
    speechSynthesis.speak(utt);
  });
}

// The API proxies the TTS server's chunked response, so <audio> starts playing on the first chunk.
function playUrl(url: string, onStart?: OnStart): Promise<void> {
  return playAudio(new Audio(url), onStart);
}

function playAudio(audio: HTMLAudioElement, onStart?: OnStart): Promise<void> {
  return new Promise<void>(resolve => {
    audio.onended = () => resolve();
    audio.onerror = () => resolve(); // narration is ambient, never block the game
    onStart?.(() => { audio.pause(); audio.removeAttribute('src'); resolve(); });
    void audio.play().catch(() => resolve());
  });
}
