// The level-2 spell systems' share of a cast (storage/spells/CLAUDE-README.md §4.20), for both branches of
// resolvePlayerSpellCast (out of a fight and in one): what refuses a cast before anything is spent, and what lands on the
// targets once it is paid — the cures and ended bonds every such spell does first, then a spell that resolves wholly in
// one of these systems (a Short Rest, a lock, a raised maximum).
import type { Character, Spell } from 'shared';
import { trySpendResource, resolveSpellDamageDice } from 'shared';
import { randomUUID } from 'node:crypto';
import { updateCharacter } from '@/storage.ts';
import { campaignRoom, io, getStateEngine } from '@/state.ts';
import { concentrationSecsAt, requiresConcentration, spellTargetCount } from 'shared';
import { breakConcentration, startConcentrating } from '@/combat/runtime/concentration.ts';
import { postChat } from '@/partyGroups.ts';
import { grantSpellHpBoost } from '@/combat/runtime/hpBoost.ts';
import { enchantWeapon, magicWeaponBlocker } from '@/combat/runtime/magicWeapon.ts';
import { arcaneLockBlocker, knockBlocker, placeArcaneLock, resolveKnock } from '@/dungeon/arcaneLock.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { cureBlocker, cureSpellConditions, easeExhaustion, exhaustionBlocker } from '@/combat/runtime/cure.ts';
import { resolveSpellRest, spellRestBlocker } from '@/combat/runtime/spellRest.ts';
import { bondBlocker, endBondsInvolving } from '@/combat/runtime/bond.ts';
import { placeRollingHazard, rollingHazardBlocker } from '@/combat/runtime/rollingHazard.ts';
import { teleportBlocker, teleportCaster } from '@/combat/runtime/teleport.ts';
import { askedBlocker, castOmen } from '@/combat/runtime/augury.ts';
import { resolveLocate } from '@/combat/runtime/locate.ts';
import { tellDmRuling } from '@/combat/runtime/dmRuling.ts';
import { heldLightBlocker, lightHeldObject } from '@/combat/runtime/heldLight.ts';
import { damageObjectsInArea } from '@/combat/runtime/objects.ts';
import { placeZone } from '@/combat/runtime/zones.ts';
import { growSpikes } from '@/combat/runtime/spikes.ts';
import { cellOfId } from '@/combat/runtime/proximity.ts';
import { resolveDispel, resolveRemoveCurse } from '@/combat/runtime/dispel.ts';
import { drawCircle, hutBlocksSpell, inSanctum, raiseAntimagic, raiseGlobe, raiseHut, raiseShell, raiseSanctum, sanctumBlocksTeleport } from '@/combat/runtime/magicCircle.ts';
import { castDaylight } from '@/combat/runtime/daylight.ts';
import '@/combat/runtime/saveGates.ts'; // registers the auto-fail save hook (Blight)
import { grantBreath } from '@/combat/runtime/breath.ts';
import { heatMetalBlocker, resolveHeatMetal } from '@/combat/runtime/heatMetal.ts';
import { resolveThoughts, thinks, thoughtsBlocker } from '@/combat/runtime/thoughts.ts';
import { fightOf, fightDungeon, dungeonOf } from '@/state.ts';
import { placeHazardCells } from '@/socketHandlers/combatHelpers.ts';
import { saveDungeon } from '@/storage.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { CREATURE_SIZES } from 'shared';
import { sizeOf } from '@/combat/ai/planEvaluator.ts';
import { isConcentratingOn } from '@/combat/runtime/concentration.ts';
import { dispelEvilBlocker, resolveDispelEvil } from '@/combat/runtime/dispelEvil.ts';
import { casterSaves } from '@/combat/runtime/selfSave.ts';
import { placeBead, prismaticSpray } from '@/combat/runtime/evocation7.ts';
import { healFromPool, speakPowerWord } from '@/combat/runtime/powerWords.ts';
import { destroyForceWallAt, openPassage, raiseWall, setPendingMove } from '@/combat/runtime/walls.ts';
import { raiseDead, raiseDeadBlocker } from '@/combat/runtime/raiseDead.ts';
import { placeIllusion } from '@/combat/runtime/illusions.ts';

