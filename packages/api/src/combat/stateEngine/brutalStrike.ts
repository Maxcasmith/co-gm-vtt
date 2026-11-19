import type { Character } from 'shared';
import { classLevel, hasFeature } from 'shared';
import type { Encounter, Participant } from '@/domain/encounter.ts';
import { RECKLESS } from '@/combat/conditions/rollModeFor.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { getStateEngine } from '@/state.ts';
import { NextSaveDisadvantageHook } from '@/combat/stateEngine/attackModeSources.ts';

export type BrutalBlow = 'Forceful Blow' | 'Hamstring Blow' | 'Staggering Blow' | 'Sundering Blow';
const BLOWS: BrutalBlow[] = ['Forceful Blow', 'Hamstring Blow', 'Staggering Blow', 'Sundering Blow'];
/** Barbarian 13 Improved Brutal Strike's two more blows. */
const IMPROVED: BrutalBlow[] = ['Staggering Blow', 'Sundering Blow'];

/**
 * Barbarian 9 Brutal Strike (2024 PHB): with Reckless Attack on, forgo any Advantage on one Strength-based attack roll on
 * your turn; if it hits, +1d10 damage and Forceful Blow (pushed 15 feet straight away) or Hamstring Blow (Speed −15 until
 * the start of your next turn). Asked before the roll, once a turn; the caller drops the roll's Advantage. A connected
 * player only — an AI-run barbarian keeps the Advantage. ponytail: Forceful Blow's "you can move half your Speed toward it"
 * isn't granted. Barbarian 17 Improved Brutal Strike: 2d10, and two different blows at once — offered as pairs only (a second
 * effect costs nothing, so one alone is never the better pick). Returns the blows picked (one, or two at 17).
 */
export async function brutalStrikeAsk(cid: string, encounter: Encounter, char: Character, attacker: Participant | undefined, ability: string, targetName: string): Promise<BrutalBlow[] | undefined> {
  const turn = `${encounter.currentRound?.number ?? 0}:${char.id}`;
  if (!attacker || ability !== 'str' || !hasFeature(char, 'Brutal Strike') || !attacker.activeEffects.includes(RECKLESS)) return undefined;
  if (encounter.currentActor?.id !== attacker.id || attacker.brutalStrikeTurn === turn) return undefined;
  const blows = BLOWS.filter(b => !IMPROVED.includes(b) || hasFeature(char, 'Improved Brutal Strike'));
  const two = classLevel(char, 'Barbarian') >= 17;
  const picks = two ? blows.flatMap((a, i) => blows.slice(i + 1).map(b => [a, b])) : blows.map(b => [b]);
  const label = (p: BrutalBlow[]) => p.join(' + ');
  const picked = await offerReaction(cid, char.id, picks.map(p => ({ spellName: label(p), kind: 'brutalStrike' as const, attackerName: char.name, targetName, sourceName: two ? '2d10' : '1d10' })));
  const chosen = picks.find(p => label(p) === picked);
  if (chosen) attacker.brutalStrikeTurn = turn;
  return chosen;
}

/** The blow's effect on a hit (the 1d10 is the caller's, in the damage roll). */
export async function brutalBlowLands(cid: string, char: Character, targetId: string, blow: BrutalBlow, push: (ft: number) => void, round: number): Promise<void> {
  if (blow === 'Forceful Blow') { push(15); return; }
  const engine = getStateEngine(cid);
  const ctx = { ownerId: targetId, casterId: char.id, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: round };
  const untilMyTurn = { until: 'startOfCasterNextTurn' as const };
  if (blow === 'Hamstring Blow') await registerSpellHooks(engine, [{ type: 'speedModifier', bonusFt: -15, duration: untilMyTurn }], blow, ctx);
  // Staggering Blow: Disadvantage on its next save, and no Opportunity Attacks until the barbarian's next turn.
  if (blow === 'Staggering Blow') {
    await registerSpellHooks(engine, [{ type: 'reactionLock', opportunityOnly: true, duration: untilMyTurn }], blow, ctx);
    // After: registerSpellHooks replaces what the source already had on the target, this included.
    engine.register(new NextSaveDisadvantageHook({ id: `staggering:${targetId}`, ownerId: targetId, source: blow, kind: 'nextSaveDisadvantage' }));
  }
  // Sundering Blow: the next attack roll another creature makes against it, before the barbarian's next turn, gets +5.
  if (blow === 'Sundering Blow') await registerSpellHooks(engine, [{ type: 'rollModifier', appliesToAttacker: true, flatBonus: 5, sign: 1, notByCaster: true, consumeOnUse: true, duration: untilMyTurn }], blow, ctx);
}
