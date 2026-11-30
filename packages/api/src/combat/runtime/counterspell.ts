// Interrupting a spell (2024 Counterspell, meta `counters`): when a creature casts a spell — a special action named for one
// (findSpell) — each hero hostile to it who knows a `counters` spell, can see it within `counters.rangeFt` and has a
// Reaction and a slot is offered it. Taken: the Reaction and the slot are spent, the caster makes a Constitution save
// against the hero's spell save DC, and on a failure its spell does nothing. One attempt per spell cast.
import type { Spell } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import type { Participant } from '@/domain/encounter.ts';
import { findSpell } from '@/routes/spells.ts';
import { canSee, withinFt } from '@/combat/runtime/proximity.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { spellCastBlocker, trySpendSpellCast } from '@/combat/runtime/resources.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { spellSaveDc } from '@/combat/stateEngine/hooks/DcModifierHook.ts';
import { rollSavingThrow, emitCombatRoll } from '@/combat/runtime/rolls.ts';
import { postChat } from '@/partyGroups.ts';

/** Whether `caster`'s spell `spellName` is countered — asked before it resolves. False for anything that isn't a spell. */
export async function counterspelled(cid: string, caster: Participant, spellName: string): Promise<boolean> {
  if (!findSpell(spellName)) return false;
  const fight = fightOf(cid, caster.id);
  if (!fight) return false;
  const engine = getStateEngine(cid);
  for (const hero of fight.hostilesOf(caster)) {
    if (!hero.isPlayer || hero.isDown() || !hero.hasResource('reaction') || engine.hasHookOwnedBy(hero.id, 'reactionLock')) continue;
    const char = await getCharacter(cid, hero.id);
    const counter = (char?.spells ?? []).map(n => findSpell(n)).find((s): s is Spell => !!s?.combat?.counters);
    if (!char || !counter) continue;
    if (!withinFt(cid, hero.id, caster.id, counter.combat!.counters!.rangeFt) || !canSee(cid, hero.id, caster.id)) continue;
    if (spellCastBlocker(char, counter.level, counter.name)) continue;
    const picked = await offerReaction(cid, hero.id, [{ spellName: counter.name, kind: 'counter', attackerName: caster.name, sourceName: spellName }]);
    if (picked !== counter.name || !fightOf(cid, hero.id) || !hero.hasResource('reaction')) continue; // re-checked after the wait
    if (await trySpendSpellCast(cid, hero.id, char, counter.level, counter.name)) continue;
    hero.trySpend('reaction');
    emitResources(cid, hero);
    const dc = spellSaveDc(engine, char, counter.name);
    const { saved, breakdown } = await rollSavingThrow(cid, caster.id, 'con', dc, [], [], true);
    emitCombatRoll(cid, caster.id, { actorName: caster.name, label: `CON save vs ${counter.name}`, dc, success: saved, breakdown });
    void postChat(cid, { text: saved ? `${caster.name} pushes ${spellName} through ${hero.name}'s ${counter.name}.` : `${hero.name}'s ${counter.name} unravels ${caster.name}'s ${spellName}.`, senderName: 'Combat', timestamp: Date.now() }, [hero.id]);
    return !saved;
  }
  return false;
}
