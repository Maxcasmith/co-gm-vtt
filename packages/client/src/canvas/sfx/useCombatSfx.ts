import { useEffect, useRef, useState } from 'react';
import { vfxElementOf, type VfxElement } from 'shared';
import { on } from '../../events.ts';

type Cue = VfxElement | 'slashing' | 'piercing' | 'bludgeoning' | 'critical' | 'miss'
  | 'weapon-swing' | 'ranged-release' | 'grapple' | 'shove' | 'cast' | 'fire-cast' | 'heal'
  | 'victory' | 'defeat';

export type CombatSfxPlayer = (cue: Cue, startTime?: number) => void;

const clips = import.meta.glob<string>('./clips/*.wav', { eager: true, query: '?url', import: 'default' });
const PREF_KEY = 'vtt-combat-sfx';
const MAX_VOICES = 4;
const REPEAT_WINDOW_MS = 120;

export function damageCue(type?: string): Cue {
  const damage = type?.toLowerCase();
  if (damage === 'slashing' || damage === 'piercing') return damage;
  return vfxElementOf(damage) ?? 'bludgeoning';
}

export function useCombatSfx(combatActive: boolean) {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(PREF_KEY) === 'on'; } catch { return false; }
  });
  const active = useRef(combatActive);
  active.current = combatActive;
  const playCombatCue = useRef<CombatSfxPlayer>(() => {});

  function toggle() {
    const next = !enabled;
    setEnabled(next);
    try { localStorage.setItem(PREF_KEY, next ? 'on' : 'off'); } catch { /* storage blocked */ }
  }

  useEffect(() => {
    if (!enabled) return;
    const voices = new Map<HTMLAudioElement, number>();
    const lastPlayed = new Map<Cue, number>();
    const alternateNext = new Set<Cue>();
    const pending = new Set<ReturnType<typeof setTimeout>>();

    function play(cue: Cue) {
      const url = clips[`./clips/${cue}.wav`];
      if (!url) return;
      const now = performance.now();
      const last = lastPlayed.get(cue);
      if (last !== undefined && now - last < REPEAT_WINDOW_MS) return;
      const accent = cue === 'cast' || cue === 'fire-cast' || cue === 'critical' || cue === 'miss'
        || cue === 'weapon-swing' || cue === 'ranged-release';
      const outcome = cue === 'victory' || cue === 'defeat';
      const priority = outcome ? 2 : Number(!accent);
      // A passing whoosh or a critical accent can give up its voice to a landed impact.
      if (voices.size >= MAX_VOICES) {
        const replaceable = [...voices].find(([, rank]) => rank < priority)?.[0];
        if (!replaceable) return;
        replaceable.pause();
        voices.delete(replaceable);
      }
      lastPlayed.set(cue, now);
      const alternate = clips[`./clips/${cue}-alt.wav`];
      const useAlternate = !!alternate && alternateNext.delete(cue);
      if (alternate && !useAlternate) alternateNext.add(cue);
      const audio = new Audio(useAlternate ? alternate : url);
      // Sustained effects carry more energy than a short impact at a comparable peak level.
      const sustained = cue === 'fire' || cue === 'necrotic' || cue === 'psychic';
      audio.volume = accent ? 0.18 : sustained ? 0.24 : 0.3;
      voices.set(audio, priority);
      const release = () => voices.delete(audio);
      audio.addEventListener('ended', release, { once: true });
      void audio.play().catch(release);
    }

    const duringCombat: CombatSfxPlayer = (cue, startTime = Date.now()) => {
      if (!active.current) return;
      const delay = startTime - Date.now();
      if (delay <= 0) {
        play(cue);
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(timer);
        play(cue);
      }, delay);
      pending.add(timer);
    };
    playCombatCue.current = duringCombat;

    const unsubscribe = [
      on('vtt:combat:state', ({ active: inCombat }) => { active.current = inCombat; }),
      on('vtt:combat:spell:vfx', ({ element, shape }) => {
        if (shape === 'missile' || shape === 'cone' || shape === 'line') duringCombat(element === 'fire' ? 'fire-cast' : 'cast');
      }),
      on('vtt:combat:player:heal', ({ healAmount }) => { if (healAmount > 0) duringCombat('heal'); }),
      on('vtt:consumable:heal:result', ({ healAmount }) => { if (healAmount > 0) duringCombat('heal'); }),
      on('vtt:combat:victory', () => play('victory')),
      on('vtt:combat:defeat', () => play('defeat')),
    ];

    return () => {
      playCombatCue.current = () => {};
      unsubscribe.forEach(remove => remove());
      pending.forEach(timer => clearTimeout(timer));
      for (const audio of voices.keys()) audio.pause();
    };
  }, [enabled]);

  return { enabled, toggle, playCombatCue };
}
