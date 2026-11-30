// Spells that end conditions (`cures` on the meta): Lesser Restoration's one of Blinded/Deafened/Paralyzed/Poisoned,
// Protection from Poison's Poisoned. A condition a spell is holding (a RecurringDamageHook tracking it: a save to end,
// a timer) ends with that spell's hold on the creature (endSpellEarly), so nothing puts it back or keeps rolling for it.
import type { Condition, Spell } from 'shared';
import { clearCondition, conditionsHolder } from '@/combat/runtime/statusEffects.ts';
import { endSpellEarly } from '@/combat/runtime/spellEnd.ts';
import { RecurringDamageHook } from '@/combat/stateEngine/hooks/RecurringDamageHook.ts';
import { campaignRoom, getStateEngine, io } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';

/** The curable conditions `targetId` has now, in the spell's own order. */
async function curable(cid: string, spell: Spell, targetId: string): Promise<Condition[]> {
  const has = (await conditionsHolder(cid, targetId))?.conditions?.map(c => c.name) ?? [];
  return (spell.combat?.cures?.conditions ?? []).filter(c => has.includes(c));
}

/** Why a cure-only spell (nothing else to do) is refused: no target has anything it can end. Undefined otherwise. */
export async function cureBlocker(cid: string, spell: Spell, targetIds: string[]): Promise<string | undefined> {
  const c = spell.combat;
  if (!c?.cures || c.hooks?.length || c.onHit?.length) return undefined; // it does more than cure: cast it anyway
  for (const id of targetIds) if ((await curable(cid, spell, id)).length) return undefined;
  return `Nothing for ${spell.name} to end there — it ends ${c.cures.conditions.join(', ')}.`;
}

/** Ends one condition on a creature, and the spell hold behind it if there is one. */
export async function cureCondition(cid: string, targetId: string, name: Condition): Promise<void> {
  for (const hook of getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage')) {
    if (hook instanceof RecurringDamageHook && hook.tracks(name)) await endSpellEarly(cid, hook);
  }
  await clearCondition(cid, targetId, name);
}

/** What a `cures` spell ends on each target: all its conditions, or (`one`) the pick, else the first it has. */
export async function cureSpellConditions(cid: string, spell: Spell, targetIds: string[], picked?: string): Promise<void> {
  const cures = spell.combat?.cures;
  if (!cures) return;
  for (const id of targetIds) {
    const has = await curable(cid, spell, id);
    const ending = cures.one ? [has.find(c => c === picked) ?? has[0]].filter((c): c is Condition => !!c) : has;
    for (const c of ending) await cureCondition(cid, id, c);
  }
}

/** `easesExhaustion` with no target carrying any Exhaustion: refused before the slot. */
export async function exhaustionBlocker(cid: string, spell: Spell, targetIds: string[]): Promise<string | undefined> {
  if (!spell.combat?.easesExhaustion) return undefined;
  for (const id of targetIds) if ((await getCharacter(cid, id))?.exhaustion) return undefined;
  return `No Exhaustion there for ${spell.name} to ease.`;
}

/** One level of Exhaustion off each hero targeted (Greater Restoration). */
export async function easeExhaustion(cid: string, spell: Spell, targetIds: string[]): Promise<void> {
  if (!spell.combat?.easesExhaustion) return;
  for (const id of targetIds) {
    if (!(await getCharacter(cid, id))?.exhaustion) continue;
    await updateCharacter(cid, id, c => ({ ...c, exhaustion: Math.max(0, (c.exhaustion ?? 0) - 1) }));
    io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: id }); // the sheet refetches
  }
}

