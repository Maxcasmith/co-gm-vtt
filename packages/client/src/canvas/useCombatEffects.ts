import { useEffect, useRef, useState, type RefObject } from 'react';
import { on } from '../events.ts';
import { grapplerOf, vfxElementOf, type EnemyStatBlock } from 'shared';
import { CELL, FLOAT_DUR, FLASH_DUR, GRAPPLE_DUR, IMPACT_DUR, SWING_DUR } from './constants.ts';
import type { FloatEffect, FlashEffect, GrappleEffect, TokenSpecialEffect, SwingEffect } from './types.ts';
import type { DiceProvider, VfxPoint, VfxProvider } from './vfx/types.ts';
import { d20Throws, damageThrows } from './vfx/dice/throws.ts';
import { grappleBusyUntil, swingBusyUntil } from './drawSwing.ts';
import { damageCue, type CombatSfxPlayer } from './sfx/useCombatSfx.ts';

/**
 * Every transient combat visual (damage/heal/miss/save floats, hit flashes, aura/impact badges,
 * weapon-swing streaks) plus concentration tracking — all driven by socket events, all read back
 * by Canvas.tsx's draw loop. Grouped here because they're one self-contained subsystem: an
 * animation-frame loop (kickAnimLoop) that prunes expired entries and forces a redraw (animTick)
 * only while something is actually animating.
 */
