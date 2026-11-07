import { applyRestChoices, rationCount, restChoiceFeatures, restChoicesError } from 'shared';
import type { RestChoiceAnswer } from 'shared';
import type { WorldActor, Goal, RestChoice } from 'shared';
import { io, campaignRoom } from '../state.ts';
import { openPoll, openPollOf, type PollResult } from '../polls.ts';
import { getCharacter, listCharacters, loadPartyAllies, updateCharacter, getConfig, readWorldState, writeWorldState, readCampaignFile, readGoals, writeGoals, updateWorldMap } from '../storage.ts';
import { broadcastWorldMap, exhaustionDeath } from './worldMap.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { generateWorldState, tickWorldNarrative } from '../session-processor/imagePrompts.ts';
import { factionsDigest } from '../worldGen.ts';
import { advanceClock } from '../effects.ts';
import { applyLongRest, applyShortRest, offlineHitDiceToSpend, restDurationHours } from '../rest.ts';
import { logError } from '../logger.ts';
import { endSummon } from '../combat/runtime/summons.ts';
import { AFTER_REST, BEFORE_REST } from '../restHooks.ts';
import { ALL_SPELLS } from '../routes/spells.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';

export function registerRestHandlers(ctx: JoinContext): void {
  // A rest is a party poll (polls.ts): everyone online answers with their own choices, and it waits for all of them.
  ctx.socket.on('rest:open', () => {
    if (!inSession(ctx) || openPollOf(ctx.campaignId, 'rest')) return;
    void openPoll(ctx.campaignId, { kind: 'rest', question: 'Rest', options: ['answer'], rule: 'all', timeoutSecs: null })
      .then(r => r.outcome === 'decided' ? resolveRest(ctx.campaignId, restChoices(r.answers)) : undefined);
  });

  // The after-rest overlay: re-derive what this character may change, check every pick against it, apply, and close it.
  ctx.socket.on('rest:choices:submit', ({ answer }) => {
    void (async () => {
      const refuse = (error: string) => ctx.socket.emit('rest:choices:result', { ok: false, error });
      const char = await getCharacter(ctx.campaignId, ctx.charId);
      const pending = char?.pendingRestChoices;
      if (!char || !pending) return refuse('Nothing to change right now');
      const parsed = restAnswer(answer);
      if (!parsed) return refuse('Malformed answer');
      const features = restChoiceFeatures(char, pending.restType, ALL_SPELLS).filter(f => pending.keys.includes(f.key));
      const error = restChoicesError(features, parsed);
      if (error) return refuse(error);
      const patch = applyRestChoices(char, features, parsed, ALL_SPELLS);
      await updateCharacter(ctx.campaignId, ctx.charId, fresh => {
        const { pendingRestChoices: _done, ...rest } = fresh;
        return { ...rest, ...patch };
      });
      ctx.socket.emit('rest:choices:result', { ok: true });
      io.to(campaignRoom(ctx.campaignId)).emit('rest:choices:waiting', { characterName: char.name, waiting: false });
    })();
  });
}

/** The overlay's answer, kept to its shape — it arrived from a socket. */
function restAnswer(raw: unknown): RestChoiceAnswer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: RestChoiceAnswer = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) return null;
    if (value.every(v => typeof v === 'number' && Number.isFinite(v))) out[key] = value as number[];
    else if (value.every(v => typeof v === 'string' || v === null)) out[key] = value as (string | null)[];
    else return null;
  }
  return out;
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

    for (const hook of BEFORE_REST) char = await hook({ campaignId, char, restType: choice.restType });
    const outcome = choice.restType === 'long' ? applyLongRest(char) : applyShortRest(char, choice.hitDiceSpent, choice.hitDiceSpentBySize, false);
    await updateCharacter(campaignId, charId, fresh => ({ ...fresh, ...outcome }));
    if (!char.deathState) await exhaustionDeath(campaignId, { ...char, ...outcome });
    for (const hook of AFTER_REST) await hook({ campaignId, char, restType: choice.restType, party, choice, outcome });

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
    for (const hook of BEFORE_REST) char = await hook({ campaignId, char, restType });
    const outcome = restType === 'long' ? applyLongRest(char) : applyShortRest(char, offlineHitDiceToSpend(char));
    await updateCharacter(campaignId, char.id, fresh => ({ ...fresh, ...outcome }));
    if (!char.deathState) await exhaustionDeath(campaignId, { ...char, ...outcome });
    for (const hook of AFTER_REST) await hook({ campaignId, char, restType, party, outcome });
    io.to(campaignRoom(campaignId)).emit('rest:result', {
      characterId: char.id, characterName: char.name, resting: true, restType,
      ...(outcome.hpGained !== undefined ? { hpGained: outcome.hpGained } : {}), currentHp: outcome.currentHp, maxHp: outcome.maxHp,
      spellSlotsUsed: outcome.spellSlotsUsed, pactSlotsUsed: outcome.pactSlotsUsed,
      resourceUses: outcome.resourceUses,
      ...(restType === 'long' ? { hungry: rationCount(char) === 0, exhaustion: outcome.exhaustion ?? char.exhaustion ?? 0 } : {}),
    });
  }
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
