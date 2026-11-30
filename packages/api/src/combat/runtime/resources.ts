import type { Character } from 'shared';
import { GREATER_DI_LOCKOUT, hasFeature, spellMastery, martialArtsDie, monkLevel, resourceMax, spendSpellSlot, hasOriginFeat, trySpendResource, resourceCurrent, freeCastKeyForSpell, invocationSpell, ladderChargeFor, ladderOnly, ladderFocusFor, ladderKind, spellComponentBlocker, consumeSpellMaterial, castingBlocker, freeOfMaterial, componentsChecked, SPELL_MATERIALS, payCoins } from 'shared';
import { getCharacter, updateCharacter } from '../../storage.ts';
import { io, campaignRoom, fightOf, playerSocketIds, getStateEngine } from '../../state.ts';
import { rollD20, keptDie, rollDice } from '../dice.ts';
import { postChat } from '../../partyGroups.ts';
import { applyHealingToPlayer } from './damage.ts';
import type { Participant } from '../../domain/encounter.ts';
import { offerReaction } from '../stateEngine/reactionPrompt.ts';
import { findSpell } from '../../routes/spells.ts';
import { spendScrollCast } from './scrolls.ts';
import { scrollCastFor } from './scrollCasts.ts';

/**
 * Origin feat Lucky, offensive half: spends a Luck Point for `char` if they asked for one and
 * have one to spend. The player decides prospectively (before rolling), unlike the defensive
 * half above which has to interrupt the attacker — so this is a plain synchronous spend, not an
 * offer. Returns whether the point was actually spent (drives withAdvantage at the call site).
 */