export function useCombatEffects(
  tokenPositionsRef: RefObject<Record<string, { gx: number; gy: number }> | undefined>,
  /** Element effects / 3D dice (useVfx) — no-ops unless their game setting is on. */
  vfxRef: RefObject<VfxProvider>,
  diceRef: RefObject<DiceProvider>,
  /** Whether a combatant (token id or name) is on the enemy side — their rolls throw no 3D dice. */
  isEnemyRef: RefObject<(idOrName: string) => boolean>,
  /** Date.now ms when a token's current glide ends (useTokenLerp) — a swing waits for both its tokens to stop. */
  movingUntil: (id: string) => number,
  /** Live combatants — a grapple's pose eases back once its held creature is no longer Grappled. */
  encounter: EnemyStatBlock[] | null | undefined,
  playCombatCue: RefObject<CombatSfxPlayer>,
) {
  const floatEffectsRef = useRef<FloatEffect[]>([]);
  const flashEffectsRef = useRef<FlashEffect[]>([]);
  // Per-token special effects: 'aura' persists until explicitly cleared (combat:effect:aura:end),
  // 'impact' expires after IMPACT_DUR like the other timed effects below.
  const tokenEffectsRef = useRef<TokenSpecialEffect[]>([]);
  // Weapon attack swing effects (attacker → target) — expire after SWING_DUR.
  const swingEffectsRef = useRef<SwingEffect[]>([]);
  // Landed grapples, keyed by the held token — drawScene holds their pose while the creature is still Grappled.
  // shortcut: filled only by live combat:unarmed events, so a page reload mid-grapple draws no pose until the next one.
  const grapplesRef = useRef(new Map<string, GrappleEffect>());
  // Who's concentrating on what, keyed by both id and name since tokens are looked up either
  // way depending on kind (enemies/companions by id, players by name — see Canvas.tsx's draw loop).
  const [concentrating, setConcentrating] = useState<Record<string, string>>({});
  // Who's target-locked by a curse (Hunter's Mark, Hex) right now, keyed by the MARKED creature's
  // id/name (unlike `concentrating`, which is keyed by the caster) — feeds drawTokenIconStack via
  // markIconFor. See tokenIcons.ts for the icon-framework side of this.
  const [marks, setMarks] = useState<Record<string, string>>({});
  // Who's currently raging, keyed by both id and name like `concentrating` — feeds
  // drawTokenIconStack's 'raging' icon. Only ever set true (Rage's endOfCombat hooks have no
  // early-end tracking, see abilities.ts) — cleared on combat end below.
  const [raging, setRaging] = useState<Record<string, boolean>>({});
  // Who's in Cursed Blood's werewolf form, keyed by id and name — the 'werewolf' token icon. Combat only, cleared with it.
  const [werewolf, setWerewolf] = useState<Record<string, boolean>>({});
  // Who is Invisible right now, keyed by both id and name like `raging`. Unlike the others it outlives a fight (it is a condition), so combat ending does not clear it.
  const [invisible, setInvisible] = useState<Record<string, boolean>>({});
  const [animTick, setAnimTick] = useState(0);
  const animRafRef = useRef<number | null>(null);

  function kickAnimLoop() {
    if (animRafRef.current !== null) return;
    function tick() {
      const now = Date.now();
      floatEffectsRef.current = floatEffectsRef.current.filter(e => now - e.startTime < FLOAT_DUR);
      flashEffectsRef.current = flashEffectsRef.current.filter(e => now - e.startTime < FLASH_DUR);
      tokenEffectsRef.current = tokenEffectsRef.current.filter(e => e.kind === 'aura' || now - e.startTime < IMPACT_DUR);
      swingEffectsRef.current = swingEffectsRef.current.filter(e => now - e.startTime < SWING_DUR);
      for (const [k, g] of grapplesRef.current) if (g.releasedAt !== undefined && now - g.releasedAt >= GRAPPLE_DUR) grapplesRef.current.delete(k);
      setAnimTick(t => t + 1);
      const grabbing = [...grapplesRef.current.values()].some(g => now - g.startTime < GRAPPLE_DUR || g.releasedAt !== undefined);
      if (floatEffectsRef.current.length > 0 || flashEffectsRef.current.length > 0 || tokenEffectsRef.current.length > 0 || swingEffectsRef.current.length > 0 || grabbing) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        animRafRef.current = null;
      }
    }
    animRafRef.current = requestAnimationFrame(tick);
  }

  /** Date.now ms until which a token is busy with an attack swing or a grapple's grab — its next glide waits for it (useTokenLerp). */
  function holdUntil(key: string): number {
    return Math.max(swingBusyUntil(swingEffectsRef.current, key), grappleBusyUntil(grapplesRef.current.values(), key));
  }

  /**
   * When an attack visual between these tokens may start: now, or once each has stopped gliding and finished
   * any swing/grab it's already in — one after the other, never on top. A hit's damage:dealt and its attack:result
   * name the same two tokens, so the flash/number and the swing get the same start.
   */
  function queuedStart(...keys: (string | undefined)[]): number {
    return Math.max(Date.now(), ...keys.flatMap(k => (k ? [movingUntil(k), holdUntil(k)] : [])));
  }

  function resolveTokenPos(id: string, name: string): { pos: { gx: number; gy: number }; tokenKey: string } | null {
    const posById   = tokenPositionsRef.current?.[id];
    const posByName = tokenPositionsRef.current?.[name];
    const pos       = posById ?? posByName;
    if (!pos) return null;
    return { pos, tokenKey: posById ? id : name };
  }

  /** A token's centre in map pixels (zoom 1) — what the VFX providers take. */
  function tokenCenter(id: string, name: string): VfxPoint | null {
    const resolved = resolveTokenPos(id, name);
    return resolved ? { x: (resolved.pos.gx + 0.5) * CELL, y: (resolved.pos.gy + 0.5) * CELL } : null;
  }

  // The one place damage gets drawn — flash + floating number. Every damage source (weapon hit,
  // spell hit, spell-save damage) routes through this instead of each pushing its own float.
  // `now` may be ahead: the flash and number wait with the swing they belong to (see queuedStart).
  function pushDamageFloat(targetId: string, targetName: string, damage: number, isCrit: boolean | undefined, now: number) {
    const resolved = resolveTokenPos(targetId, targetName);
    if (!resolved) return;
    flashEffectsRef.current.push({ tokenKey: resolved.tokenKey, startTime: now });
    floatEffectsRef.current.push({ id: now, gx: resolved.pos.gx, gy: resolved.pos.gy, text: `-${damage}`, isHit: true, startTime: now });
    // A second float, same origin — drawScene.ts renders it above the damage number in a
    // multi-color gradient and skips the normal fill color for it.
    if (isCrit) floatEffectsRef.current.push({ id: now + 1, gx: resolved.pos.gx, gy: resolved.pos.gy, text: 'CRIT!!', isHit: true, isCrit: true, startTime: now });
    kickAnimLoop();
  }

  function pushMissFloat(targetId: string, targetName: string, now: number) {
    const resolved = resolveTokenPos(targetId, targetName);
    if (!resolved) return;
    floatEffectsRef.current.push({ id: now, gx: resolved.pos.gx, gy: resolved.pos.gy, text: 'Miss', isHit: false, startTime: now });
    kickAnimLoop();
  }

  // Saving throws aren't attack rolls — no "Miss". A failed save with no damage (e.g. Tasha's
  // Caustic Brew: no on-cast damage, just a lingering effect) still reads as a failure.
  function pushSaveOutcomeFloat(targetId: string, targetName: string, saved: boolean) {
    const resolved = resolveTokenPos(targetId, targetName);
    if (!resolved) return;
    const now = Date.now();
    floatEffectsRef.current.push({ id: now, gx: resolved.pos.gx, gy: resolved.pos.gy, text: saved ? 'Saved' : 'Failed', isHit: false, startTime: now });
    kickAnimLoop();
  }

  function pushHealFloat(characterId: string, characterName: string, healAmount: number) {
    const resolved = resolveTokenPos(characterId, characterName);
    if (!resolved) return;
    const now = Date.now();
    floatEffectsRef.current.push({ id: now, gx: resolved.pos.gx, gy: resolved.pos.gy, text: `+${healAmount}`, isHit: false, isHeal: true, startTime: now });
    // The heal glow on the token — the effects layer, under the float canvas, so the +N stays on top.
    tokenEffectsRef.current.push({ kind: 'impact', style: 'heal', tokenKey: resolved.tokenKey, color: '#32cd32', startTime: now });
    // The cinematic version too (a no-op on "basic") — its overlay also sits under the float canvas.
    vfxRef.current.heal({ x: (resolved.pos.gx + 0.5) * CELL, y: (resolved.pos.gy + 0.5) * CELL });
    kickAnimLoop();
  }

  useEffect(() => on('vtt:consumable:heal:result', result => {
    pushHealFloat(result.characterId, result.characterName, result.healAmount);
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ability/spell healing (Second Wind, Cure Wounds, ...) — applyHealingToPlayer's broadcast,
  // same float as a consumable heal so no heal source skips the display.
  useEffect(() => on('vtt:combat:player:heal', result => {
    pushHealFloat(result.characterId, result.characterName, result.healAmount);
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // The one place damage floats come from — fired by applyDamageToPlayer/applyDamageToCreature
  // server-side, so every damage source (weapon hit, spell hit, spell-save damage, recurring
  // ticks) draws the same way without each attack-result handler needing its own float call.
  useEffect(() => on('vtt:combat:damage:dealt', result => {
    // Held with the swing that dealt it: until the dealer and the target stop gliding and finish any earlier swing.
    const startTime = queuedStart(resolveTokenPos(result.targetId, result.targetName)?.tokenKey, result.sourceKey);
    pushDamageFloat(result.targetId, result.targetName, result.damage, result.isCrit, startTime);
    if (result.damage > 0) {
      playCombatCue.current(damageCue(result.damageType), startTime);
      if (result.isCrit) playCombatCue.current('critical', startTime);
    }
    const element = vfxElementOf(result.damageType);
    const at = element && tokenCenter(result.targetId, result.targetName);
    if (element && at) setTimeout(() => vfxRef.current.hit(element, at), startTime - Date.now());
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // A spell's cast visual (its combat.vfx). Payload origins/aims are continuous grid coords (a token's centre is
  // gx + 0.5), token positions are cells. A cone/line starts at the apex the caster aimed from, a placed explosion at
  // its centre; a Self emanation, a missile or a strike starts at the caster's token.
  useEffect(() => on('vtt:combat:spell:vfx', e => {
    const caster = e.fromId ? tokenCenter(e.fromId, e.fromId) : tokenCenter(e.casterId, e.casterName);
    const to = e.targetIds.flatMap(id => tokenCenter(id, id) ?? []);
    const origin = e.originGx !== undefined && e.originGy !== undefined ? { x: e.originGx * CELL, y: e.originGy * CELL } : null;
    const fromOrigin = e.shape === 'cone' || e.shape === 'line' || (e.shape === 'explosion' && !e.fromSelf);
    const from = fromOrigin ? origin ?? caster : caster ?? origin;
    if (!from) return;
    const aim = e.aimGx !== undefined && e.aimGy !== undefined ? { x: e.aimGx * CELL, y: e.aimGy * CELL } : to[0];
    vfxRef.current.cast({ shape: e.shape, element: e.element, from, to, aim, sizePx: e.areaFt !== undefined ? (e.areaFt / 5) * CELL : undefined });
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:attack:result', result => {
    // Swing effect plays on the swing itself, hit or miss — anyone's: a player, an ally or an enemy.
    // Creatures' tokens are keyed by id (attackerId); a player's by name.
    const from = resolveTokenPos(result.attackerId ?? result.attackerName, result.attackerName);
    const to = resolveTokenPos(result.targetId, result.targetName);
    // In sequence, never on top — and the same start this hit's damage:dealt got, so flash, number and swing land together.
    const startTime = queuedStart(from?.tokenKey, to?.tokenKey);
    if (!result.hit) {
      pushMissFloat(result.targetId, result.targetName, startTime);
      playCombatCue.current(result.isMelee ? 'weapon-swing' : 'ranged-release', startTime);
    }
    if (!isEnemyRef.current(result.attackerId ?? result.attackerName)) {
      diceRef.current.roll([...d20Throws(result.breakdown), ...(result.hit ? damageThrows(result.damageFormula, result.damageRoll, result.critRolls) : [])]);
    }
    if (from && to) {
      const dt = result.damageType?.toLowerCase();
      const kind: SwingEffect['kind'] = dt === 'slashing' || dt === 'bludgeoning' || dt === 'piercing' ? dt : (result.isMelee ? 'slashing' : 'piercing');
      swingEffectsRef.current.push({ kind, fromKey: from.tokenKey, toKey: to.tokenKey, startTime, melee: result.isMelee });
      kickAnimLoop();
    }
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Shove: the lunge, landed or not, before the push glide (which queues behind it). Grapple: a landed one holds its
  // grab-and-pull pose (drawScene) while the target stays Grappled; a resisted one is just the lunge.
  useEffect(() => on('vtt:combat:unarmed', e => {
    const startTime = queuedStart(e.attackerKey, e.targetKey);
    const contact = e.mode === 'grapple' ? 'grapple' : 'shove';
    playCombatCue.current(e.landed ? contact : 'miss', startTime);
    if (!tokenPositionsRef.current?.[e.attackerKey] || !tokenPositionsRef.current[e.targetKey]) return;
    if (e.mode === 'grapple' && e.landed) grapplesRef.current.set(e.targetKey, { grapplerKey: e.attackerKey, heldKey: e.targetKey, startTime });
    else swingEffectsRef.current.push({ kind: 'bludgeoning', fromKey: e.attackerKey, toKey: e.targetKey, startTime, melee: true });
    kickAnimLoop();
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:spell:attack:result', result => {
    if (!result.hit) {
      const startTime = queuedStart(resolveTokenPos(result.targetId, result.targetName)?.tokenKey, resolveTokenPos(result.attackerName, result.attackerName)?.tokenKey);
      pushMissFloat(result.targetId, result.targetName, startTime);
      playCombatCue.current('miss', startTime);
    }
    if (!isEnemyRef.current(result.attackerName)) {
      diceRef.current.roll([...d20Throws(result.breakdown), ...(result.hit ? damageThrows(result.damageFormula, result.damageRoll, result.critRolls) : [])]);
    }
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:spell:save:result', result => {
    for (const outcome of result.outcomes) {
      if (outcome.damage == null) pushSaveOutcomeFloat(outcome.targetId, outcome.targetName, outcome.saved);
    }
    // The party's saves against it, thrown together.
    diceRef.current.roll(result.outcomes.filter(o => !isEnemyRef.current(o.targetId)).flatMap(o => d20Throws(o.breakdown)));
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // The rest of the d20s: checks and saves outside a fight, card-less combat rolls (concentration, escapes,
  // hazard saves), death saves.
  useEffect(() => on('vtt:roll:result', r => diceRef.current.roll(d20Throws(r.breakdown))), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => on('vtt:combat:log', e => {
    if (e.kind === 'roll' && !isEnemyRef.current(e.actorName)) diceRef.current.roll(d20Throws(e.breakdown));
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => on('vtt:combat:death:save', e => { if (e.roll > 0) diceRef.current.roll([{ sides: 20, value: e.roll }]); }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:effect:aura:start', data => {
    const resolved = resolveTokenPos(data.casterId, data.casterName);
    if (!resolved) return;
    tokenEffectsRef.current = tokenEffectsRef.current.filter(e => !(e.kind === 'aura' && e.tokenKey === resolved.tokenKey));
    tokenEffectsRef.current.push({ kind: 'aura', tokenKey: resolved.tokenKey, color: data.color, style: data.style, startTime: Date.now() });
    kickAnimLoop();
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:effect:aura:end', data => {
    const resolved = resolveTokenPos(data.casterId, data.casterName);
    const key = resolved?.tokenKey ?? data.casterName;
    tokenEffectsRef.current = tokenEffectsRef.current.filter(e => !(e.kind === 'aura' && e.tokenKey === key));
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:effect:impact', data => {
    const resolved = resolveTokenPos(data.targetId, data.targetName);
    if (!resolved) return;
    tokenEffectsRef.current.push({ kind: 'impact', tokenKey: resolved.tokenKey, color: data.color, style: data.style, startTime: Date.now() });
    kickAnimLoop();
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:combat:concentration', ({ targetId, targetName, spellName }) => {
    setConcentrating(prev => {
      const next = { ...prev };
      if (spellName === null) { delete next[targetId]; delete next[targetName]; }
      else { next[targetId] = spellName; next[targetName] = spellName; }
      return next;
    });
  }), []);
  useEffect(() => on('vtt:combat:mark', ({ targetId, targetName, spellName, active }) => {
    setMarks(prev => {
      const next = { ...prev };
      if (!active) { delete next[targetId]; delete next[targetName]; }
      else { next[targetId] = spellName; next[targetName] = spellName; }
      return next;
    });
  }), []);
  useEffect(() => on('vtt:combat:raging', ({ targetId, targetName, active }) => {
    setRaging(prev => {
      const next = { ...prev };
      if (!active) { delete next[targetId]; delete next[targetName]; }
      else { next[targetId] = true; next[targetName] = true; }
      return next;
    });
  }), []);
  useEffect(() => on('vtt:combat:werewolf', ({ targetId, targetName, active }) => {
    setWerewolf(prev => {
      const next = { ...prev };
      if (!active) { delete next[targetId]; delete next[targetName]; }
      else { next[targetId] = true; next[targetName] = true; }
      return next;
    });
  }), []);
  useEffect(() => on('vtt:combat:invisible', ({ targetId, targetName, active }) => {
    setInvisible(prev => {
      const next = { ...prev };
      if (!active) { delete next[targetId]; delete next[targetName]; }
      else { next[targetId] = true; next[targetName] = true; }
      return next;
    });
  }), []);
  // Concentration outlasts the fight (the server ends it with its own null event), so its badge stays.
  // A grapple breaks when its held creature, having shown Grappled, no longer does: start the ease back.
  useEffect(() => {
    let released = false;
    for (const g of grapplesRef.current.values()) {
      if (grapplerOf(encounter?.find(e => e.id === g.heldKey)?.conditions)) g.gripped = true;
      else if (g.gripped && g.releasedAt === undefined) { g.releasedAt = Date.now(); released = true; }
    }
    if (released) kickAnimLoop();
  }, [encounter]);

  useEffect(() => on('vtt:combat:state', ({ active }) => { if (!active) { setMarks({}); setRaging({}); setWerewolf({}); grapplesRef.current.clear(); } }), []);

  return { floatEffectsRef, flashEffectsRef, tokenEffectsRef, swingEffectsRef, grapplesRef, holdUntil, concentrating, marks, raging, werewolf, invisible, animTick };
}
