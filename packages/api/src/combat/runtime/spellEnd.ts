import { fightOf, getStateEngine } from '../../state.ts';
import { postChat } from '../../partyGroups.ts';
import { breakConcentration, concentrationLinkOf } from './concentration.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';

/** What every early-ending spell effect on a creature can do: be torn down, and say who cast it. */
export interface EndableHook {
  ownerId: string;
  casterId: string;
  source: string;
  forceEnd(engine: ReturnType<typeof getStateEngine>): Promise<void>;
}

/** True when both are in the fight and on the same team — "you or your allies". */
export function sameTeam(cid: string, aId: string, bId: string): boolean {
  const fight = fightOf(cid, aId);
  const a = fight?.findParticipant(aId);
  const b = fight?.findParticipant(bId);
  return !!a && !!b && a.teamId === b.teamId;
}

/**
 * Ends one target's share of a spell early (Friends, Charm Person, Sleep, Tasha's Hideous Laughter,
 * Compelled Duel): the hook and whatever else the spell put on that creature goes, and the caster stops
 * concentrating once no target holds any of it. A hook that says so tells the target it was charmed.
 */
export async function endSpellEarly(cid: string, hook: EndableHook): Promise<void> {
  const engine = getStateEngine(cid);
  await hook.forceEnd(engine);
  engine.unregisterBySource(hook.ownerId, hook.source);
  const link = await concentrationLinkOf(cid, hook.casterId, hook.source);
  if (link && !link.targetIds.some(id => engine.hasHookFromSource(id, hook.source))) await breakConcentration(cid, hook.casterId);
  if (!(hook instanceof RecurringDamageHook) || !hook.revealsOnEnd) return;
  const who = fightOf(cid, hook.ownerId)?.findParticipant(hook.ownerId)?.name ?? hook.ownerId;
  const by = fightOf(cid, hook.casterId)?.findParticipant(hook.casterId)?.name ?? 'the caster';
  void postChat(cid, { text: `${who} realizes ${by} had charmed them.`, senderName: 'System', timestamp: Date.now() }, [hook.ownerId]);
}

/** Turn Undead: an effect that ends when its caster is Incapacitated — called whenever `casterId` gains an incapacitating condition. */
export async function endOnCasterIncapacitated(cid: string, casterId: string): Promise<void> {
  for (const hook of getStateEngine(cid).getHooksByKind('recurringDamage')) {
    if (hook instanceof RecurringDamageHook && hook.endsIfCasterIncapacitated && hook.casterId === casterId) await endSpellEarly(cid, hook);
  }
}
