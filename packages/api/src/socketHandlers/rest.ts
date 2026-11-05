import { randomUUID } from 'node:crypto';
import { hasOriginFeat, rationCount, trySpendResource, FAST_CRAFTING_TABLE } from 'shared';
import type { WorldActor, Goal, RestChoice } from 'shared';
import { io, campaignRoom, playerSocketIds } from '../state.ts';
import { openPoll, openPollOf, type PollResult } from '../polls.ts';
import { getCharacter, listCharacters, loadPartyAllies, updateCharacter, getConfig, readWorldState, writeWorldState, readCampaignFile, readGoals, writeGoals, updateWorldMap } from '../storage.ts';
import { broadcastWorldMap, exhaustionDeath } from './worldMap.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { generateWorldState, tickWorldNarrative } from '../session-processor/imagePrompts.ts';
import { factionsDigest } from '../worldGen.ts';
import { advanceClock } from '../effects.ts';
import { applyLongRest, applyShortRest, offlineHitDiceToSpend, restDurationHours } from '../rest.ts';
import { logError } from '../logger.ts';
import { endWildShape } from '../combat/runtime/wildShape.ts';
import { endSummon } from '../combat/runtime/summons.ts';
import { fillResolve } from '@/combat/runtime/resolve.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';

export function registerRestHandlers(ctx: JoinContext): void {
  // A rest is a party poll (polls.ts): everyone online answers with their own choices, and it waits for all of them.
  ctx.socket.on('rest:open', () => {
    if (!inSession(ctx) || openPollOf(ctx.campaignId, 'rest')) return;
    void openPoll(ctx.campaignId, { kind: 'rest', question: 'Rest', options: ['answer'], rule: 'all', timeoutSecs: null })
      .then(r => r.outcome === 'decided' ? resolveRest(ctx.campaignId, restChoices(r.answers)) : undefined);
  });
}

/** Each answer's form, kept to the fields a rest reads — it arrived from a socket. */
function restChoices(answers: PollResult['answers']): Map<string, RestChoice> {
  const out = new Map<string, RestChoice>();
  for (const [id, { payload }] of answers) {
    const p = (payload ?? {}) as Partial<RestChoice>;
    out.set(id, {
      resting: !!p.resting, restType: p.restType === 'long' ? 'long' : 'short', hitDiceSpent: Math.max(0, Math.floor(Number(p.hitDiceSpent) || 0)),
      ...(p.hitDiceSpentBySize && typeof p.hitDiceSpentBySize === 'object' && !Array.isArray(p.hitDiceSpentBySize)
        ? { hitDiceSpentBySize: Object.fromEntries(Object.entries(p.hitDiceSpentBySize)
          .filter(([size, count]) => ['6', '8', '10', '12'].includes(size) && typeof count === 'number' && Number.isFinite(count))
          .map(([size, count]) => [size, Math.max(0, Math.floor(count))])) } : {}),
      ...(typeof p.craftedItem === 'string' && p.craftedItem ? { craftedItem: p.craftedItem } : {}),
      ...(p.grantInspiration ? { grantInspiration: true } : {}),
    });
  }
  return out;
}