export async function trySpendLuckForAdvantage(cid: string, characterId: string, char: Character, requested: boolean | undefined): Promise<boolean> {
  if (!requested || !hasOriginFeat(char, 'Lucky') || resourceCurrent(char, 'luckPoints') <= 0) return false;
  const nextResourceUses = trySpendResource(char, 'luckPoints');
  if (!nextResourceUses) return false;
  await updateCharacter(cid, characterId, c => ({ ...c, resourceUses: nextResourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId, resourceUses: nextResourceUses });
  return true;
}

/**
 * Epic Boon of Combat Prowess — Peerless Aim: the player's own attack roll missed — hit instead. Once, then not again until
 * the start of their next turn (Participant.combatProwessUsed, cleared by refillResources). Asked of a connected player;
 * taken by itself for an AI-run hero (hitting never costs anything but the use).
 */
export async function combatProwess(cid: string, attackerId: string, attackerName: string, weaponName: string, targetName: string, attackTotal: number, ac: number): Promise<boolean> {
  const me = fightOf(cid, attackerId)?.findParticipant(attackerId);
  const char = await getCharacter(cid, attackerId);
  if (!me || me.combatProwessUsed || !char || !hasFeature(char, 'Boon of Combat Prowess')) return false;
  if (playerSocketIds.get(attackerId) && await offerReaction(cid, attackerId, [{
    spellName: 'Boon of Combat Prowess', kind: 'combatProwess', attackerName, sourceName: weaponName, targetName, attackTotal, currentAc: ac,
  }]) !== 'Boon of Combat Prowess') return false;
  me.combatProwessUsed = true;
  return true;
}

/** Rogue 20 Stroke of Luck on an attack roll: the player's own attack missed — the d20 becomes a 20 (a Critical Hit). Once
 * per Short or Long Rest; a connected player is asked. Returns whether it was taken. */
export async function strokeOfLuckAttack(cid: string, attackerId: string, attackerName: string, weaponName: string, targetName: string, attackTotal: number, ac: number): Promise<boolean> {
  const char = await getCharacter(cid, attackerId);
  if (!char || !hasFeature(char, 'Stroke of Luck') || resourceCurrent(char, 'strokeOfLuck') <= 0 || !playerSocketIds.get(attackerId)) return false;
  if (await offerReaction(cid, attackerId, [{ spellName: 'Stroke of Luck', kind: 'strokeOfLuck', attackerName, sourceName: weaponName, targetName, attackTotal, currentAc: ac }]) !== 'Stroke of Luck') return false;
  const fresh = await getCharacter(cid, attackerId);
  const resourceUses = fresh && trySpendResource(fresh, 'strokeOfLuck');
  if (!resourceUses) return false;
  await setResourceUses(cid, attackerId, resourceUses);
  return true;
}

/**
 * Origin feat Lucky, offensive half, retroactive: the player's own weapon attack just missed —
 * offer a Luck Point spend to reroll the d20, now that the miss is known (replaces the old
 * pre-roll "arm advantage before rolling" HUD toggle). Returns the fresh d20 if spent and
 * accepted, null otherwise — a null means "carry on with the original roll unchanged".
 */
export async function offerLuckAttackReroll(
  cid: string, attackerId: string, attackerName: string, weaponName: string, targetName: string, attackTotal: number, ac: number,
): Promise<number | null> {
  const char = await getCharacter(cid, attackerId);
  if (!char || !hasOriginFeat(char, 'Lucky') || resourceCurrent(char, 'luckPoints') <= 0) return null;

  const picked = await offerReaction(cid, attackerId, [{
    spellName: 'Lucky', kind: 'luckReroll', attackerName, sourceName: weaponName, targetName, attackTotal, currentAc: ac,
  }]);
  if (!picked) return null;

  // Re-check after the await — the point may already be gone (another prompt spent it).
  const fresh = await getCharacter(cid, attackerId);
  if (!fightOf(cid, attackerId) || !fresh) return null;
  const nextResourceUses = trySpendResource(fresh, 'luckPoints');
  if (!nextResourceUses) return null;
  await updateCharacter(cid, attackerId, c => ({ ...c, resourceUses: nextResourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: attackerId, resourceUses: nextResourceUses });
  console.log(`[lucky] ${attackerName} spends a Luck Point to reroll a missed attack against ${targetName}`);
  // The new roll is still a D20 Test — a Halfling's Luck rerolls it again if it comes up 1.
  return keptDie(rollD20([], fresh));
}

/**
 * The one gate every slot-spending cast goes through: V/S/M components (spellComponentBlocker),
 * then a slot of exactly `slotLevel` (at or above the spell's own level — upcasting), then burning
 * a consumed material. Returns why the cast was refused, or null if it went ahead. Untrained armor refuses
 * everything, cantrips included; otherwise cantrips (slotLevel 0) pass free. Components are checked for levels 1-2 (componentsChecked) — SPELL_MATERIALS has
 * no entries above level 2 yet.
 */
export async function trySpendSpellCast(cid: string, charId: string, char: Character, slotLevel: number, spellName: string): Promise<string | null> {
  const armorBlock = castingBlocker(char); // every spell, cantrips too (armor, a dead wand) — before the free-cantrip return
  if (armorBlock) return armorBlock;
  const mist = getStateEngine(cid).getHooksOwnedBy(charId, 'noAttacks')[0]; // Gaseous Form
  if (mist) return `${mist.source}: you can't attack or cast spells in this form.`;
  const beast = getStateEngine(cid).getHooksOwnedBy(charId, 'polymorph')[0] ?? getStateEngine(cid).getHooksOwnedBy(charId, 'noSpells')[0]; // Polymorph, Befuddlement
  if (beast) return `${beast.source}: you can't cast spells${beast.kind === 'polymorph' ? ' in this form' : ''}.`;
  // A Spell Scroll being read (scrolls.ts) is the whole price: no slot, no Material components, cantrips included.
  if (await spendScrollCast(cid, char, spellName)) return null;
  if (slotLevel <= 0) return null;
  const spell = findSpell(spellName);
  if (spell && slotLevel < spell.level) return `${spellName} needs at least a level ${spell.level} slot`;
  // Non-null in both messages: ladderOnly means a held focus grants the spell.
  if (spell && slotLevel > spell.level && ladderOnly(char, spellName)) return `${spellName} can't be upcast through a ${ladderKind(ladderFocusFor(char, spellName)!)}`;
  const blocker = spell && componentsChecked(spell) ? spellComponentBlocker(char, spell) : null;
  if (blocker) return blocker;
  if (!(await trySpendSpellSlot(cid, charId, char, spellName, slotLevel))) {
    return ladderOnly(char, spellName) ? `${spellName} has already been drawn from your ${ladderKind(ladderFocusFor(char, spellName)!)}; it returns after a Long Rest` : 'No spell slots left';
  }
  await burnSpellMaterial(cid, charId, char, spellName);
  return null;
}

/** A consumed coin-paid material (Gentle Repose's 2 CP) with no item to burn: taken from the purse. */
async function payMaterialCoins(cid: string, charId: string, char: Character, spellName: string): Promise<void> {
  const m = SPELL_MATERIALS[spellName];
  const purse = m?.consumed && m.coinCp ? payCoins(char, m.coinCp) : null;
  if (!purse) return;
  await updateCharacter(cid, charId, c => ({ ...c, ...(payCoins(c, m!.coinCp!) ?? {}) }));
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: charId });
}

