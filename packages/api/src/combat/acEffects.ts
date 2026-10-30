import type { SpellAcEffect } from 'shared';
import { findSpell } from '@/routes/spells.ts';
import { io, campaignRoom } from '@/state.ts';
import type { StateEngine } from './stateEngine/StateEngine.ts';
import { AcOverrideHook } from './stateEngine/hooks/AcOverrideHook.ts';
import { AcModifierHook } from './stateEngine/hooks/AcModifierHook.ts';

/**
 * What a character's spells hold their AC at right now, read off their live hooks — Mage Armor's replaced base, Shield's
 * +5 — for the sheet (shared calcACBreakdown), which otherwise only knows their gear. A cast outside a fight registers
 * the same hooks, so the sheet shows it either way. Only spells: a class feature's AC (Defense) is in the sheet's own
 * sum already, and a creature's debuff is the fight's to show.
 */
export function acEffectsOf(engine: StateEngine, ownerId: string): SpellAcEffect[] {
  const spell = (source: string) => !!findSpell(source);
  return [
    ...engine.getHooksOwnedBy(ownerId, 'acOverride').filter((h): h is AcOverrideHook => h instanceof AcOverrideHook)
      .map(h => ({ source: h.source, set: h.baseValue, ...(h.requiresUnarmored ? { unarmored: true } : {}) })),
    ...engine.getHooksOwnedBy(ownerId, 'acModifier').filter((h): h is AcModifierHook => h instanceof AcModifierHook && spell(h.source))
      .map(h => ({ source: h.source, add: h.value })),
  ];
}

/** What each engine last sent per owner, so a push only goes out on a change (onChange fires on every hook) — per
 * engine, so one made anew starts from nothing sent. */
const sent = new WeakMap<StateEngine, Map<string, string>>();

/** Tells the campaign when an owner's spell AC changes (StateEngine.onChange). */
export function pushAcEffects(engine: StateEngine, ownerId: string): void {
  const effects = acEffectsOf(engine, ownerId);
  const was = sent.get(engine) ?? sent.set(engine, new Map()).get(engine)!;
  const now = JSON.stringify(effects);
  if ((was.get(ownerId) ?? '[]') === now) return;
  was.set(ownerId, now);
  io.to(campaignRoom(engine.campaignId)).emit('character:acEffects', { characterId: ownerId, effects });
}
