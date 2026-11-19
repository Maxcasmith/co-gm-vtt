import type { Condition, TurnContext } from 'shared';
import { RESOLVE_MAX, hasHeroicInspiration, statMod } from 'shared';
import { applyHealingToPlayer } from '@/combat/runtime/damage.ts';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { clearCondition } from '@/combat/runtime/statusEffects.ts';
import { postChat } from '@/partyGroups.ts';
import { fightOf, playerSocketIds } from '@/state.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';

/** Champion 10 Heroic Warrior (2024 PHB): in combat, starting your turn without Heroic Inspiration gives it to you (a full Resolve meter). */
export class HeroicWarriorHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const char = await getCharacter(engine.campaignId, this.ownerId);
    if (!char || hasHeroicInspiration(char)) return;
    await updateCharacter(engine.campaignId, this.ownerId, c => ({ ...c, resolve: RESOLVE_MAX }));
  }
}

/** Champion 18 Survivor — Heroic Rally (2024 PHB): at the start of each of your turns, Bloodied (half your Hit Point maximum
 * or less) and not at 0 Hit Points, you regain 5 + your Constitution modifier. */
export class HeroicRallyHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const me = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    const char = await getCharacter(cid, this.ownerId);
    if (!me || !char || me.currentHp < 1 || me.currentHp > me.maxHp / 2) return;
    applyHealingToPlayer(cid, me, this.ownerId, Math.max(0, 5 + statMod(char.stats.con)), 'Heroic Rally', this.ownerId);
  }
}

/** Monk 10 Self-Restoration's order: the one that costs most first. */
const RESTORES: Condition[] = ['Frightened', 'Charmed', 'Poisoned'];

/**
 * Monk 10 Self-Restoration (2024 PHB): at the end of each of your turns, remove one of Charmed, Frightened or Poisoned from
 * yourself. A connected player picks from three tiles (the ones they don't have greyed out); an AI-run monk ends the first
 * it has, Frightened first. The no-Exhaustion-from-hunger half has no engine to touch — the food pot never gives Exhaustion.
 */
export class SelfRestorationHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, this.ownerId);
    const has = (n: Condition) => !!char?.conditions?.some(c => c.name === n);
    if (!char || !RESTORES.some(has)) return;
    const picked = playerSocketIds.get(this.ownerId) ? await offerReaction(cid, this.ownerId, RESTORES.map(n => ({
      spellName: n, key: n, kind: 'selfRestoration' as const, attackerName: char.name, sourceName: 'Self-Restoration', ...(has(n) ? {} : { locked: true }),
    }))) : undefined;
    const ended = picked !== undefined
      ? RESTORES.find(n => n === picked && has(n))
      : RESTORES.find(has);
    if (!ended) return;
    await clearCondition(cid, this.ownerId, ended);
    void postChat(cid, { text: `${char.name} shakes off being ${ended} (Self-Restoration).`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
