import { concentrationSecs, hasFeature, type Condition, type ConcentrationLink } from 'shared';
import { getCharacter, listCharacters } from '../../storage.ts';
import { findSpell } from '../../routes/spells.ts';
import { getWorldTimeSecs } from './environment.ts';
import { io, campaignRoom, fightOf, toFightOf, getStateEngine } from '../../state.ts';
import { fmtMod } from '../dice.ts';
import { removeCondition } from '../conditions/rollModeFor.ts';
import { rollSavingThrow, emitCombatRoll } from './rolls.ts';
import { applyCondition, clearCondition, conditionsHolder } from './statusEffects.ts';
import { postChat } from '../../partyGroups.ts';
import { endLastingFrom } from './potions.ts';
import { clearHazardsOf } from './hazards.ts';
import { clearIllusionsOf } from './illusions.ts';
import { clearRollingHazardsOf } from '@/combat/runtime/rollingHazard.ts';
import { dropConjuredWeapons } from '@/combat/runtime/conjuredWeapons.ts';
import { syncAllZones } from '@/combat/runtime/zones.ts';
import { endBreathsFrom } from '@/combat/runtime/breath.ts';
import { VanishHook } from '@/combat/runtime/vanish.ts';
import { LevitateHook } from '@/combat/runtime/levitate.ts';
import { PolymorphHook } from '@/combat/runtime/polymorph.ts';
import { clearShellsOf } from '@/combat/runtime/magicCircle.ts';
import { releaseHandGrapples } from '@/combat/runtime/hand.ts';
import { lowerWallsOf } from '@/combat/runtime/walls.ts';
import { detonateBeads } from '@/combat/runtime/evocation7.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';