/** Applies a rest every online party member answered. */
export async function resolveRest(campaignId: string, votes: Map<string, RestChoice>): Promise<void> {
  const party = await listCharacters(campaignId);

  const restingEntries = [...votes.entries()].filter(([, v]) => v.resting);
  const hours = restingEntries.length === 0 ? 0 : Math.max(...restingEntries.map(([id, v]) => {
    const char = party.find(c => c.id === id);
    return char ? restDurationHours(char, v.restType) : 0;
  }));
  const longRestHappened = restingEntries.some(([, v]) => v.restType === 'long');

  let worldEvents: string | undefined;
  if (hours > 0) {
    // Straight onto the clock — a [[CLOCK]] tag would share the turn's time with whatever the game measured before it.
    await advanceClock(campaignId, hours * 3600);
  }
  if (longRestHappened) {
    // Summons that last until a Long Rest (Wild Companion's familiar) — the Long Rest is campaign-wide, so all of them.
    for (const ally of (await loadPartyAllies(campaignId)).filter(a => a.endsOnLongRest)) await endSummon(campaignId, ally.id);
    worldEvents = await tickWorldForRest(campaignId, hours);
    // A Long Rest refreshes every group's march. ponytail: the rest vote is campaign-wide, so all
    // tracks reset; per-group rests would reset only the resters' tracks.
    await updateWorldMap(campaignId, map => { map.marchHours = {}; });
    await broadcastWorldMap(campaignId);
  }

  for (const [charId, choice] of votes) {
    let char = party.find(c => c.id === charId);
    if (!char) continue;

    if (!choice.resting) {
      io.to(campaignRoom(campaignId)).emit('rest:result', { characterId: charId, characterName: char.name, resting: false, restType: choice.restType });
      continue;
    }

    // A rest outlasts Wild Shape (at most 10 hours), and Hit Dice read the druid's own Con, not a Beast's.
    if (char.wildShape) { await endWildShape(campaignId, charId); char = (await getCharacter(campaignId, charId)) ?? char; }
    const outcome = choice.restType === 'long' ? applyLongRest(char) : applyShortRest(char, choice.hitDiceSpent, choice.hitDiceSpentBySize);
    await updateCharacter(campaignId, charId, fresh => ({ ...fresh, ...outcome }));
    if (!char.deathState) await exhaustionDeath(campaignId, { ...char, ...outcome });
    if (choice.restType === 'long') await resourcefulResolve(campaignId, char);

    // Origin feat Crafter: Fast Crafting, Long Rest only — one item from the table, gone at the next one.
    if (choice.restType === 'long' && choice.craftedItem && hasOriginFeat(char, 'Crafter') && (FAST_CRAFTING_TABLE as readonly string[]).includes(choice.craftedItem)) {
      const charWithOutcome = { ...char, resourceUses: outcome.resourceUses };
      const nextResourceUses = trySpendResource(charWithOutcome, 'fastCrafting');
      if (nextResourceUses) {
        const item = {
          id: randomUUID(), type: 'consumable' as const, name: choice.craftedItem,
          description: 'Fast-crafted with Crafter. Vanishes at your next Long Rest.',
          quantity: 1, effect: '', actionCost: 'action' as const, expiresOnLongRest: true,
        };
        await updateCharacter(campaignId, charId, fresh => ({
          ...fresh, resourceUses: nextResourceUses, inventory: [...(fresh.inventory ?? []), item],
        }));
        outcome.resourceUses = nextResourceUses;
        const sid = playerSocketIds.get(charId);
        if (sid) io.to(sid).emit('character:inventory:add', [item]);
      }
    }

    // Origin feat Musician: once per Short or Long Rest, grant Heroic Inspiration (a full Resolve meter) to up to
    // Proficiency Bonus other party members. ponytail: no "who's in earshot" targeting — grants
    // to the first N other party members in roster order; upgrade if manual ally-picking matters.
    if (choice.grantInspiration && hasOriginFeat(char, 'Musician')) {
      const charWithOutcome = { ...char, resourceUses: outcome.resourceUses };
      const nextResourceUses = trySpendResource(charWithOutcome, 'musicianPerformance');
      if (nextResourceUses) {
        outcome.resourceUses = nextResourceUses;
        const recipients = party.filter(c => c.id !== charId).slice(0, char.proficiencyBonus ?? 2);
        for (const ally of recipients) await fillResolve(campaignId, ally.id, 'Musician');
      }
    }

    io.to(campaignRoom(campaignId)).emit('rest:result', {
      characterId: charId, characterName: char.name, resting: true, restType: choice.restType,
      hpGained: outcome.hpGained, currentHp: outcome.currentHp, maxHp: outcome.maxHp,
      spellSlotsUsed: outcome.spellSlotsUsed, pactSlotsUsed: outcome.pactSlotsUsed,
      resourceUses: outcome.resourceUses,
      worldEvents,
      ...(choice.restType === 'long' ? { hungry: rationCount(char) === 0, exhaustion: outcome.exhaustion ?? char.exhaustion ?? 0 } : {}),
    });
  }

  // Offline party members rest with everyone else: the same rest (a Long Rest if anyone took one),
  // and on a Short Rest they spend Hit Dice as offlineHitDiceToSpend picks.
  if (!restingEntries.length) return;
  const restType = longRestHappened ? 'long' : 'short';
  for (let char of party.filter(c => !votes.has(c.id))) {
    if (char.wildShape) { await endWildShape(campaignId, char.id); char = (await getCharacter(campaignId, char.id)) ?? char; }
    const outcome = restType === 'long' ? applyLongRest(char) : applyShortRest(char, offlineHitDiceToSpend(char));
    await updateCharacter(campaignId, char.id, fresh => ({ ...fresh, ...outcome }));
    if (!char.deathState) await exhaustionDeath(campaignId, { ...char, ...outcome });
    if (restType === 'long') await resourcefulResolve(campaignId, char);
    io.to(campaignRoom(campaignId)).emit('rest:result', {
      characterId: char.id, characterName: char.name, resting: true, restType,
      ...(outcome.hpGained !== undefined ? { hpGained: outcome.hpGained } : {}), currentHp: outcome.currentHp, maxHp: outcome.maxHp,
      spellSlotsUsed: outcome.spellSlotsUsed, pactSlotsUsed: outcome.pactSlotsUsed,
      resourceUses: outcome.resourceUses,
      ...(restType === 'long' ? { hungry: rationCount(char) === 0, exhaustion: outcome.exhaustion ?? char.exhaustion ?? 0 } : {}),
    });
  }
}

