import { spellRangeFeet, type Spell } from 'shared';
import { feetApart } from './proximity.ts';
import { fightOf, getStateEngine, positionsOf } from '../../state.ts';
import { getCharacter } from '../../storage.ts';
import { findSpell } from '../../routes/spells.ts';
import { postChat } from '../../partyGroups.ts';
import type { Participant } from '../../domain/encounter.ts';
import { offerReaction } from '../stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '../stateEngine/registerSpellHooks.ts';
import { restrictionsOf } from '../conditions/restrictions.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { spellCastBlocker, trySpendSpellCast } from './resources.ts';
import { conditionsHolder } from './statusEffects.ts';
import { getWorldTimeSecs } from './environment.ts';
import { emitResources } from './shared.ts';

/**
 * `faller` is about to fall `fellFt` (Feather Fall's trigger): every player on its side who knows a reaction spell
 * that answers a fall and has the Reaction, the range and the means is offered it, one after another until someone
 * casts. The spell's hooks land on the faller (not the caster); the damage roll that follows reads them.
 */
export async function offerFallReactions(cid: string, faller: Participant, fellFt: number): Promise<void> {
  const encounter = fightOf(cid, faller.id);
  if (!encounter) return;
  const engine = getStateEngine(cid);
  const fallerPos = positionsOf(cid, faller.id)[tokenKey(faller)];

  for (const reactor of encounter.turnOrder) {
    if (!reactor.isPlayer || reactor.teamId !== faller.teamId || reactor.isDown() || !reactor.hasResource('reaction')) continue;
    if (engine.hasHookOwnedBy(reactor.id, 'reactionLock')) continue;
    if (restrictionsOf((await conditionsHolder(cid, reactor.id))?.conditions).noReactions) continue;
    const char = await getCharacter(cid, reactor.id);
    if (!char) continue;
    const reactorPos = positionsOf(cid, reactor.id)[tokenKey(reactor)];

    // Every falling spell this reactor could cast goes in one sidebar.
    const spells = (char.spells ?? []).map(n => findSpell(n)).filter((spell): spell is Spell => {
      if (spell?.combat?.reactionTrigger?.on !== 'falling' || engine.hooksFrom(faller.id, spell.name).some(h => h.kind)) return false; // already carrying it (a spent spell's expiry timer has no kind)
      if (spellCastBlocker(char, spell.level, spell.name)) return false; // offered only when it can be cast: a slot, its components
      const range = spellRangeFeet(spell, char.level);
      return !(range > 0 && range !== Infinity && fallerPos && reactorPos
        && (feetApart(cid, reactor.id, faller.id) ?? Math.max(Math.abs(fallerPos.gx - reactorPos.gx), Math.abs(fallerPos.gy - reactorPos.gy)) * 5) > range); // from where it starts to fall
    });
    if (!spells.length) continue;

    const picked = await offerReaction(cid, reactor.id, spells.map(spell => ({
      spellName: spell.name, slotLevel: spell.level, kind: 'fall' as const, attackerName: faller.name, sourceName: `a ${fellFt} ft fall`, targetName: faller.name,
    })));
    const spell = spells.find(s => s.name === picked);
    if (!spell) continue;
    // Re-check after the await — the player spent the whole window deciding.
    if (!fightOf(cid, reactor.id) || !reactor.hasResource('reaction')) return;
    if (await trySpendSpellCast(cid, reactor.id, char, spell.level, spell.name)) continue;
    reactor.trySpend('reaction');
    emitResources(cid, reactor);
    await registerSpellHooks(engine, spell.combat?.hooks ?? [], spell.name, {
      ownerId: faller.id, casterId: reactor.id, casterLevel: char.level ?? 1, slotLevel: spell.level,
      currentRound: encounter.currentRound?.number ?? 1, currentWorldTimeSecs: await getWorldTimeSecs(cid),
    });
    void postChat(cid, { text: `${reactor.name} casts ${spell.name}: ${faller.name} drifts down.`, senderName: 'System', timestamp: Date.now() }, [reactor.id]);
    return;
  }
}