/** Ends whatever targetId is concentrating on — tears down its linked hooks. No-op if not concentrating. */
export async function breakConcentration(cid: string, targetId: string): Promise<void> {
  const holder = await conditionsHolder(cid, targetId);
  const link = holder?.conditions?.find(c => c.name === 'Concentrating')?.concentration;
  if (!holder || !link) return;

  // The spell ends with its concentration: every condition its hooks put on a target (Entangle's
  // Restrained, Tasha's Prone + Incapacitated, Sleep, Cause Fear) goes with them. unregisterBySource
  // alone just deleted the hooks and left those conditions on with nothing left to end them.
  const engine = getStateEngine(cid);
  for (const ownerId of link.targetIds) {
    for (const hook of engine.hooksFrom(ownerId, link.spellName)) {
      if (hook instanceof RecurringDamageHook || hook instanceof VanishHook || hook instanceof LevitateHook || hook instanceof PolymorphHook) await hook.forceEnd(engine); // a banished creature comes back; a levitated one floats down
    }
    engine.unregisterBySource(ownerId, link.spellName);
  }
  engine.unregisterBySource(targetId, link.spellName); // and the caster's own hooks of it (Bestow Curse's Necrotic rider)
  { // and what it summoned (Giant Insect)
    const [{ loadPartyAllies }, { endSummon }] = await Promise.all([import('@/storage.ts'), import('@/combat/runtime/summons.ts')]);
    for (const a of (await loadPartyAllies(cid)).filter(x => x.ownerId === targetId && x.summonedBy === link.spellName)) await endSummon(cid, a.id, `${a.name} vanishes.`);
  }
  // What it leaves behind on those it held (Haste's lethargy).
  const after = findSpell(link.spellName)?.combat?.whenEnds;
  if (after?.length) {
    const { registerSpellHooks } = await import('@/combat/stateEngine/registerSpellHooks.ts'); // lazy: it reaches back here
    for (const ownerId of link.targetIds) {
      if (!fightOf(cid, ownerId)?.findParticipant(ownerId)) continue;
      await registerSpellHooks(engine, after, `${link.spellName} (wearing off)`, { ownerId, casterId: targetId, casterLevel: 1, slotLevel: 1, currentRound: fightOf(cid, ownerId)?.currentRound?.number ?? 1 });
    }
  }
  for (const { targetId: heldId, name } of link.conditions ?? []) await clearCondition(cid, heldId, name);
  await endLastingFrom(cid, link.targetIds, targetId, link.spellName); // a spell's lasting effects (Fly) end with it
  clearHazardsOf(cid, targetId, link.spellName); // damaging ground (Create Bonfire) ends with the concentration
  await syncAllZones(cid, targetId); // and a zone's conditions go with its cells (Silence)
  clearIllusionsOf(cid, targetId, link.spellName); // so does a placed image (Silent Image)
  clearRollingHazardsOf(cid, targetId, link.spellName); // and a rolling sphere (Flaming Sphere)
  clearShellsOf(cid, targetId, link.spellName); // and a barrier round the caster (Antilife Shell)
  await releaseHandGrapples(cid, targetId, link.spellName); // and what its hand held (Bigby's Hand)
  lowerWallsOf(cid, targetId, link.spellName); // and a conjured wall (Wall of Force)
  await detonateBeads(cid, targetId, link.spellName); // and a bead bursts (Delayed Blast Fireball)
  await dropConjuredWeapons(cid, targetId, link.spellName); // and a conjured blade (Flame Blade)
  await endBreathsFrom(cid, targetId); // and a breath given (Dragon's Breath)
  const conditions = await holder.update(c => removeCondition(c, 'Concentrating'));
  // Unlike setCondition's other callers (applyCondition/removeConditionByName), this wrote
  // directly via the holder and skipped the broadcast — the client's own copy of `conditions`
  // (character.conditions, what the Spells tab's free-recast check reads) never found out
  // concentration ended, so a caster who wanted to redirect Hex/Hunter's Mark to a new target for
  // free (RAW: no slot spent while already concentrating) saw the Cast button disabled once their
  // one spell slot was gone, even though the server would have let the redirect through free.
  io.to(campaignRoom(cid)).emit('character:condition:update', { targetId, conditions });

  const marks = fightOf(cid, targetId)?.marks;
  const mark = marks?.get(targetId);
  if (marks && mark) {
    marks.delete(targetId);
    toFightOf(cid, targetId).emit('combat:mark', { casterId: targetId, targetId: mark.targetId, targetName: mark.targetName, spellName: mark.spellName, active: false });
  }

  console.log(`[concentration] ${holder.label} loses concentration on ${link.spellName}`);
  const msg = { text: `${holder.label} loses concentration on ${link.spellName}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [targetId]);
  toFightOf(cid, targetId).emit('combat:concentration', { targetId, targetName: holder.label, spellName: null });
}

/** True when targetId is concentrating on anything. */
export async function isConcentrating(cid: string, targetId: string): Promise<boolean> {
  return !!(await conditionsHolder(cid, targetId))?.conditions?.some(c => c.name === 'Concentrating');
}

/** True when casterId is currently concentrating on exactly spellName — gates free recasts (Hunter's Mark, Witch Bolt). */
export async function isConcentratingOn(cid: string, casterId: string, spellName: string): Promise<boolean> {
  const holder = await conditionsHolder(cid, casterId);
  return holder?.conditions?.find(c => c.name === 'Concentrating')?.concentration?.spellName === spellName;
}

/** The live Concentrating link when casterId is concentrating on exactly spellName, else undefined. */
export async function concentrationLinkOf(cid: string, casterId: string, spellName: string): Promise<ConcentrationLink | undefined> {
  const holder = await conditionsHolder(cid, casterId);
  const link = holder?.conditions?.find(c => c.name === 'Concentrating')?.concentration;
  return link?.spellName === spellName ? link : undefined;
}

/**
 * Starts casterId concentrating on spellName, sustained via hooks registered on hookedTargetIds.
 * 2024 rules: casting another concentration spell ends the previous one automatically, no choice
 * — so any existing concentration is broken first rather than stacking or being rejected.
 */
export async function startConcentrating(
  cid: string, casterId: string, spellName: string, hookedTargetIds: string[],
  linkedConditions: { targetId: string; name: Condition }[] = [],
  startedRound?: number,
  /** How long it lasts when the slot it was cast with stretches it (concentrationSecsAt); the spell's own duration otherwise. */
  durationSecs?: number,
): Promise<void> {
  // A sustained spell called on again while held (Call Lightning's next bolt) keeps its first casting's clock.
  const held = (await conditionsHolder(cid, casterId))?.conditions?.find(c => c.name === 'Concentrating')?.concentration;
  const keptExpiry = held?.spellName === spellName && findSpell(spellName)?.combat?.sustainedRecast ? held.expiresAtSecs : undefined;
  await breakConcentration(cid, casterId);
  const holder = await conditionsHolder(cid, casterId);
  if (!holder) return;
  // Concentration isn't a per-fight thing: it outlasts the encounter until lost, cancelled, or the
  // spell's duration runs out on the world clock (expireConcentration).
  const secs = durationSecs ?? (() => { const spell = findSpell(spellName); return spell && concentrationSecs(spell); })();
  const expiresAtSecs = keptExpiry ?? (secs ? await getWorldTimeSecs(cid) + secs : undefined);
  const conditions = await holder.update(c => [...removeCondition(c, 'Concentrating'), { name: 'Concentrating' as const, concentration: { spellName, targetIds: hookedTargetIds, ...(expiresAtSecs ? { expiresAtSecs } : {}), ...(linkedConditions.length ? { conditions: linkedConditions } : {}), ...(startedRound !== undefined ? { startedRound } : {}) } }]);
  console.log(`[concentration] ${holder.label} begins concentrating on ${spellName}`);
  io.to(campaignRoom(cid)).emit('character:condition:update', { targetId: casterId, conditions });
  toFightOf(cid, casterId).emit('combat:concentration', { targetId: casterId, targetName: holder.label, spellName });
}

/** Records a condition casterId's concentration spell just applied without a hook — a bundled
 * smite landing after concentration already started (Banishing Smite) — so breaking it clears it. */
export async function linkConcentrationCondition(cid: string, casterId: string, spellName: string, targetId: string, name: Condition): Promise<void> {
  const holder = await conditionsHolder(cid, casterId);
  await holder?.update(current => (current ?? []).map(c => c.name === 'Concentrating' && c.concentration?.spellName === spellName
    ? { ...c, concentration: { ...c.concentration, conditions: [...(c.concentration.conditions ?? []), { targetId, name }] } }
    : c));
}

/** Adds a creature to the targets casterId's concentration spell holds, so losing the concentration takes what the spell put on it away — a hook that lands on its hit target later (Ensnaring Strike's vines). */
export async function linkConcentrationTarget(cid: string, casterId: string, spellName: string, targetId: string): Promise<void> {
  const holder = await conditionsHolder(cid, casterId);
  await holder?.update(current => (current ?? []).map(c => c.name === 'Concentrating' && c.concentration?.spellName === spellName && !c.concentration.targetIds.includes(targetId)
    ? { ...c, concentration: { ...c.concentration, targetIds: [...c.concentration.targetIds, targetId] } }
    : c));
}

/** Ends every character's concentration whose duration has run out — called whenever the world clock advances. */
export async function expireConcentration(cid: string, nowSecs: number): Promise<void> {
  for (const c of await listCharacters(cid)) {
    const expiresAt = c.conditions?.find(x => x.name === 'Concentrating')?.concentration?.expiresAtSecs;
    if (expiresAt !== undefined && expiresAt <= nowSecs) await breakConcentration(cid, c.id);
  }
}

const CONCENTRATION_MIN_DC = 10;

/**
 * Called after damage lands on targetId — if they're concentrating, rolls the Constitution save
 * 5e requires (DC 10 or half the damage taken, whichever is higher) and breaks concentration on a fail.
 */
export async function checkConcentration(cid: string, targetId: string, damage: number): Promise<void> {
  const holder = await conditionsHolder(cid, targetId);
  const link = holder?.conditions?.find(c => c.name === 'Concentrating')?.concentration;
  if (!holder || !link) return;
  // Hunter 13 Relentless Hunter: taking damage can't break Concentration on Hunter's Mark.
  if (link.spellName === "Hunter's Mark") {
    const char = await getCharacter(cid, targetId);
    if (char && hasFeature(char, 'Relentless Hunter')) return;
  }

  const dc = Math.max(CONCENTRATION_MIN_DC, Math.floor(damage / 2));
  const { saved, roll, bonus, total, breakdown } = await rollSavingThrow(cid, targetId, 'con', dc, ['Concentrating']);
  console.log(`[concentration] ${holder.label} save vs DC${dc}: d20=${roll}${fmtMod(bonus)}=${total} — ${saved ? 'MAINTAINED' : 'BROKEN'}`);
  emitCombatRoll(cid, targetId, { actorName: holder.label, label: `CON save to keep concentrating on ${link.spellName}`, dc, success: saved, breakdown });
  if (!saved) await breakConcentration(cid, targetId);
}

