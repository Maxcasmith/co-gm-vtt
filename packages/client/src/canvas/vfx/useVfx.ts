import { useEffect, useRef } from 'react';
import type { HouseRules } from 'shared';
import type { DiceProvider, VfxProvider, VfxView } from './types.ts';

/** "basic": no element effects — the existing 2D swings/floats/flashes (useCombatEffects) are the whole look. */
const BASIC_VFX: VfxProvider = { cast() {}, hit() {}, heal() {}, dispose() {} };
const NO_DICE: DiceProvider = { roll() {}, dispose() {} };

/**
 * The active VFX + dice providers for the game's settings. Callers always go through the refs, so they never know
 * which is plugged in; the WebGL modules are dynamic imports, fetched only once their setting is on.
 */
export function useVfx(mode: HouseRules['vfx'], dice3d: boolean, getView: () => VfxView) {
  const vfxRef = useRef<VfxProvider>(BASIC_VFX);
  const diceRef = useRef<DiceProvider>(NO_DICE);
  // Read through a ref so the overlay always sees the live pan/zoom without re-creating the providers.
  const viewRef = useRef(getView);
  viewRef.current = getView;

  useEffect(() => {
    if (mode !== 'cinematic') return;
    let live = true;
    void import('./cinematic/index.ts').then(m => {
      if (live) vfxRef.current = m.createCinematicVfx(() => viewRef.current());
    });
    return () => { live = false; vfxRef.current.dispose(); vfxRef.current = BASIC_VFX; };
  }, [mode]);

  useEffect(() => {
    if (!dice3d) return;
    let live = true;
    void import('./dice/index.ts').then(m => {
      if (live) diceRef.current = m.createDice3d(() => viewRef.current());
    });
    return () => { live = false; diceRef.current.dispose(); diceRef.current = NO_DICE; };
  }, [dice3d]);

  return { vfxRef, diceRef };
}
