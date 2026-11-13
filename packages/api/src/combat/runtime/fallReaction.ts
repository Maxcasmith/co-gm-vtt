import { classLevel, hasFeature, spellRangeFeet, type Spell } from 'shared';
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
 * casts. The spell's hooks land on the faller (not the caster); the damage roll that follows reads them. A falling
 * monk with Slow Fall (Monk 4) is offered it in the same sidebar. Returns the falling damage Slow Fall takes off (0).
 */
export async function offerFallReactions(cid: string, faller: Participant, fellFt: number): Promise<number> {
  const encounter = fightOf(cid, faller.id);
  if (!encounter) return 0;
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
    // Slow Fall: the monk's own fall only.
    const slowFall = reactor.id === faller.id && hasFeature(char, 'Slow Fall') ? 5 * classLevel(char, 'Monk') : 0;
    if (!spells.length && !slowFall) continue;

    const picked = await offerReaction(cid, reactor.id, [
      ...spells.map(spell => ({
        spellName: spell.name, slotLevel: spell.level, kind: 'fall' as const, attackerName: faller.name, sourceName: `a ${fellFt} ft fall`, targetName: faller.name,
      })),
      ...(slowFall ? [{ spellName: 'Slow Fall', slotLevel: 0, kind: 'slowFall' as const, attackerName: faller.name, sourceName: `${fellFt} ft`, targetName: faller.name, attackTotal: slowFall }] : []),
    ]);
    if (slowFall && picked === 'Slow Fall') {
      if (!fightOf(cid, reactor.id) || !reactor.trySpend('reaction')) return 0;
      emitResources(cid, reactor);
      void postChat(cid, { text: `${reactor.name} uses Slow Fall: ${slowFall} less falling damage.`, senderName: 'System', timestamp: Date.now() }, [reactor.id]);
      return slowFall;
    }
    const spell = spells.find(s => s.name === picked);
    if (!spell) continue;
    // Re-check after the await — the player spent the whole window deciding.
    if (!fightOf(cid, reactor.id) || !reactor.hasResource('reaction')) return 0;
    if (await trySpendSpellCast(cid, reactor.id, char, spell.level, spell.name)) continue;
    reactor.trySpend('reaction');
    emitResources(cid, reactor);
    await registerSpellHooks(engine, spell.combat?.hooks ?? [], spell.name, {
      ownerId: faller.id, casterId: reactor.id, casterLevel: char.level ?? 1, slotLevel: spell.level,
      currentRound: encounter.currentRound?.number ?? 1, currentWorldTimeSecs: await getWorldTimeSecs(cid),
    });
    void postChat(cid, { text: `${reactor.name} casts ${spell.name}: ${faller.name} drifts down.`, senderName: 'System', timestamp: Date.now() }, [reactor.id]);
    return 0;
  }
  return 0;
}
