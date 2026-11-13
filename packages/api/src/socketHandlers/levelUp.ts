import type { Picks } from 'shared';
import {
  HIT_DICE, XP_THRESHOLDS, applyLevelUp, characterClasses, levelUpHitPoints, levelUpPicksError, levelUpSections, meetsMulticlassPrereq,
  playable, proficiencyBonusForLevel, enabledSourceSet,
} from 'shared';
import { getConfig, getCharacter, getHouseRules, updateCharacter } from '../storage.ts';
import { activeSessions, fightOf } from '../state.ts';
import { ALL_SPELLS } from '../routes/spells.ts';
import { calcMaxHp } from '../combat/dice.ts';
import { endWildShape } from '../combat/runtime/wildShape.ts';
import type { JoinContext } from './context.ts';

/** A plain { sectionId: string[] } object, or undefined — picks come straight off the socket. */
function asPicks(value: unknown): Picks | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.every(([, v]) => Array.isArray(v) && v.every(x => typeof x === 'string')) ? Object.fromEntries(entries) as Picks : undefined;
}

// Level-up happens here, not in the client: the socket's own character, during a session, with
// the XP for it, taking a class it may take, with picks the shared rules actually offer. The
// server rolls the HP by the campaign's house rule. The level-up screen only sends the picks.
export function registerLevelUpHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId } = ctx;

  socket.on('character:levelUp', ({ className, picks: rawPicks }) => {
    void (async () => {
      const refuse = (error: string) => socket.emit('character:levelUp:result', { ok: false, error });
      if (!activeSessions.has(campaignId)) return refuse('No session is running — start the session first');
      // Never mid-fight, whatever the house rules say (the fight's own turn order assumes a fixed sheet).
      if (fightOf(campaignId, charId)) return refuse('You can\'t level up during combat');
      await endWildShape(campaignId, charId); // the level-up reads the druid's own Con, not a Beast's
      const char = await getCharacter(campaignId, charId);
      if (!char || char.deathState) return refuse('This character can\'t level up');
      const picks = asPicks(rawPicks);
      if (typeof className !== 'string' || !picks) return refuse('Malformed level-up');

      const classes = characterClasses(char);
      const level = classes.reduce((sum, c) => sum + c.level, 0);
      if (level >= 20) return refuse('Already level 20');
      const houseRules = await getHouseRules(campaignId);
      // With the rule on, only the XP banked at the last Long Rest counts.
      const usableXp = houseRules.levelUpOnlyAfterLongRest ? Math.min(char.xp ?? 0, char.xpAtLastLongRest ?? 0) : (char.xp ?? 0);
      if (usableXp < (XP_THRESHOLDS[level] ?? Infinity)) {
        return refuse((char.xp ?? 0) >= (XP_THRESHOLDS[level] ?? Infinity) ? 'Take a Long Rest to level up' : `Not enough XP for level ${level + 1}`);
      }

      // Same content sources the client's pickers offer (Admin → Content Sources).
      const enabledSources = enabledSourceSet((await getConfig()).enabledSources);
      if (!classes.some(c => c.class === className)) {
        if (!playable(enabledSources).classes.includes(className)) return refuse(`${className} isn't available`);
        if (!meetsMulticlassPrereq(className, char.stats)) return refuse(`You don't meet the ${className} multiclass requirement`);
      }

      const levelCtx = { character: char, classes, className, allSpells: ALL_SPELLS, enabledSources };
      const error = levelUpPicksError(levelUpSections(levelCtx, picks), picks);
      if (error) return refuse(error);

      const changes = applyLevelUp(levelCtx, picks);
      const { die, gain } = levelUpHitPoints(houseRules.levelUpHp, HIT_DICE[className] ?? 8, char, undefined, { ...char, level: level + 1, ...(changes.classes ? { classes: changes.classes } : {}) });
      const maxHp = calcMaxHp(char);
      const newLevel = level + 1;
      await updateCharacter(campaignId, charId, c => ({
        ...c, ...changes,
        level: newLevel,
        proficiencyBonus: proficiencyBonusForLevel(newLevel),
        maxHp: maxHp + gain,
        currentHp: (c.currentHp ?? maxHp) + gain,
      }));
      console.log(`[level-up] ${char.name} → ${className} (level ${newLevel}), +${gain} HP`);
      socket.emit('character:levelUp:result', { ok: true, hpGain: gain, hpDie: die });
    })();
  });
}