/** Why the cast is refused, before anything is spent, or undefined. */
export async function castStepRefusal(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[], inFight: boolean, at?: { gx: number; gy: number }, question?: string, chosenMode?: string): Promise<string | undefined> {
  return arcaneLockBlocker(cid, casterName, spell, targetIds)
    ?? knockBlocker(cid, casterName, spell, targetIds)
    ?? await thoughtsBlocker(cid, casterId, spell, chosenMode, targetIds)
    ?? await heatMetalBlocker(cid, casterId, spell, targetIds)
    ?? await dispelEvilBlocker(cid, casterId, spell, targetIds)
    ?? await raiseDeadBlocker(cid, spell, targetIds)
    ?? await magicWeaponBlocker(cid, casterId, spell, targetIds)
    ?? askedBlocker(spell, question)
    ?? await heldLightBlocker(cid, casterId, spell)
    ?? (spell.combat?.understands ? targetIds.filter(id => id !== casterId).map(id => !thinks(cid, id) ? `${spell.name} needs a creature that understands you — ${fightOf(cid, id)?.findParticipant(id)?.name ?? id} knows no language.` : undefined).find(Boolean) : undefined)
    ?? rollingHazardBlocker(cid, casterId, spell, at)
    ?? teleportBlocker(cid, casterName, spell, at)
    ?? (spell.combat?.teleportsCaster && at ? sanctumBlocksTeleport(cid, casterId, at) : undefined)
    ?? await spellRestBlocker(cid, spell, targetIds, inFight)
    ?? await cureBlocker(cid, spell, targetIds)
    ?? await exhaustionBlocker(cid, spell, targetIds)
    ?? bondBlocker(cid, casterId, spell, targetIds)
    ?? willingBlocker(cid, casterId, spell, targetIds)
    ?? hiddenFromDivination(cid, spell, targetIds)
    ?? hutBlocksSpell(cid, casterId, spell, targetIds)
    ?? stoneBlocker(cid, casterId, casterName, spell);
}

/** Nondetection: a Divination spell can't target its owner. */
function hiddenFromDivination(cid: string, spell: Spell, targetIds: string[]): string | undefined {
  if (spell.school !== 'Divination') return undefined;
  const engine = getStateEngine(cid);
  const hidden = targetIds.find(id => engine.hasHookOwnedBy(id, 'nondetection') || inSanctum(cid, id)); // or warded (Private Sanctum)
  return hidden ? `${fightOf(cid, hidden)?.findParticipant(hidden)?.name ?? 'That creature'} is hidden from Divination magic.` : undefined;
}

/** `willingOnly` / `targetMaxSize`: an enemy can't be made willing, and a creature too big doesn't fit (Rope Trick). */
function willingBlocker(cid: string, casterId: string, spell: Spell, targetIds: string[]): string | undefined {
  const meta = spell.combat;
  const fight = fightOf(cid, casterId);
  const caster = fight?.findParticipant(casterId);
  if (!meta?.willingOnly || !fight || !caster) return undefined;
  const hostile = new Set(fight.hostilesOf(caster).map(p => p.id));
  const enemy = targetIds.find(id => hostile.has(id));
  if (enemy) return `${spell.name} takes only willing creatures — ${fight.findParticipant(enemy)?.name ?? enemy} isn't.`;
  const max = meta.targetMaxSize;
  const big = max && targetIds.map(id => fight.findParticipant(id)).find(p => p && CREATURE_SIZES.indexOf(sizeOf(p)) > CREATURE_SIZES.indexOf(max));
  return big ? `${spell.name}: ${big.name} is too big (${max} or smaller).` : undefined;
}