/** Burns the spell's consumed material component (Find Familiar's incense, Illusory Script's ink), if it has one. */
export async function burnSpellMaterial(cid: string, charId: string, char: Character, spellName: string): Promise<void> {
  const inventory = char.inventory ?? [];
  if (freeOfMaterial(char, spellName)) return; // Wild Companion: no Material component to burn
  const next = consumeSpellMaterial(inventory, spellName);
  if (next === inventory) { await payMaterialCoins(cid, charId, char, spellName); return; }
  await updateCharacter(cid, charId, c => ({ ...c, inventory: consumeSpellMaterial(c.inventory ?? [], spellName) }));
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: next });
}

/**
 * Whether the cast could be paid for right now, without paying: the same refusals as trySpendSpellCast (level, components, a slot or a free
 * charge). For a spell whose slot is spent later, on the hit (armsOnNextHit).
 */
export function spellCastBlocker(char: Character, slotLevel: number, spellName: string): string | null {
  const armorBlock = castingBlocker(char);
  if (armorBlock) return armorBlock;
  if (slotLevel <= 0 || scrollCastFor(char.id, spellName)) return null;
  const spell = findSpell(spellName);
  if (spell && slotLevel < spell.level) return `${spellName} needs at least a level ${spell.level} slot`;
  const blocker = spell && componentsChecked(spell) ? spellComponentBlocker(char, spell) : null;
  if (blocker) return blocker;
  const miKey = freeCastKeyForSpell(char, spellName);
  if (invocationSpell(char, spellName) || (spellMastery(char, spellName) && slotLevel === spell?.level) || (miKey && trySpendResource(char, miKey)) || spendSpellSlot(char, slotLevel)) return null;
  return 'No spell slots left';
}

async function trySpendSpellSlot(cid: string, charId: string, char: Character, spellName: string, slotLevel: number): Promise<boolean> {
  // Armor of Shadows / Pact of the Chain: cast at will, no slot (INVOCATION_SPELLS).
  if (invocationSpell(char, spellName)) return true;
  // Wizard 18 Spell Mastery: at its own level, no slot (a higher slot upcasts it as usual).
  if (spellMastery(char, spellName) && slotLevel === findSpell(spellName)?.level) return true;

  // A held crystal's or rod's once-per-Long-Rest charge pays for its spell at the spell's own level, before Magic Initiate or a
  // slot. A spell the caster has only through the focus has nothing to fall through to.
  if (slotLevel === findSpell(spellName)?.level && ladderChargeFor(char, spellName)) {
    let spent = false;
    const updated = await updateCharacter(cid, charId, c => {
      const focus = ladderChargeFor(c, spellName);
      if (!focus) return c;
      spent = true;
      return { ...c, inventory: (c.inventory ?? []).map(i => i.id === focus.id ? { ...i, focusSpent: [...(i.focusSpent ?? []), spellName] } : i) };
    });
    if (spent) {
      const sid = playerSocketIds.get(charId);
      if (sid && updated) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [] });
      return true;
    }
  }
  if (ladderOnly(char, spellName)) return false;

  // Magic Initiate's spell (or a Mystic Arcanum) spends its own once-per-Long-Rest charge before
  // any slot; once that's gone it falls through to slots like any other known spell (2024 PHB). A
  // non-caster — or an Arcanum above every slot the Warlock has — has nothing to fall through to,
  // so spendSpellSlot below blocks it.
  const miKey = freeCastKeyForSpell(char, spellName);
  // Signature Spells cast free at level 3 only — an upcast spends its slot and keeps the free cast.
  const freeHere = miKey && !(miKey.startsWith('signatureSpell') && slotLevel !== findSpell(spellName)?.level);
  const nextResourceUses = freeHere ? trySpendResource(char, miKey) : undefined;
  if (nextResourceUses) {
    // Divine Intervention's pick is spent with its use; a Wish through it (Greater Divine Intervention) locks it for 2d4 Long Rests.
    if (miKey === 'divineIntervention' && spellName === 'Wish') nextResourceUses[GREATER_DI_LOCKOUT] = rollDice('2d4');
    await updateCharacter(cid, charId, c => ({ ...c, resourceUses: nextResourceUses, ...(miKey === 'divineIntervention' ? { divineIntervention: undefined } : {}) }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses: nextResourceUses });
    return true;
  }

  const spent = spendSpellSlot(char, slotLevel);
  if (!spent) return false;
  // Epic Boon of Spell Recall: casting with a level 1-4 slot rolls 1d4 — the slot's level, and the slot isn't expended.
  if (slotLevel <= 4 && hasFeature(char, 'Boon of Spell Recall') && rollDice('1d4') === slotLevel) {
    void postChat(cid, { text: `${char.name}'s Spell Recall keeps the level ${slotLevel} slot.`, senderName: 'System', timestamp: Date.now() }, [charId]);
    return true;
  }
  await updateCharacter(cid, charId, c => ({ ...c, ...spent }));
  io.to(campaignRoom(cid)).emit('combat:player:slots', { characterId: charId, ...spent });
  return true;
}

