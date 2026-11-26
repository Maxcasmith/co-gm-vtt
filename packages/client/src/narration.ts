import type { AiWorkflow, AudioFeature, CustomProvider, VoiceTier } from 'shared';
import { lineVoiceName } from 'shared';
import { API } from './characterSheet/helpers.tsx';

interface State {
  /** Each audio feature's voice, from the enabled audio workflow that owns it. Missing = silent. */
  voices: Partial<Record<AudioFeature, VoiceTier>>;
  /** One queue for every feature, so a combat line never talks over the DM. */
  queue: { text: string; feature: AudioFeature; npcVoice: string | undefined; done: () => void }[];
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
}

const state: State = { voices: {}, queue: [], playing: false, current: null, exclusive: null, workflows: [], providers: [], gameNarrator: undefined };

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

/** Whether an enabled audio workflow owns `feature` — nothing is spoken for it otherwise. */
export const hasVoice = (feature: AudioFeature) => !!state.voices[feature];

/** A line the DM wrote — "<NPC> (Virtual DM)" is still the DM. */
export const isDmLine = (senderName: string) => senderName === 'Virtual DM' || senderName.endsWith('(Virtual DM)');

/** The voice a chat line is read in: its own, or the DM's for a DM line. */
export function voiceFor(msg: { senderName: string; voiceAs?: AudioFeature | undefined }): AudioFeature | undefined {
  return msg.voiceAs ?? (isDmLine(msg.senderName) ? 'dmNarration' : undefined);
}

/** Queues `text`; resolves once it has been spoken, cut off or dropped (immediately if `feature` has no voice).
 * `npcVoice` (ChatPayload.npcVoice) reads it in that NPC's voice name instead of the feature's own. */
export function narrate(text: string, feature: AudioFeature, npcVoice?: string): Promise<void> {
  if (!state.voices[feature]) return Promise.resolve();
  return new Promise(done => {
    state.queue.push({ text, feature, npcVoice, done });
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

/** `adminPassword` is only used by custom voices, whose host the API only fetches for the admin. */
export async function previewVoice(voice: VoiceTier, adminPassword: string): Promise<void> {
  const name = voice.provider === 'openai' || voice.provider === 'customProvider' ? voice.voice : voice.provider === 'custom' ? voice.voiceName : 'your browser';
  const text = `Hi, I'm ${name}, I will be your narrator today.`;
  if (voice.provider !== 'custom' && voice.provider !== 'customProvider') { await playText(text, voice, 'dmNarration'); return; }
  const r = await fetch(`${API}/api/narration/tts/custom/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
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
  if (voice) await playText(line.text, withVoiceName(voice, lineVoiceName(line.feature, line.npcVoice, state.gameNarrator, state.workflows, state.providers)), line.feature, stop => { state.current = { feature: line.feature, text: line.text, stop }; });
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
  // The API looks the custom host up from saved config by feature, so only the text travels.
  // The API only takes the voice name when the workflow lists it as an NPC voice (routes/narration.ts).
  if (voice.provider === 'custom' || voice.provider === 'customProvider') {
    const name = voice.provider === 'custom' ? voice.voiceName : voice.voice;
    return playUrl(`${API}/api/narration/tts/custom?${new URLSearchParams({ text, feature, voice: name })}`, onStart);
  }
  return playUrl(`${API}/api/narration/tts?${new URLSearchParams({ text, voice: voice.voice })}`, onStart);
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
  return new Promise<void>(resolve => {
    const audio = new Audio(url);
    audio.onended = () => resolve();
    audio.onerror = () => resolve(); // narration is ambient, never block the game
    onStart?.(() => { audio.pause(); audio.removeAttribute('src'); resolve(); });
    void audio.play().catch(() => resolve());
  });
}