/** After the cost is paid: cures, then bonds ended by casting again; true when the spell resolved here (the caller stops). */
export async function resolveCastSteps(cid: string, c: { casterId: string; casterName: string; spell: Spell; slotLevel: number; casterLevel: number; targetIds: string[]; chosenMode?: string | undefined; question?: string | undefined; inFight?: boolean; aim?: { gx: number; gy: number } | undefined; at?: { gx: number; gy: number } | undefined; dc?: number }): Promise<boolean> {
  const { casterId, casterName, spell, slotLevel } = c;
  const meta = spell.combat;
  const targets = c.targetIds.slice(0, spellTargetCount(spell, slotLevel, c.casterLevel).max);
  // A DM ruling is the whole spell unless it has its own resolution in a fight (Enthrall's save there, Rope Trick's hooks).
  const ruling = !!meta?.dmRuling && !(c.inFight && (meta.resolution !== 'none' || !!meta.hooks?.length));
  const resolvesHere = !!(meta?.omen || meta?.unlocks || meta?.dispels || meta?.endsCurses || meta?.hut || (meta?.sanctum && c.at) || (meta?.sunlight && c.at) || (meta?.wardCircle && c.at) || meta?.heatsMetal || meta?.shell || meta?.globe || meta?.antimagic || (meta?.powerWord && c.inFight) || (meta?.sharedHeal && c.inFight) || (meta?.bead && c.at && c.inFight) || (meta?.prismatic && c.inFight) || meta?.dispelsEvil || meta?.raisesDead || (meta?.opensPassage && c.at && c.inFight) || (meta?.raisesWall && c.at && c.inFight && meta.resolution !== 'save') || meta?.grantsBreath || (meta?.zone && c.at) || (meta?.stepDamage && c.at && c.inFight) || meta?.lightsHeldObject || ruling || meta?.locates || meta?.thoughts || meta?.grantsShortRest || meta?.locksObject || meta?.maxHpBoost || meta?.enchantsWeapon || (meta?.teleportsCaster && c.at) || (meta?.rollingHazard && (c.at || meta.rollingHazard.emanation) && c.dc !== undefined));
  // Held already and cast again (Detect Thoughts' later activations): kept, not restarted.
  const sustaining = !!meta?.sustainedActions && await isConcentratingOn(cid, casterId, spell.name);
  if (resolvesHere && requiresConcentration(spell) && !sustaining) await breakConcentration(cid, casterId); // the old one ends before this one is laid
  await cureSpellConditions(cid, spell, targets, c.chosenMode); // Lesser Restoration, Protection from Poison
  await easeExhaustion(cid, spell, targets); // Greater Restoration
  await endBondsInvolving(cid, spell, [casterId, ...c.targetIds]); // Warding Bond cast again on either of a pair
  if (meta?.windWall && c.at) await raiseWindWall(cid, casterId, spell, c.at, c.aim); // its save is the save branch's
  if (meta?.fireWall && c.at) await raiseFireWall(cid, casterId, spell, c.casterLevel, c.slotLevel, c.dc ?? 10, c.at, c.aim); // so is Wall of Fire's
  if (meta?.shapesStone && c.at && c.inFight) await shapeStone(cid, casterId, c.at); // the passage; the DM hears the rest
  if (meta?.disintegrates && c.at && c.inFight) await destroyForceWallAt(cid, casterId, c.at); // Disintegrate on a Wall of Force
  if (meta?.movesTarget && c.at) setPendingMove(casterId, c.at); // Telekinesis: where a failed save sends it
  if (meta?.placesDouble && c.inFight) { const me = cellOfId(cid, casterId); if (me) placeIllusion(cid, casterName, casterId, c.dc ?? 10, spell.name, 5, me.gx, me.gy, meta.placesDouble.rangeFt); } // Mislead's double; its Invisibility is the hooks'
  if (meta?.damagesObjects && c.at) await damageObjectsInArea(cid, casterId, spell, c.casterLevel, slotLevel, c.at, c.aim); // Shatter's props
  if (meta?.thoughts) {
    if (requiresConcentration(spell) && !sustaining) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await resolveThoughts(cid, casterId, casterName, spell, c.chosenMode, c.targetIds, c.dc ?? 10);
    return true; // it tells its own chat line
  }
  if (meta?.dmRuling?.inFight && c.inFight && !ruling) await tellDmRuling(cid, casterId, casterName, { ...spell, combat: { ...meta, dmRuling: { ...meta.dmRuling, text: meta.dmRuling.inFight } } }, c.question ?? '', c.dc ?? 10, slotLevel);
  if (meta?.wardCircle && c.at) {
    await drawCircle(cid, casterId, casterName, spell, slotLevel, c.at, await getWorldTimeSecs(cid), !!meta.wardCircle.prisonMode && c.chosenMode === meta.wardCircle.prisonMode);
    if (meta.dmRuling) await tellDmRuling(cid, casterId, casterName, spell, c.question ?? '', c.dc ?? 10, slotLevel); // Hallow's extra effect
    return true;
  }
  if (meta?.sunlight && c.at) { await castDaylight(cid, casterId, casterName, spell, c.at, await getWorldTimeSecs(cid)); return true; }
  if (meta?.sanctum && c.at) { await raiseSanctum(cid, casterId, casterName, spell, c.at, await getWorldTimeSecs(cid)); return true; }
  if (meta?.raisesWall && c.at && c.inFight && meta.resolution === 'save') await raiseWall(cid, casterId, casterName, spell, c.at, c.aim); // Wall of Ice: then the save for those in its path
  else if (meta?.raisesWall && c.at && c.inFight) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await raiseWall(cid, casterId, casterName, spell, c.at, c.aim);
    return true;
  }
  if (meta?.opensPassage && c.at && c.inFight) { await openPassage(cid, casterId, casterName, spell, c.at, await getWorldTimeSecs(cid)); return true; }
  if (meta?.raisesDead) { await raiseDead(cid, casterId, casterName, spell, c.targetIds); return true; }
  if (meta?.dispelsEvil) { await resolveDispelEvil(cid, casterId, casterName, spell, c.targetIds, c.dc ?? 10); return true; }
  if (meta?.bead && c.at && c.inFight) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await placeBead(cid, casterId, spell, slotLevel, c.dc ?? 10, c.at);
    return true;
  }
  if (meta?.prismatic && c.inFight) { await prismaticSpray(cid, casterId, spell, c.targetIds, c.dc ?? 10); return true; }
  if (meta?.sharedHeal && c.inFight) { await healFromPool(cid, casterId, spell, c.targetIds); return true; } // its cures ran above
  if (meta?.powerWord && c.inFight) { await speakPowerWord(cid, casterId, casterName, spell, slotLevel, c.casterLevel, targets, c.dc ?? 10); return true; }
  if (meta?.antimagic) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await raiseAntimagic(cid, casterId, casterName, spell);
    return true;
  }
  if (meta?.globe) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await raiseGlobe(cid, casterId, casterName, spell, slotLevel);
    return true;
  }
  if (meta?.shell) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await raiseShell(cid, casterId, casterName, spell);
    return true;
  }
  if (meta?.hut) { await raiseHut(cid, casterId, casterName, spell, await getWorldTimeSecs(cid)); return true; }
  if (meta?.endsCurses) { await resolveRemoveCurse(cid, casterId, casterName, spell, c.targetIds); return true; }
  if (meta?.dispels) { await resolveDispel(cid, casterId, casterName, spell, slotLevel, c.targetIds); return true; }
  if (meta?.unlocks) { await resolveKnock(cid, casterId, casterName, spell, c.targetIds, await getWorldTimeSecs(cid)); return true; }
  if (meta?.heatsMetal) {
    if (requiresConcentration(spell) && !sustaining) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await resolveHeatMetal(cid, casterId, spell, c.casterLevel, slotLevel, c.dc ?? 10, c.targetIds, sustaining);
    return true;
  }
  if (meta?.grantsBreath) {
    const holders = await grantBreath(cid, casterId, spell, c.casterLevel, slotLevel, c.dc ?? 10, c.targetIds, c.chosenMode);
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, holders, [], undefined, concentrationSecsAt(spell, slotLevel));
    void postChat(cid, { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
    return true;
  }
  if (meta?.stepDamage && c.at && c.inFight && growSpikes(cid, casterId, spell, c.at)) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    void postChat(cid, { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
    return true;
  }
  if (meta?.zone && c.at) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await placeZone(cid, casterId, spell, c.at);
    void postChat(cid, { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
    return true;
  }
  if (meta?.lightsHeldObject) { await lightHeldObject(cid, casterId, casterName, spell); return true; }
  if (ruling && meta?.selfSave && !(await casterSaves(cid, casterId, casterName, spell))) return true; // Contact Other Plane: a broken mind, no answers
  if (ruling) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel)); // Clairvoyance's sensor
    await tellDmRuling(cid, casterId, casterName, spell, c.question ?? '', c.dc ?? 10, slotLevel);
    return true;
  }
  if (meta?.locates) {
    if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, [], [], undefined, concentrationSecsAt(spell, slotLevel));
    await resolveLocate(cid, casterId, casterName, spell, c.question ?? '');
    return true;
  }
  if (meta?.omen) { await castOmen(cid, casterId, casterName, spell, c.question ?? ''); return true; } // it tells its own chat line
  if (meta?.grantsShortRest) await resolveSpellRest(cid, spell, c.casterLevel, slotLevel, targets);
  else if (meta?.locksObject) await placeArcaneLock(cid, casterId, casterName, spell, c.targetIds);
  else if (meta?.maxHpBoost) await grantSpellHpBoost(cid, casterId, spell, slotLevel, targets.length ? targets : [casterId]);
  else if (meta?.enchantsWeapon) await enchantWeapon(cid, casterId, spell, slotLevel, targets);
  else if (meta?.teleportsCaster && c.at) await teleportCaster(cid, casterId, casterName, c.at, spell, c.targetIds[0]);
  else if (meta?.rollingHazard && c.dc !== undefined && (meta.rollingHazard.emanation ? cellOfId(cid, casterId) : c.at)) await placeRollingHazard(cid, casterId, spell, c.casterLevel, slotLevel, c.dc, (meta.rollingHazard.emanation ? cellOfId(cid, casterId) : c.at)!, c.chosenMode); // an emanation is laid on its caster
  else return false;
  // Held like any other concentration spell (the handler's own start is past the return this makes it take).
  if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, targets.length ? targets : [casterId], [], undefined, concentrationSecsAt(spell, slotLevel));
  void postChat(cid, { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
  return true;
}

/** Spends one use of a feature spell's pool, or says why not (moved here from combatSpellCast.ts). */
export async function spendFeaturePool(cid: string, char: Character, key: string, label: string, alt?: string): Promise<string | null> {
  const resourceUses = trySpendResource(char, key) ?? (alt ? trySpendResource(char, alt) : undefined); // the fallback pool (Intimidating Presence: a Rage use)
  if (!resourceUses) return `No uses of ${label} left`;
  await updateCharacter(cid, char.id, c => ({ ...c, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
  return null;
}

/** Wind Wall's wall: its line laid as deflecting cells from the aimed point, and the fog or gas on them blown away. */
async function raiseWindWall(cid: string, casterId: string, spell: Spell, at: { gx: number; gy: number }, aim: { gx: number; gy: number } | undefined): Promise<void> {
  const fight = fightOf(cid, casterId);
  const area = spell.combat?.area;
  const wall = spell.combat?.windWall;
  if (!fight || !area || !wall) return;
  placeHazardCells(cid, at, area, { deflects: true, durationRounds: wall.durationRounds }, fight, { casterId, name: spell.name }, spell.combat?.hazardVisual, aim);
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon?.hazardCells) return;
  const onWall = new Set(dungeon.hazardCells.filter(h => h.deflects && h.spell?.casterId === casterId && h.spell.name === spell.name).map(h => `${h.gx},${h.gy}`));
  dungeon.hazardCells = dungeon.hazardCells.filter(h => !(h.obscures && !h.darkness && onWall.has(`${h.gx},${h.gy}`)));
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** Meld into Stone: stone to step into — a wall cell beside the caster. */
function stoneBlocker(cid: string, casterId: string, casterName: string, spell: Spell): string | undefined {
  if (!spell.combat?.needsStone) return undefined;
  const dungeon = dungeonOf(cid, casterName);
  const at = cellOfId(cid, casterId) ?? dungeon?.positions?.[casterName];
  if (!dungeon?.cells || !at) return undefined; // no map to check (a town scene): the fiction's
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && dungeon.cells[at.gy + dy]?.[at.gx + dx] === 0) return undefined;
  return `${spell.name} needs stone to step into — stand beside a wall.`;
}

/** Wall of Fire's wall: the line (opaque) and a band of `bandFt` beside it on the side away from the caster, all burning with no
 * save for whoever enters or ends a turn there (the save as it rises is the save branch's). */
async function raiseFireWall(cid: string, casterId: string, spell: Spell, casterLevel: number, slotLevel: number, dc: number, at: { gx: number; gy: number }, aim: { gx: number; gy: number } | undefined): Promise<void> {
  const fight = fightOf(cid, casterId);
  const meta = spell.combat;
  const area = meta?.area;
  if (!fight || !area || !meta?.fireWall || !aim) return;
  const dmg = meta.onHit?.find(e => e.type === 'damage');
  const dice = dmg ? (resolveSpellDamageDice(dmg.scaling, casterLevel, slotLevel) ?? dmg.scaling?.base) : undefined;
  const saveEffect = { id: randomUUID(), ability: meta.save?.ability ?? 'dex', dc, dice, damageType: dmg?.damageType ?? 'Fire', oncePerTurn: true, autoFail: true };
  const caster = cellOfId(cid, casterId);
  // Which side burns: the one the caster isn't on (the sign of the cross product with the wall's direction).
  const side = (c: { gx: number; gy: number }) => Math.sign((aim.gx - at.gx) * (c.gy + 0.5 - at.gy) - (aim.gy - at.gy) * (c.gx + 0.5 - at.gx));
  const mine = caster ? side(caster) : 0;
  placeHazardCells(cid, at, area, { obscures: true, durationRounds: meta.fireWall.durationRounds, saveEffect }, fight, { casterId, name: spell.name }, meta.hazardVisual, aim);
  const band = { ...area, width: (area.width ?? 5) + meta.fireWall.bandFt * 2 };
  placeHazardCells(cid, at, band, { durationRounds: meta.fireWall.durationRounds, saveEffect }, fight, { casterId, name: spell.name }, meta.hazardVisual, aim);
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon?.hazardCells) return;
  // The band's cells on the caster's own side (and the duplicates over the wall itself) go; the wall's stay.
  const wall = new Set(dungeon.hazardCells.filter(h => h.saveEffect?.id === saveEffect.id && h.obscures).map(h => `${h.gx},${h.gy}`));
  dungeon.hazardCells = dungeon.hazardCells.filter(h => h.saveEffect?.id !== saveEffect.id || h.obscures || (!wall.has(`${h.gx},${h.gy}`) && side(h) !== mine));
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** Stone Shape: the wall cell at `at`, if she can touch it (beside her), opens into a passage. */
async function shapeStone(cid: string, casterId: string, at: { gx: number; gy: number }): Promise<void> {
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  const me = cellOfId(cid, casterId);
  if (!dungeon?.cells || !me || dungeon.cells[at.gy]?.[at.gx] !== 0 || Math.max(Math.abs(at.gx - me.gx), Math.abs(at.gy - me.gy)) > 1) return;
  dungeon.cells[at.gy]![at.gx] = 1;
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

