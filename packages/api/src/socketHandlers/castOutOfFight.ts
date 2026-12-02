// A spell cast out of a fight (combatSpellCast's exploration branch), after its cost is paid and resolveCastSteps passed on
// it: what it lays — temp HP on the sheet, an item, a weapon, companions, a following object, lasting effects and hooks on
// whoever it reaches — and the concentration that holds them. Moved out of combatSpellCast.ts (it was at the file-size cap).
import type { AbilityKey, Character, Spell, StoredFamiliar } from 'shared';
import { concentrationSecsAt, requiresConcentration, resolveSpellDamageDice, setTempHp, spellRangeFeet, spellTargetCount, wandCorePerk } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { campaignRoom, getStateEngine, io } from '@/state.ts';
import { rollDice } from '@/combat/dice.ts';
import { breakConcentration, startConcentrating } from '@/combat/runtime/concentration.ts';
import { revealToCaster } from '@/combat/runtime/senses.ts';
import { grantSpellLasting } from '@/combat/runtime/potions.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { spellSaveDc } from '@/combat/stateEngine/hooks/DcModifierHook.ts';
import { postChat } from '@/partyGroups.ts';
import { companionFor, companionsWanted, expiryOf, grantCompanion, grantItem, grantWeapon, placeFollowingObject, rememberFamiliar } from '@/socketHandlers/combatHelpers.ts';

export async function layOutOfFight(cid: string, c: { casterId: string; casterName: string; spell: Spell; char: Character; slotLevel: number; targetIds: string[]; chosenMode: string | undefined; chosenAbility: AbilityKey | undefined; familiar: StoredFamiliar | undefined }): Promise<void> {
  const { casterId, casterName, spell, char, slotLevel, targetIds, chosenMode, chosenAbility, familiar } = c;
  if (!spell.combat) return;
    // A Concentration spell cast out here ends the one before it, same as in a fight, and is held until the timer or a break.
    if (requiresConcentration(spell)) await breakConcentration(cid, casterId);
    await revealToCaster(cid, casterId, casterName, spell, targetIds);
    let heldOn = [casterId];
    // Temporary Hit Points laid on yourself out of a fight (False Life): they are on the sheet when the fight starts.
    const tempHpEffect = spell.combat.onHit?.find(e => e.type === 'tempHp');
    const tempHpDice = tempHpEffect && (resolveSpellDamageDice(tempHpEffect.scaling, char.level ?? 1, slotLevel) ?? tempHpEffect.scaling?.base);
    if (tempHpDice) {
      const amount = rollDice(tempHpDice) + wandCorePerk(char, spell.school, 'castTempHp');
      const updated = await updateCharacter(cid, casterId, c => ({ ...c, tempHp: setTempHp(c.tempHp, amount) }));
      io.to(campaignRoom(cid)).emit('combat:player:tempHp', { characterId: casterId, characterName: casterName, tempHp: updated?.tempHp ?? 0 });
    }
    if (spell.combat.grantsItem) await grantItem(cid, casterId, spell.combat.grantsItem, spell);
    if (spell.combat.grantsWeapon) await grantWeapon(cid, casterId, spell.combat.grantsWeapon, spell.name, slotLevel);
    if (spell.combat.grantsCompanion) {
      // Animate Dead raises several
      for (let n = companionsWanted(char, spell, slotLevel); n > 0; n--) await grantCompanion(cid, casterId, casterName, companionFor(char, spell, familiar, await expiryOf(cid, spell), { slotLevel, chosenMode }));
      await rememberFamiliar(cid, casterId, familiar);
    }
    if (spell.combat.followingObject) await placeFollowingObject(cid, casterId, casterName, spell.combat.followingObject, spell);
    // A Self spell (Disguise Self) buffs the caster; one with a range (Longstrider's touch) buffs the creatures
    // picked, as many as the slot buys.
    const owners = spellRangeFeet(spell) > 0 && targetIds.length ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : [casterId];
    if (spell.combat.grantsLasting?.length) {
      heldOn = owners;
      await grantSpellLasting(cid, casterId, spell, owners);
    }
    if (spell.combat.hooks?.length) {
      heldOn = owners;
      for (const ownerId of owners) {
        await registerSpellHooks(getStateEngine(cid), spell.combat.hooks, spell.name, {
          ownerId, casterId, casterLevel: char.level ?? 1, slotLevel,
          currentRound: 1, chosenMode, chosenAbility,
          dc: spellSaveDc(getStateEngine(cid), char, spell.name),
          currentWorldTimeSecs: await getWorldTimeSecs(cid),
        });
      }
    }
    const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
    void postChat(cid, msg, [casterId]);
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, heldOn, [], undefined, concentrationSecsAt(spell, slotLevel));
}
