// Per-character steps around a rest (socketHandlers/rest.ts resolveRest). BEFORE_REST runs before the rest's
// outcome is worked out and may return a fresh copy of the character; AFTER_REST runs once the outcome is saved
// and may change `ctx.outcome` (what rest:result reports). Campaign-wide steps (summons, the world tick) stay
// in resolveRest. Offline party members run these too, with no `choice`.
import { randomUUID } from 'node:crypto';
import type { Character, RestChoice } from 'shared';
import { hasOriginFeat, restChoiceFeatures, trySpendResource, FAST_CRAFTING_TABLE } from 'shared';
import { io, campaignRoom, playerSocketIds } from './state.ts';
import { getCharacter, updateCharacter } from './storage.ts';
import { endWildShape } from './combat/runtime/wildShape.ts';
import { fillResolve } from '@/combat/runtime/resolve.ts';
import type { RestOutcome } from './rest.ts';
import { ALL_SPELLS } from './routes/spells.ts';
import { workOn } from './socketHandlers/crafting.ts';
import { rechargeAll } from './combat/runtime/magicItems.ts';
import { expirePotions } from './combat/runtime/potions.ts';
import { getWorldTimeSecs } from './combat/runtime/environment.ts';
import { endUntilLongRest } from '@/combat/runtime/selfSave.ts';
import { easeRevival } from '@/combat/runtime/raiseDead.ts';

export interface BeforeRestCtx { campaignId: string; char: Character; restType: 'short' | 'long' }
export interface AfterRestCtx extends BeforeRestCtx { party: Character[]; choice?: RestChoice | undefined; outcome: RestOutcome }

export const BEFORE_REST: ((ctx: BeforeRestCtx) => Promise<Character>)[] = [
  // A rest outlasts Wild Shape (at most 10 hours), and Hit Dice read the druid's own Con, not a Beast's.
  async ({ campaignId, char }) => {
    if (!char.wildShape) return char;
    await endWildShape(campaignId, char.id);
    return (await getCharacter(campaignId, char.id)) ?? char;
  },
];

export const AFTER_REST: ((ctx: AfterRestCtx) => Promise<void>)[] = [
  // What lasts until a Long Rest ends with one (Contact Other Plane's Incapacitated).
  async ({ campaignId, char, restType }) => {
    if (restType === 'long') { await endUntilLongRest(campaignId, char.id); await easeRevival(campaignId, char.id); } // and Raise Dead's toll eases
  },
  // An elixir lasts until a Long Rest (Alchemy, combat/runtime/potions.ts); the rest's own hours ran the clock on the rest.
  async ({ campaignId, char, restType }) => {
    if (restType === 'long') await expirePotions(campaignId, await getWorldTimeSecs(campaignId), [char.id]);
  },
  // The "level up only after a Long Rest" house rule (socketHandlers/levelUp.ts) counts the XP banked here.
  async ({ campaignId, char, restType }) => {
    if (restType === 'long') await updateCharacter(campaignId, char.id, fresh => ({ ...fresh, xpAtLastLongRest: fresh.xp ?? 0 }));
  },
  // Human species trait Resourceful (2024 PHB): Heroic Inspiration — a full Resolve meter — on finishing a Long Rest.
  async ({ campaignId, char, restType }) => {
    if (restType === 'long' && char.species === 'Human') await fillResolve(campaignId, char.id, 'Resourceful');
  },
  // Origin feat Crafter: Fast Crafting, Long Rest only — one item from the table, gone at the next one.
  async ({ campaignId, char, restType, choice, outcome }) => {
    const name = choice?.craftedItem;
    if (restType !== 'long' || !name || !hasOriginFeat(char, 'Crafter') || !(FAST_CRAFTING_TABLE as readonly string[]).includes(name)) return;
    const nextResourceUses = trySpendResource({ ...char, resourceUses: outcome.resourceUses }, 'fastCrafting');
    if (!nextResourceUses) return;
    const item = {
      id: randomUUID(), type: 'consumable' as const, name,
      description: 'Fast-crafted with Crafter. Vanishes at your next Long Rest.',
      quantity: 1, effect: '', actionCost: 'action' as const, expiresOnLongRest: true,
    };
    await updateCharacter(campaignId, char.id, fresh => ({ ...fresh, resourceUses: nextResourceUses, inventory: [...(fresh.inventory ?? []), item] }));
    outcome.resourceUses = nextResourceUses;
    const sid = playerSocketIds.get(char.id);
    if (sid) io.to(sid).emit('character:inventory:add', [item]);
  },
  // Origin feat Musician: once per Short or Long Rest, grant Heroic Inspiration (a full Resolve meter) to up to
  // Proficiency Bonus other party members. ponytail: no "who's in earshot" targeting — grants
  // to the first N other party members in roster order; upgrade if manual ally-picking matters.
  async ({ campaignId, char, party, choice, outcome }) => {
    if (!choice?.grantInspiration || !hasOriginFeat(char, 'Musician')) return;
    const nextResourceUses = trySpendResource({ ...char, resourceUses: outcome.resourceUses }, 'musicianPerformance');
    if (!nextResourceUses) return;
    outcome.resourceUses = nextResourceUses;
    const recipients = party.filter(c => c.id !== char.id).slice(0, char.proficiencyBonus ?? 2);
    for (const ally of recipients) await fillResolve(campaignId, ally.id, 'Musician');
  },
  // Magic items' charges (combat/runtime/magicItems.ts): dawns passed, and the rest's own recharge.
  async ({ campaignId, char, restType }) => { await rechargeAll(campaignId, char.id, restType); },
  // Study and crafting (rules/spellScrolls.ts, rules/crafting.ts): the hours of this rest the player put into a project.
  // A finished copy is in the spellbook before the after-rest overlay below reads it, so it can be prepared straight away.
  async ({ campaignId, char, restType, choice }) => {
    if (choice?.study) await workOn(campaignId, char, choice.study.projectId, choice.study.hours, restType);
  },
  // Last: an online character with something to change on this rest (rules/restChoices.ts) gets the after-rest
  // overlay — it stays open until they Cancel or Confirm (rest:choices:submit). Offline ones keep what they had.
  async ({ campaignId, char, restType, choice }) => {
    if (!choice) return;
    const updated = await updateCharacter(campaignId, char.id, fresh => {
      const { pendingRestChoices: _old, ...rest } = fresh;
      const keys = restChoiceFeatures(fresh, restType, ALL_SPELLS).map(f => f.key);
      return keys.length ? { ...rest, pendingRestChoices: { restType, keys } } : rest;
    });
    io.to(campaignRoom(campaignId)).emit('rest:choices:waiting', { characterName: char.name, waiting: !!updated?.pendingRestChoices });
  },
];