/** Human species trait Resourceful (2024 PHB): Heroic Inspiration — a full Resolve meter — on finishing a Long Rest. */
async function resourcefulResolve(campaignId: string, char: { id: string; species?: string | undefined }): Promise<void> {
  if (char.species === 'Human') await fillResolve(campaignId, char.id, 'Resourceful');
}

/**
 * Pure milestone/day-threshold advancement, no I/O — mutates `actors`/`goals` in place and
 * returns the newly-crossed-milestone/succeeded messages for narration. Split out from
 * tickWorldForRest so this logic is unit-testable without an LLM call — see
 * rest.advanceWorldActorGoals.selfcheck.ts.
 */
export function advanceWorldActorGoals(actors: WorldActor[], goals: Goal[], hours: number): string[] {
  const newlyCompleted: string[] = [];
  for (const actor of actors) {
    if (actor.status !== 'active') continue;
    const goal = goals.find(g => g.id === actor.goalId);
    if (!goal) continue;

    goal.daysElapsed = (goal.daysElapsed ?? 0) + hours / 24;
    for (const ms of goal.milestones) {
      if (!ms.completed && ms.day !== undefined && goal.daysElapsed >= ms.day) {
        ms.completed = true;
        ms.completedOnDay = Math.floor(goal.daysElapsed);
        newlyCompleted.push(`${actor.name}: ${ms.description}`);
      }
    }
    const next = goal.milestones.find(m => !m.completed);
    if (next) {
      actor.currentStatus = `Working toward: ${next.description}`;
    } else if (goal.totalDays !== undefined && goal.daysElapsed >= goal.totalDays) {
      actor.status = 'succeeded';
      goal.status = 'succeeded';
      actor.currentStatus = `Has achieved their ultimate goal: ${goal.description}`;
      newlyCompleted.push(`⚠️ ${actor.name} HAS SUCCEEDED: ${goal.description}`);
    }
  }
  return newlyCompleted;
}

/** Advances the background actor/world-narrative clock (ported from the old long-rest route) and returns the "while you slept" text, if any. */
export async function tickWorldForRest(campaignId: string, hours: number): Promise<string | undefined> {
  try {
    let state = await readWorldState(campaignId);
    const config = await getConfig();
    const adapter = getFeatureProvider(config, 'worldStateAdvance');

    if (!state) {
      // Campaign worlds make this in background pass 2 (worldGen.ts); this covers the rest.
      const [worldMd, factionsMd] = await Promise.all([readCampaignFile(campaignId, 'world.md'), factionsDigest(campaignId)]);
      state = await generateWorldState(campaignId, worldMd ?? '', factionsMd, adapter);
      if (state) { state.dayNumber = 1; state.totalHoursElapsed = 0; }
    }
    if (!state) return undefined;

    state.totalHoursElapsed += hours;
    state.dayNumber = Math.floor(state.totalHoursElapsed / 24) + 1;

    const goals = await readGoals(campaignId);
    const newlyCompleted = advanceWorldActorGoals(state.actors, goals, hours);
    await writeGoals(campaignId, goals);

    const worldMd = await readCampaignFile(campaignId, 'world.md');
    const worldEvents = await tickWorldNarrative(state, hours, worldMd ?? '', newlyCompleted, adapter, goals);
    await writeWorldState(campaignId, state);
    return worldEvents ?? undefined;
  } catch (err) {
    logError('socketHandlers/rest:tickWorldForRest', err);
    return undefined;
  }
}
