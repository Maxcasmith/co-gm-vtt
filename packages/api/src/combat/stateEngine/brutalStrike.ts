import type { Character } from 'shared';
import { hasFeature } from 'shared';
import type { Encounter, Participant } from '@/domain/encounter.ts';
import { RECKLESS } from '@/combat/conditions/rollModeFor.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { getStateEngine } from '@/state.ts';

export type BrutalBlow = 'Forceful Blow' | 'Hamstring Blow';
const BLOWS: BrutalBlow[] = ['Forceful Blow', 'Hamstring Blow'];

/**
 * Barbarian 9 Brutal Strike (2024 PHB): with Reckless Attack on, forgo any Advantage on one Strength-based attack roll on
 * your turn; if it hits, +1d10 damage and Forceful Blow (pushed 15 feet straight away) or Hamstring Blow (Speed −15 until
 * the start of your next turn). Asked before the roll, once a turn; the caller drops the roll's Advantage. A connected
 * player only — an AI-run barbarian keeps the Advantage. ponytail: Forceful Blow's "you can move half your Speed toward it"
 * isn't granted.
 */
export async function brutalStrikeAsk(cid: string, encounter: Encounter, char: Character, attacker: Participant | undefined, ability: string, targetName: string): Promise<BrutalBlow | undefined> {
  const turn = `${encounter.currentRound?.number ?? 0}:${char.id}`;
  if (!attacker || ability !== 'str' || !hasFeature(char, 'Brutal Strike') || !attacker.activeEffects.includes(RECKLESS)) return undefined;
  if (encounter.currentActor?.id !== attacker.id || attacker.brutalStrikeTurn === turn) return undefined;
  const picked = await offerReaction(cid, char.id, BLOWS.map(blow => ({ spellName: blow, kind: 'brutalStrike' as const, attackerName: char.name, targetName, sourceName: '1d10' })));
  const blow = BLOWS.find(b => b === picked);
  if (blow) attacker.brutalStrikeTurn = turn;
  return blow;
}

/** The blow's effect on a hit (the 1d10 is the caller's, in the damage roll). */
export async function brutalBlowLands(cid: string, char: Character, targetId: string, blow: BrutalBlow, push: (ft: number) => void, round: number): Promise<void> {
  if (blow === 'Forceful Blow') { push(15); return; }
  await registerSpellHooks(getStateEngine(cid), [{ type: 'speedModifier', bonusFt: -15, duration: { until: 'startOfCasterNextTurn' } }], 'Hamstring Blow', {
    ownerId: targetId, casterId: char.id, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: round,
  });
}
