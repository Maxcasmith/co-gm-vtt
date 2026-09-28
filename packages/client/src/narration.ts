import type { NarrationModel } from 'shared';
import { API } from './characterSheet/helpers.tsx';

interface State {
  model: NarrationModel;
  voice: string;
  queue: string[];
  playing: boolean;
}

const state: State = { model: 'none', voice: 'onyx', queue: [], playing: false };

export function initNarration(model: NarrationModel, voice: string): void {
  state.model = model;
  state.voice = voice;
}

export function narrate(text: string): void {
  if (state.model === 'none') return;
  state.queue.push(text);
  if (!state.playing) void drain();
}

export async function previewVoice(voice: string): Promise<void> {
  await playOpenAI(`Hi, I'm ${voice}, I will be your narrator today.`, voice);
}

async function drain(): Promise<void> {
  const text = state.queue.shift();
  if (!text) { state.playing = false; return; }
  state.playing = true;
  await playText(text);
  void drain();
}

function playText(text: string): Promise<void> {
  if (state.model === 'browser') return playBrowser(text);
  return playOpenAI(text, state.voice);
}

function playBrowser(text: string): Promise<void> {
  return new Promise(resolve => {
    const utt = new SpeechSynthesisUtterance(text);
    utt.onend = () => resolve();
    utt.onerror = () => resolve();
    speechSynthesis.speak(utt);
  });
}

// The API proxies OpenAI's chunked response, so <audio> starts playing on the first chunk.
function playOpenAI(text: string, voice: string): Promise<void> {
  const params = new URLSearchParams({ text, voice });
  return new Promise<void>(resolve => {
    const audio = new Audio(`${API}/api/narration/tts?${params}`);
    audio.onended = () => resolve();
    audio.onerror = () => resolve(); // narration is ambient, never block the game
    void audio.play().catch(() => resolve());
  });
}
