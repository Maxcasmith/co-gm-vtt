import type { ReactionOfferOption, SaveContext } from 'shared';
import { hasFeature } from 'shared';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { seesWithin } from '@/combat/stateEngine/hooks/RerollOfferHook.ts';
import { fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { rollDice } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';

const NAME = 'Countercharm';
const RANGE_FT = 30;
const AGAINST = ['Charmed', 'Frightened'];

/**
 * Bard 7 Countercharm (2024 PHB): when you or a creature within 30 feet fails a save against an effect that applies
 * Charmed or Frightened, take a Reaction to have the save rerolled with Advantage. Offered from the after-save broker
 * (RerollOfferHook, beside Silvery Barbs) for the bard's own side only. ponytail: only saves rolled through the spell-save
 * loop carry their conditions (SaveContext.againstConditions) — a re-save at a turn's end isn't offered.
 */
export async function countercharmOffer(
  sv: SaveContext, ownerId: string, engine: StateEngine,
): Promise<{ options: ReactionOfferOption[]; settle: (picked: string) => Promise<void> } | undefined> {
  const cid = engine.campaignId;
  const fight = fightOf(cid, ownerId);
  const owner = fight?.findParticipant(ownerId);
  const roller = fight?.findParticipant(sv.targetId);
  if (!fight || !owner || !roller || roller.teamId !== owner.teamId || roller.isDead()) return undefined;
  if (sv.autoSucceeds || sv.total >= sv.dc || !sv.againstConditions?.some(c => AGAINST.includes(c))) return undefined;
  const char = await getCharacter(cid, ownerId);
  if (!char || !hasFeature(char, NAME)) return undefined;
  if (sv.targetId !== ownerId && !seesWithin(cid, ownerId, sv.targetId, RANGE_FT)) return undefined;

  const options: ReactionOfferOption[] = [{
    spellName: NAME, key: NAME, kind: 'countercharm', attackerName: roller.name, targetName: sv.targetId === ownerId ? 'you' : roller.name,
    sourceName: `${sv.ability.toUpperCase()} save against ${sv.spellName}`, attackTotal: sv.total, roll: { d20: sv.d20, total: sv.total },
  }];
  const settle = async (picked: string) => {
    if (picked !== NAME || !fightOf(cid, ownerId) || !owner.trySpend('reaction')) return;
    emitResources(cid, owner);
    const [a, b] = [rollDice('1d20'), rollDice('1d20')];
    sv.d20 = Math.max(a, b);
    sv.total = sv.d20 + sv.saveBonus;
    sv.saved = sv.total >= sv.dc;
    void postChat(cid, { text: `${owner.name}'s Countercharm: ${roller.name} rerolls with Advantage (${a}, ${b}) — ${sv.saved ? 'and shakes it off' : 'and still fails'}.`, senderName: 'System', timestamp: Date.now() }, [ownerId]);
  };
  return { options, settle };
}
