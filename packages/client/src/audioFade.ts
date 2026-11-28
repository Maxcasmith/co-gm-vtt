// Volume fades for <audio> players: the jukebox's crossfades and the storyboards' music.

const FADE_STEP_MS = 40;

/** Ramps the volume to `to()` over `ms` (read each step, so a slider move mid-fade lands) — stops early once `stale()`. */
export function fadeVolume(audio: HTMLAudioElement, to: () => number, stale: () => boolean = () => false, ms = 1000): Promise<void> {
  const from = audio.volume;
  const start = performance.now();
  return new Promise(resolve => {
    const timer = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / ms);
      if (stale() || t >= 1) {
        clearInterval(timer);
        if (!stale()) audio.volume = to();
        resolve();
        return;
      }
      audio.volume = from + (to() - from) * t;
    }, FADE_STEP_MS);
  });
}

/** Fades a player out, then stops it and lets it go. */
export function fadeOutAndStop(audio: HTMLAudioElement, ms = 2000): void {
  void fadeVolume(audio, () => 0, () => false, ms).then(() => { audio.pause(); audio.removeAttribute('src'); });
}