/**
 * 2024 PHB Monk 2 Uncanny Metabolism: on rolling Initiative, regain every expended Focus Point and Hit Points equal to a
 * Martial Arts die + Monk level, once per Long Rest. RAW "you can" — taken whenever a Focus Point is spent, since
 * waiting gains nothing; kept when the pool is full.
 */
async function uncannyMetabolism(cid: string, char: Character, participant: Participant): Promise<boolean> {
  const focusMax = resourceMax(char, 'focusPoints');
  if (resourceCurrent(char, 'uncannyMetabolism') <= 0 || resourceCurrent(char, 'focusPoints') >= focusMax) return false;
  const spent = trySpendResource(char, 'uncannyMetabolism');
  if (!spent) return false;
  await setResourceUses(cid, char.id, { ...spent, focusPoints: focusMax });
  const heal = rollDice(martialArtsDie(monkLevel(char))) + monkLevel(char);
  applyHealingToPlayer(cid, participant, char.id, heal, 'Uncanny Metabolism', char.id);
  return true;
}

async function setResourceUses(cid: string, charId: string, resourceUses: Record<string, number>): Promise<void> {
  await updateCharacter(cid, charId, c => ({ ...c, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses });
}

/** 2024 PHB Monk 15 Perfect Focus: on rolling Initiative without Uncanny Metabolism, Focus back up to 4 if it's 3 or fewer. */
async function perfectFocus(cid: string, char: Character): Promise<void> {
  const focus = resourceCurrent(char, 'focusPoints');
  if (!hasFeature(char, 'Perfect Focus') || focus > 3) return;
  await setResourceUses(cid, char.id, { ...(char.resourceUses ?? {}), focusPoints: Math.min(4, resourceMax(char, 'focusPoints')) });
}

/**
 * 2024 PHB Barbarian 15 Persistent Rage: on rolling Initiative, regain every expended Rage use, once per Long Rest.
 * RAW "you can" — taken once half or more of the uses are gone (spending the once-a-day refill on one use wastes it).
 * The other half (Rage lasts 10 minutes without extending it) is already true: Rage here lasts the fight.
 */
async function persistentRage(cid: string, char: Character): Promise<void> {
  const max = resourceMax(char, 'rage');
  if (resourceCurrent(char, 'rage') > max / 2) return;
  const spent = trySpendResource(char, 'persistentRage');
  if (spent) await setResourceUses(cid, char.id, { ...spent, rage: max });
}

/** 2024 PHB Bard 18 Superior Inspiration: on rolling Initiative, Bardic Inspiration back up to two uses if fewer. */
async function superiorInspiration(cid: string, char: Character): Promise<void> {
  if (!hasFeature(char, 'Superior Inspiration') || resourceCurrent(char, 'bardicInspiration') >= 2) return;
  await setResourceUses(cid, char.id, { ...(char.resourceUses ?? {}), bardicInspiration: Math.min(2, resourceMax(char, 'bardicInspiration')) });
}

/** Features that fire "when you roll Initiative", one after another — each reads the sheet the last one left. */
export async function initiativeFeatures(cid: string, char: Character, participant: Participant): Promise<void> {
  const fresh = async () => (await getCharacter(cid, char.id)) ?? char;
  if (!await uncannyMetabolism(cid, char, participant)) await perfectFocus(cid, await fresh());
  await persistentRage(cid, await fresh());
  await superiorInspiration(cid, await fresh());
  await evergreenWildShape(cid, await fresh());
}

/** 2024 PHB Druid 20 Archdruid — Evergreen Wild Shape: on rolling Initiative, one expended Wild Shape use comes back. */
async function evergreenWildShape(cid: string, char: Character): Promise<void> {
  const left = resourceCurrent(char, 'wildShape');
  if (!hasFeature(char, 'Archdruid') || left >= resourceMax(char, 'wildShape')) return;
  await setResourceUses(cid, char.id, { ...(char.resourceUses ?? {}), wildShape: left + 1 });
}
