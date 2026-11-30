import type { CharacterStats } from 'shared';
import { getCharacter, getConfig, listCharacters } from '../storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '../providers/index.ts';
import { resolveRecruitRoll } from '../recruit.ts';
import { postChat } from '../partyGroups.ts';
import { trySpendLuckForAdvantage } from '../combat/runtime/resources.ts';
import { STAT_FULL, getStateEngine, fightOf, dungeonOf } from '../state.ts';
import { adv, dis, keptDie } from '../combat/dice.ts';
import { rollCheck, rollSave } from '../combat/runtime/rolls.ts';
import { checkDungeonHiddenReveal } from '../dungeon/runtime.ts';
import { templateSearchResults } from '../dungeon/narrateEvents.ts';
import { lightFor, resolveObstacleRoll } from '../dungeon/obstacle.ts';
import { takeHelp } from '../help.ts';
import { dispatchDMResponse } from '../session.ts';
import { resolveSpellCast, claimTurnTime } from '../effects.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';
import { logError } from '../logger.ts';
import { runRoll } from '../combat/runtime/rollPipeline.ts';
import { checkDcs, dcOutcome, saveDcs } from '../rollDcs.ts';
import { auraCheckLines, auraSaveLines } from '@/combat/runtime/auras.ts';

export function registerRollHandlers(ctx: JoinContext): void {
  const { socket } = ctx;

  socket.on('roll:check', ({ campaignId, characterId, stat, skill, useLuckPoint }) => {
    if (campaignId !== ctx.campaignId || characterId !== ctx.charId) return;
    if (!inSession(ctx)) return;
    // Once the roll is in chat the DM answers it, even if what follows throws — else the turn just stops (veyr-c3).
    let rolled: string | null = null;
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      // At 0 HP there are no checks to make, until a party member heals them.
      if (!char || (char.currentHp ?? 1) <= 0) return;
      const luckSpent = await trySpendLuckForAdvantage(campaignId, characterId, char, useLuckPoint);
      const statKey = stat as keyof CharacterStats;
      // The 2024 Help action's Advantage (help.ts). Help that doesn't fit is used up all the same, and the table is told why.
      const help = takeHelp(campaignId, char.name, skill, await listCharacters(campaignId));
      if (help.why) await postChat(campaignId, { text: help.why, senderName: 'System', timestamp: Date.now() }, [char.name]);
      const helped = help.advantage;
      // Seeing where they stand (2024 PHB): Darkness is Heavily Obscured — Blinded there, so a look or a search fails by
      // sight whatever the roll (Castle Black 2026-10-19: Investigation 14 in a 0.3 stable found the Tack Locker). Dim
      // light, or darkness through darkvision, is Lightly Obscured: Disadvantage on Perception.
      const dungeon = dungeonOf(campaignId, char.name);
      const at = dungeon?.positions?.[char.name];
      const light = dungeon && at && skill && /^(perception|investigation)$/i.test(skill) ? lightFor(dungeon, { x: at.gx, y: at.gy }, char) : 'bright';
      const label = skill ?? (STAT_FULL[stat.toUpperCase()] ?? stat.toUpperCase());
      // Through the roll stages (rollPipeline.ts): its DCs are what the game knows it's measured against (rollDcs).
      const dcs = await checkDcs(campaignId, char, skill, label);
      const aura = await auraCheckLines(campaignId, characterId, skill); // Pass without Trace's +10 Stealth
      const { breakdown } = await runRoll(campaignId,
        { rollerId: characterId, rollerName: char.name, kind: 'check', label, skill, ability: statKey, dcs: dcs.all },
        () => rollCheck(getStateEngine(campaignId), characterId, char.stats, char, char, statKey, skill,
          [luckSpent && adv('Luck Point'), helped && adv('Help'), light === 'dim' && /^perception$/i.test(skill ?? '') && dis('Dim light')], aura),
        async (_ctx, final) => {
          const d20 = keptDie(final);
          console.log(`[roll] ${char.name} rolls ${label}: ${final.total}`);
          const outcome = dcOutcome(final.total, dcs.requested);
          const checkResult = { characterName: char.name, rollType: 'check' as const, stat: stat.toUpperCase(), d20, modifier: final.total - d20, total: final.total, description: `${char.name} rolls ${label}: ${final.total}${outcome ? ` — ${outcome}` : ''}`, breakdown: final };
          await postChat(campaignId, { text: checkResult.description, senderName: 'System', timestamp: Date.now(), breakdown: final }, [char.name],
            (to, tags) => to.emit('roll:result', { ...checkResult, ...tags }));
          rolled = char.name;
        });
      const roll = keptDie(breakdown);
      const { total } = breakdown;
      // A recruiting attempt waiting on this roll is settled here, against the DC the game summed (recruit.ts) — the
      // narrator reads the outcome from the line, as it does a parley's.
      const config = await getConfig();
      const settled = await resolveRecruitRoll(campaignId, char.name, skill, total,
        getFeatureProviderOr(config, 'tagEffectProcessing', getFeatureProvider(config, 'dmChatResponse')), dungeon);
      if (settled) await postChat(campaignId, { text: settled, senderName: 'System', timestamp: Date.now() }, [char.name]);
      // A roll at a barred way: the game settles it on the map, and the narrator tells what it posted.
      const forced = await resolveObstacleRoll(campaignId, char.name, skill, total, roll, dungeon);
      if (forced) await postChat(campaignId, { text: forced, senderName: 'System', timestamp: Date.now() }, [char.name]);
      // A check out of a fight takes in-world time: a full search of a room ten minutes, a careful look five, anything
      // else a minute. In a fight the rounds count it.
      if (skill && !fightOf(campaignId, char.name)) await claimTurnTime(campaignId, /^investigation$/i.test(skill) ? 600 : /^perception$/i.test(skill) ? 300 : 60, 'measured');
      // A search by sight in darkness fails whatever the roll (2024 Blinded) — told as the search, not as a rule (Max,
      // 2026-10-19: "Gia can't see in the dark" read as the system talking).
      if (!forced && light === 'dark') {
        const text = 'You search, but the murky darkness is too great — you struggle to find anything.';
        await postChat(campaignId, { text, senderName: 'Virtual DM', timestamp: Date.now() }, [char.name],
          (to, tags) => to.emit('session:recap', { text, senderName: 'Virtual DM', checkRequests: [], ...tags }));
        return;
      }
      if (!forced && skill && /^(perception|investigation)$/i.test(skill)) {
        const finds = await checkDungeonHiddenReveal(campaignId, char.name, total);
        // A dungeon hideDC actually resolved (a hit, or a clean miss against something hidden
        // nearby) → the outcome is fully determined by the map, so template it and skip the LLM
        // entirely. null means this roll had nothing dungeon-side to resolve against, so it falls
        // through to the narrator as before — better an LLM turn than a wrong templated one.
        if (finds) {
          const text = templateSearchResults(char.name, finds);
          const senderName = 'Virtual DM';
          await postChat(campaignId, { text, senderName, timestamp: Date.now() }, [char.name],
            (to, tags) => to.emit('session:recap', { text, senderName, checkRequests: [], ...tags }));
          return;
        }
      }
      dispatchDMResponse(campaignId, [char.name]);
    })().catch(err => { logError('roll:check', err); if (rolled) dispatchDMResponse(campaignId, [rolled]); });
  });

  socket.on('roll:save', ({ campaignId, characterId, stat, useLuckPoint }) => {
    if (campaignId !== ctx.campaignId || characterId !== ctx.charId) return;
    if (!inSession(ctx)) return;
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      if (!char) return;
      const luckSpent = await trySpendLuckForAdvantage(campaignId, characterId, char, useLuckPoint);
      const statKey = stat as keyof CharacterStats;
      const statUpper = stat.toUpperCase();
      const statLabel = STAT_FULL[statUpper] ?? statUpper;
      const dcs = await saveDcs(campaignId, char, stat);
      const aura = await auraSaveLines(campaignId, characterId, statKey);
      await runRoll(campaignId,
        { rollerId: characterId, rollerName: char.name, kind: 'save', label: `${statLabel} save`, ability: statKey, dcs },
        () => rollSave(getStateEngine(campaignId), characterId, char.stats, char, char, statKey,
          [luckSpent && adv('Luck Point')], [], aura),
        async (_ctx, final) => {
          const d20 = keptDie(final);
          console.log(`[roll] ${char.name} rolls ${statLabel} Save: ${final.total}`);
          const outcome = dcOutcome(final.total, dcs);
          const saveResult = { characterName: char.name, rollType: 'save' as const, stat: statUpper, d20, modifier: final.total - d20, total: final.total, description: `${char.name} rolls ${statLabel} Save: ${final.total}${outcome ? ` — ${outcome}` : ''}`, breakdown: final };
          await postChat(campaignId, { text: saveResult.description, senderName: 'System', timestamp: Date.now(), breakdown: final }, [char.name],
            (to, tags) => to.emit('roll:result', { ...saveResult, ...tags }));
        });
      dispatchDMResponse(campaignId, [char.name]);
    })();
  });

  // Exploration-mode spell cast, triggered by the journal's cast-spell control — the deliberate,
  // structured counterpart to the DM's own freeform [[CAST_SPELL:...]] tag. Both route through
  // resolveSpellCast so a UI-triggered cast and a narration-triggered one cost the same thing.
  // Combat has its own turn-based casting (combat:spell:cast) — this is exploration-only.
  socket.on('spell:cast:exploration', ({ campaignId, characterId, spellName }) => {
    if (campaignId !== ctx.campaignId || characterId !== ctx.charId) return;
    if (!inSession(ctx)) return;
    void (async () => {
      if (fightOf(campaignId, characterId)) return;
      const char = await getCharacter(campaignId, characterId);
      if (!char) return;
      const result = await resolveSpellCast(campaignId, char.name, spellName);
      if (!result.ok) return;
      const msg = { text: `${char.name} casts ${spellName}.`, senderName: 'System', timestamp: Date.now() };
      await postChat(campaignId, msg, [char.name]);
      dispatchDMResponse(campaignId, [char.name]);
    })();
  });
}
