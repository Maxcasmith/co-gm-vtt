import { useEffect, useRef, useState } from 'react';
import { MUSIC_CATEGORY_LABELS, type GamePlaylist, type MusicCategory, type Playlist, type Song } from 'shared';
import { on } from './events.ts';
import { Button } from './components/Button/Button.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  campaignId: string;
  characterId: string;
  combatActive: boolean;
  boss: boolean;
  inDungeon: boolean;
  inTown: boolean;
}

interface Prefs { muted: boolean; volume: number }
const DEFAULT_PREFS: Prefs = { muted: false, volume: 0.5 };
const prefsKey = (campaignId: string, characterId: string) => `jukebox:${campaignId}:${characterId}`;

function readPrefs(key: string): Prefs {
  try { return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Prefs>) }; } catch { return DEFAULT_PREFS; }
}

/** What's on screen, most specific first: a boss fight outranks any fight, a fight outranks where the party stands. */
export function musicCategory(s: { combatActive: boolean; boss: boolean; downtime: boolean; inDungeon: boolean; inTown: boolean }): MusicCategory {
  if (s.combatActive) return s.boss ? 'boss' : 'battle';
  if (s.downtime) return 'downtime';
  if (s.inDungeon) return 'dungeon';
  return s.inTown ? 'town' : 'exploration';
}

/** A random song from the category — never the one just played while there's another to pick. */
function pick(songs: Song[], lastId: string | undefined): Song | undefined {
  const pool = songs.length > 1 ? songs.filter(s => s.id !== lastId) : songs;
  return pool[Math.floor(Math.random() * pool.length)];
}

const FADE_MS = 1000;
const FADE_STEP_MS = 40;
// Players mid-switch: the fade owns their volume, so a prefs change doesn't jump it.
const fading = new Set<HTMLAudioElement>();

/** Ramps the volume to `to()` (read each step, so a slider move mid-fade lands) — stops early once `stale()`. */
function fade(audio: HTMLAudioElement, to: () => number, stale: () => boolean): Promise<void> {
  const from = audio.volume;
  const start = performance.now();
  return new Promise(resolve => {
    const timer = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / FADE_MS);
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

// The game's soundtrack and its per-character controls. Music follows the category; mute and volume are saved in this
// browser for this character only — nobody else's music changes.
export default function JukeboxOverlay({ campaignId, characterId, combatActive, boss, inDungeon, inTown }: Props) {
  const [open, setOpen] = useState(false);
  const [playlist, setPlaylist] = useState<Playlist>({});
  const [downtime, setDowntime] = useState(false);
  const key = prefsKey(campaignId, characterId);
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs(key));
  const [song, setSong] = useState<Song | undefined>();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const category = musicCategory({ combatActive, boss, downtime, inDungeon, inTown });

  useEffect(() => on('vtt:jukebox:toggle', () => setOpen(o => !o)), []);
  useEffect(() => on('vtt:downtime:open', () => setDowntime(true)), []);
  useEffect(() => on('vtt:downtime:close', () => setDowntime(false)), []);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}/jukebox`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: GamePlaylist | null) => d && setPlaylist(d.playlist))
      .catch(() => {});
  }, [campaignId]);

  useEffect(() => { localStorage.setItem(key, JSON.stringify(prefs)); }, [key, prefs]);

  // One <audio> for the whole game. Browsers refuse play() before the page has been clicked, so the first press retries.
  useEffect(() => {
    const audio = new Audio();
    audioRef.current = audio;
    const retry = () => { if (audio.src && audio.paused && !audio.muted) void audio.play().catch(() => {}); };
    window.addEventListener('pointerdown', retry);
    window.addEventListener('keydown', retry);
    return () => {
      window.removeEventListener('pointerdown', retry);
      window.removeEventListener('keydown', retry);
      audio.pause();
      audio.removeAttribute('src');
    };
  }, []);

  // A new category (or its songs arriving) starts a fresh song; the same category keeps playing what it's on.
  const songs = playlist[category];
  useEffect(() => { setSong(prev => pick(songs ?? [], prev?.id)); }, [category, songs]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.onended = () => {
      const next = pick(songs ?? [], song?.id);
      // A one-song category picks the same song — same state, no re-render, so loop it here, without a fade.
      if (next && next.id === song?.id) { audio.currentTime = 0; void audio.play().catch(() => {}); } else setSong(next);
    };
  }, [song, songs]);

  // Switching songs fades the old one out (if it's still playing) and the new one in. A newer switch cancels this one.
  const switchRef = useRef(0);
  const volumeRef = useRef(prefs.volume);
  volumeRef.current = prefs.volume;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const id = ++switchRef.current;
    const stale = () => switchRef.current !== id;
    fading.add(audio);
    void (async () => {
      try {
        if (audio.src && !audio.paused) await fade(audio, () => 0, stale);
        if (stale()) return;
        if (!song) { audio.pause(); audio.removeAttribute('src'); audio.volume = volumeRef.current; return; }
        audio.volume = 0;
        audio.src = `${API}${song.url}`;
        void audio.play().catch(() => {});
        await fade(audio, () => volumeRef.current, stale);
      } finally {
        // A newer switch owns the volume now; only the last one hands it back.
        if (!stale()) fading.delete(audio);
      }
    })();
  }, [song]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // Mid-fade the fade owns the volume; it reads volumeRef, so a slider move still lands.
    if (!fading.has(audio)) audio.volume = prefs.volume;
    audio.muted = prefs.muted;
    if (!prefs.muted && audio.src && audio.paused) void audio.play().catch(() => {});
  }, [prefs]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="journal-scrim">
      <div className="journal-panel jukebox-panel">
        <div className="journal-header">
          <h2 className="journal-title">Jukebox</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={() => setOpen(false)} aria-label="Close">×</Button>
        </div>
        <div className="jukebox-controls">
          <p className="jukebox-now">
            {MUSIC_CATEGORY_LABELS[category]}: <strong>{song?.name ?? 'No songs for this moment'}</strong>
          </p>
          <label className="jukebox-volume">
            Volume
            <input type="range" min={0} max={1} step={0.05} value={prefs.volume} disabled={prefs.muted}
              onChange={e => setPrefs(p => ({ ...p, volume: Number(e.target.value) }))} aria-label="Music volume" />
          </label>
          <Button variant="outline" onClick={() => setPrefs(p => ({ ...p, muted: !p.muted }))}>
            {prefs.muted ? 'Turn music on' : 'Turn music off'}
          </Button>
          <p className="jukebox-now">Only your music changes — the rest of the party hears theirs as set.</p>
        </div>
      </div>
    </div>
  );
}
