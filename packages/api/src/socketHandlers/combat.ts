import type { Condition, Weapon, Spell, UnarmedMode } from 'shared';
import { heightApart } from '@/combat/runtime/proximity.ts';
import { hasFeature, hitDiceLeft, hitDicePool, isWeapon, findPath, hasOriginFeat, hasLineOfSight, closedDoorCells, PACT_WEAPON_CHOICES, PACT_WEAPON_DAMAGE_TYPES, grapplerOf, speedFt, spellTargetCount, ABILITY_DEFS, ownsAbility, knownWildShapeForms, trySpendResource, spellSlotTable, resourceMax, creationLanguages } from 'shared';
import { applyWildShape } from '../combat/runtime/wildShape.ts';
import { advanceClock } from '../effects.ts';
import { randomUUID } from 'crypto';
import { getCharacter, updateCharacter, saveDungeon, loadPartyAllies } from '../storage.ts';
import { Participant } from '../domain/encounter.ts';
import { logDebug } from '../logger.ts';
import { io, campaignRoom, fightOf, positionsOf, dungeonOf, toDungeon, playerSocketIds, connected, getStateEngine, PLAYER_SIGHT_RADIUS } from '../state.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { resolveReaction } from '../combat/stateEngine/reactionPrompt.ts';
import { rollDiceRerollLow } from '../combat/dice.ts';
import { applyHealingToPlayer } from '../combat/runtime/damage.ts';
import { summonMoveGate } from '../combat/runtime/summons.ts';
import { resolveHoldEscape } from '../combat/runtime/escape.ts';
import { advanceTurn, updateAlertSelection, resolveAlertPause } from '../combat/runtime/lifecycle.ts';
import { emitResources } from '../combat/runtime/shared.ts';
import { resolveCreatureAttack } from '../combat/runtime/ai.ts';
import { applyCondition, hideSelf } from '../combat/runtime/statusEffects.ts';
import { moveIllusion } from '../combat/runtime/illusions.ts';
import { rollSkillCheck, investigateIllusion } from '../combat/runtime/rolls.ts';
import { checkTrapAt } from '../combat/runtime/traps.ts';
import { useShield } from '../combat/runtime/shields.ts';
import { standUp } from '../combat/runtime/prone.ts';
import { extinguishBurning, hasStandardBurning } from '../combat/runtime/burning.ts';
import { canMove, applyElevationChange, checkMovementTriggers } from '../combat/runtime/movement.ts';
import { tetherBlocks } from '../combat/runtime/tether.ts';
import { fearBlocks } from '../combat/runtime/fear.ts';
import type { ActionUnlockHook } from '../combat/stateEngine/hooks/ActionUnlockHook.ts';
import { releaseGrapple, dragGrappled, endBrokenGrapples } from '../combat/runtime/grapple.ts';
import { checkDungeonProximity, toggleDoor, updateFollowers, useStairs } from '../dungeon/runtime.ts';
import { endBondsApart } from '@/combat/runtime/bond.ts';
import { moveRollingHazard } from '@/combat/runtime/rollingHazard.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';
import { postChat, readChatContext } from '../partyGroups.ts';
import { judgeCharacterTurn } from '@/wandJudge.ts';
import { dashFtFor, trySpendAction, trySpendAttack, resolveShake } from './combatHelpers.ts';
import { resolvePlayerAbilityUse } from './combatAbility.ts';
import { resolveAbilityOutOfCombat } from './featureOutOfCombat.ts';
import { logError } from '../logger.ts';
import { resolveCleave, previewPlayerAttack, resolvePlayerAttack } from './combatAttack.ts';
import { resolvePlayerSpellAttack } from './combatSpellAttack.ts';
import { resolvePlayerSpellCast } from './combatSpellCast.ts';
import { readScroll } from '../combat/runtime/scrolls.ts';
import { castFromItem } from '../combat/runtime/magicItems.ts';
import { withOverchannel } from '@/combat/runtime/overchannel.ts';
import { findSpell } from '../routes/spells.ts';

export function registerCombatHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId } = ctx;

  socket.on('token:move', ({ tokenId, gx, gy }) => {
    // The mover's client already drew the token at gx/gy — every refusal below sends it back where
    // the server still has it, or that client shows it somewhere nobody else does.
    const refuse = () => {
      const at = positionsOf(campaignId, tokenId)[tokenId];
      if (at) socket.emit('token:moved', { tokenId, ...at });
    };
    void (async () => {
      if (!inSession(ctx)) return refuse();
      // Your own token, or a companion you own (Find Familiar, Unseen Servant) — nobody else's.
      const ownsToken = tokenId === ctx.player
        || fightOf(campaignId, tokenId)?.findParticipant(tokenId)?.ownerId === charId
        || (await loadPartyAllies(campaignId)).some(a => a.id === tokenId && a.ownerId === charId);
      if (!ownsToken) return refuse();
      if (fightOf(campaignId, tokenId)?.cinematic) return refuse(); // frozen for a boss finale
      if (!(await canMove(campaignId, tokenId))) return refuse();
      // Compelled Duel: no willing step to a space beyond the tether.
      const leash = tetherBlocks(campaignId, tokenId === ctx.player ? charId : tokenId, { gx, gy });
      if (leash) { socket.emit('combat:attack:blocked', { reason: leash }); return refuse(); }
      const dread = fearBlocks(campaignId, tokenId === ctx.player ? charId : tokenId, { gx, gy });
      if (dread) { socket.emit('combat:attack:blocked', { reason: dread }); return refuse(); }
      // A fight still being set up (sides, initiative — no turn order yet) holds everyone in it
      // where aggro caught them; the loading screen is already up (dungeon/runtime.ts's startDungeonCombat).
      const settingUp = fightOf(campaignId, tokenId);
      if (settingUp && !settingUp.turnOrder.length) return refuse();

      // Moves happen on the map the token is standing in — a player in a different dungeon, or out
      // in the open world, has no position here to move.
      const dungeon = dungeonOf(campaignId, tokenId);
      if (!dungeon) return;
      if (tokenId === ctx.player && feral()) return refuse();
      const positions = dungeon.positions ??= {};
      const origin = positions[tokenId];

      // Backstop for the client's own wall-aware drop gating — reject a destination no walkable
      // route reaches from the token's last known cell (or, with no known cell yet, that isn't
      // floor at all), rather than trusting whatever gx/gy the socket message carries. A shut
      // door blocks a route the same as a wall.
      const cells = dungeon.cells;
      let route: { gx: number; gy: number }[] | null = null;
      if (cells) {
        const doorBlocked = closedDoorCells(dungeon, { forMovement: true });
        route = origin ? findPath(cells, origin.gx, origin.gy, gx, gy, undefined, doorBlocked) : null;
        const blocked = origin
          ? !route
          : cells[gy]?.[gx] !== 1 || doorBlocked?.has(`${gx},${gy}`);
        if (blocked) return refuse();
        // Frightened is held to every step of the route, not just where it ends up.
        const dreadStep = route && fearBlocks(campaignId, tokenId === ctx.player ? charId : tokenId, { gx, gy }, route);
        if (dreadStep) { socket.emit('combat:attack:blocked', { reason: dreadStep }); return refuse(); }

        // A player can't drag their own token to a tile outside their own line of sight — a
        // GM-dragged creature/ally isn't gated (the GM already sees the whole map).
        if (connected.has(tokenId) && origin) {
          const sightBlocked = closedDoorCells(dungeon);
          const dist = Math.max(Math.abs(gx - origin.gx), Math.abs(gy - origin.gy));
          const visible = dist <= PLAYER_SIGHT_RADIUS && hasLineOfSight(cells, origin.gx, origin.gy, gx, gy, sightBlocked);
          if (!visible) return refuse();
        }
      }

      // A summoned creature its owner drags (Unseen Servant): commanded, leashed — see summonMoveGate.
      if (tokenId !== ctx.player) {
        const gate = await summonMoveGate(campaignId, tokenId, charId, origin, { gx, gy });
        if (gate === 'ended') return;
        if (gate) { socket.emit('combat:attack:blocked', { reason: gate }); return refuse(); }
      }
      positions[tokenId] = { gx, gy };
      toDungeon(campaignId, dungeon.id).except(socket.id).emit('token:moved', { tokenId, gx, gy });
      updateFollowers(campaignId, tokenId, gx, gy);
      void endBondsApart(campaignId); // Warding Bond: past 60 ft apart, it ends
      // A grappler drags whoever they hold; any grapple now out of reach (the held creature was
      // dragged by the GM, say) ends.
      const moverFight = fightOf(campaignId, tokenId);
      const mover = moverFight?.turnOrder.find(p => p.id === tokenId || (p.isPlayer && p.name === tokenId));
      if (moverFight && mover) {
        if (origin) dragGrappled(campaignId, moverFight, mover, origin, { gx, gy });
        await endBrokenGrapples(campaignId, moverFight);
      }
      if (origin) void checkMovementTriggers(campaignId, tokenId, origin.gx, origin.gy, gx, gy, route ?? undefined);

      if (connected.has(tokenId)) {
        void checkDungeonProximity(campaignId, gx, gy, tokenId);
      } else {
        // A dragged companion token — the AI's own movement loop checks traps step-by-step as it
        // walks, but a manual drag jumps straight to the destination with no loop to hook, so it
        // needs its own check here. No-ops safely if tokenId isn't a live participant.
        const name = fightOf(campaignId, tokenId)?.findParticipant(tokenId)?.name ?? tokenId;
        void checkTrapAt(campaignId, gx, gy, tokenId, name, false);
      }
    })();
  });

  // A refused door or stairs click tells the clicker why and is logged — silent no-ops read as a
  // broken game (Castle Black: "I can't open the chamber door or go downstairs").
  /** Cursed Blood: the curse has this turn (feralTurn.ts) — the player's own inputs are refused until it's done. */
  const feral = () => !!fightOf(campaignId, charId)?.findParticipant(charId)?.feral;
  const refuseMapUse = (what: string, reason: string | null) => {
    if (!reason) return;
    logDebug(`[dungeon] ${ctx.player} ${what} refused: ${reason}`);
    socket.emit('chat:message', { text: reason, senderName: 'System', timestamp: Date.now() });
  };
  // At 0 HP the character lies where they fell until healed: no doors, no stairs.
  const unconscious = async () => ((await getCharacter(campaignId, charId))?.currentHp ?? 1) <= 0 ? 'You\'re unconscious.' : null;

  socket.on('door:toggle', ({ doorId, characterName }) => {
    if (characterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return refuseMapUse('door', 'Doors can only be used while a session is running.');
    void unconscious().then(down => down ?? toggleDoor(campaignId, doorId, characterName)).then(reason => refuseMapUse('door', reason));
  });

  socket.on('stairs:use', ({ stairsId, characterName }) => {
    if (characterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return refuseMapUse('stairs', 'Stairs can only be used while a session is running.');
    void unconscious().then(down => down ?? useStairs(campaignId, stairsId, characterName)).then(reason => refuseMapUse('stairs', reason));
  });

  // Standing up from Prone costs half the creature's Speed in movement. The client owns the movement
  // pool and has already spent it; here the condition ends (refused at Speed 0, where you can't right yourself).
  socket.on('combat:stand', ({ targetId }) => {
    if (targetId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const char = await getCharacter(campaignId, targetId);
      if (!char) return;
      if (await standUp(campaignId, targetId, speedFt(char)) === undefined) return;
      void postChat(campaignId, { text: `${char.name} gets back on their feet.`, senderName: 'System', timestamp: Date.now() }, [targetId]);
    })();
  });

  // Sleep: "someone within 5 feet of it takes an action to shake it out of the spell's effect".
  socket.on('combat:condition:wake', ({ actorId, targetId }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolveShake(campaignId, actorId, targetId);
  });

  // Player-initiated escape attempt (Ensnaring Strike/Entangle's "make a Strength (Athletics)
  // check to escape") — spends the actor's own action, unlike saveToEnd's automatic per-turn
  // reroll. targetId is always the escaping creature itself; RAW also lets a creature within
  // reach attempt it on someone else's behalf, not modeled here (no reach/adjacency check exists
  // for a non-attack action yet).
  socket.on('combat:condition:escape', ({ targetId, name }) => {
    if (targetId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      if (!fightOf(cid, targetId)) return;

      // Burning (2024 hazard): an action to drop Prone and roll on the ground puts the fire out — no check.
      if (name === 'Burning') {
        if (!hasStandardBurning(cid, targetId) || !trySpendAction(cid, targetId, 'action')) return;
        await applyCondition(cid, targetId, 'Prone', targetId);
        await extinguishBurning(cid, targetId);
        const who = fightOf(cid, targetId)?.findParticipant(targetId)?.name ?? targetId;
        void postChat(cid, { text: `${who} drops and rolls — the flames go out.`, senderName: 'System', timestamp: Date.now() }, [targetId]);
        return;
      }

      await resolveHoldEscape(cid, targetId, targetId, name);
    })();
  });

  // The same check made for someone else — "a creature within reach of it" (Ensnaring Strike). The actor spends their own action.
  socket.on('combat:condition:free', ({ actorId, targetId, name }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolveHoldEscape(campaignId, actorId, targetId, name);
  });

  // Elevation tracker — a token/player's height off the ground (Feather Fall, falling damage).
  // No permission gate on who can set whose: GM narration ("you fall") and a player's own
  // Jump/climb both need to move it, same trust model as token:move.
  socket.on('combat:elevation:set', ({ targetId, elevationFt }) => {
    if (targetId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    if (!fightOf(campaignId, targetId)) return;
    void applyElevationChange(campaignId, targetId, elevationFt);
  });

  // Client owns movement math; this mirror exists only so a refresh mid-turn can restore it.
  socket.on('combat:movement:sync', ft => {
    const me = fightOf(campaignId, charId)?.findParticipant(charId);
    if (me && me.id === fightOf(campaignId, charId)?.currentActor?.id && Number.isFinite(ft)) me.movementRemainingFt = Math.max(0, ft);
  });

  // Disengage — makes this actor's movement not provoke Opportunity Attacks for the rest of
  // their turn (checkOpportunityAttacks reads Participant.disengaging directly, no hook needed).
  socket.on('combat:disengage', ({ actorId }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    const participant = fightOf(campaignId, actorId)?.findParticipant(actorId);
    if (participant) participant.disengaging = true;
  });

  // Dash/Dodge/Disengage/Hide — CombatDock's handleStandardAction marks its own action pip spent
  // immediately for every one of these (all four cost the same action), but that's local-only
  // unless this also spends the action here: the server is the resource authority (see
  // emitResources), and the next thing that queries it (e.g. a bonus-action offhand attack) would
  // otherwise report the action as still available and stomp the client's spend, making it look
  // like it "returned". Disengage/Dash additionally dispatch their own follow-up event for the
  // side effect that's actually theirs (disengaging flag / bonus movement) — this only owns the
  // shared action spend.
  socket.on('combat:standardAction:used', ({ actorId, key, effect }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    if (!trySpendAction(campaignId, actorId, 'action')) return;
    if (key === 'hide') void hideSelf(campaignId, actorId);
    if (key === 'dash') {
      void getCharacter(campaignId, actorId).then(async char => socket.emit('movement:granted', { ft: char ? await dashFtFor(campaignId, char) : 30 }));
      return;
    }
    if (!effect) return;
    const participant = fightOf(campaignId, actorId)?.findParticipant(actorId);
    if (!participant || participant.activeEffects.includes(effect)) return;
    participant.activeEffects.push(effect);
    emitResources(campaignId, participant);
  });

  socket.on('combat:shield', ({ actorId, use, at }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void useShield(campaignId, actorId, use, at).then(reason => { if (reason) socket.emit('combat:attack:blocked', { reason }); });
  });

  // A HUD action a spell unlocked (Jump). The hook says what is on offer; "once on each of its turns" is the server's to count,
  // marked on the participant (cleared with the rest of its turn's effects) so a reload or a second client can't use it twice.
  socket.on('combat:unlock:use', ({ actorId, action }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    const refuse = (reason: string) => socket.emit('combat:attack:blocked', { reason });
    const hook = (getStateEngine(campaignId).getHooksOwnedBy(actorId, 'actionUnlock') as ActionUnlockHook[]).find(h => h.action === action && h.activeNow(getStateEngine(campaignId)));
    if (!hook?.grantsMovementFt) return refuse(`You have no ${action} to use`);
    const participant = fightOf(campaignId, actorId)?.findParticipant(actorId);
    if (!participant) return;
    const mark = `Used ${action}`;
    if (hook.oncePerTurn && participant.activeEffects.includes(mark)) return refuse(`You can ${action} once on each of your turns`);
    if (hook.oncePerTurn) { participant.activeEffects.push(mark); emitResources(campaignId, participant); }
    socket.emit('movement:granted', { ft: hook.grantsMovementFt });
  });

  // Illusion detection (Disguise Self) — works with or without active combat, same as casting
  // the spell itself does. Results go only to the investigator's own socket: RAW's "you see
  // through it" is knowledge specific to them, not a public reveal to the whole table.
  socket.on('combat:illusion:investigate', ({ targetId, investigatorId }) => {
    if (investigatorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      // A placed illusion (Minor Illusion): the Study action, Investigation against the caster's save DC.
      const placed = dungeonOf(cid, ctx.player ?? '')?.entities.find(e => e.id === targetId && e.illusion);
      if (placed?.illusion) {
        if (placed.illusion.casterId === investigatorId) return; // you know your own image for what it is
        const dungeon = dungeonOf(cid, ctx.player ?? '')!;
        const dc = placed.illusion.dc ?? 10;
        if (placed.illusion.seenBy.includes(investigatorId)) return;
        if (fightOf(cid, investigatorId) && !trySpendAction(cid, investigatorId, 'action')) return;
        const check = await rollSkillCheck(cid, investigatorId, 'Investigation', dc);
        if (check.succeeded) {
          placed.illusion.seenBy = [...placed.illusion.seenBy, investigatorId];
          void saveDungeon(cid, dungeon);
          broadcastDungeon(cid, dungeon);
        }
        const sid = playerSocketIds.get(investigatorId);
        if (sid) io.to(sid).emit('combat:illusion:investigate:result', { targetId, targetName: placed.name, tags: [{ tagName: 'Illusion', succeeded: check.succeeded, roll: check.roll, bonus: check.bonus, total: check.total, dc, breakdown: check.breakdown }] });
        void postChat(cid, { text: check.succeeded ? `You study the ${placed.name} and see through it — it is an illusion, and it grows faint to you.` : `You study the ${placed.name} but can't tell what's wrong with it.`, senderName: 'System', timestamp: Date.now() }, [investigatorId]);
        return;
      }
      // The Study action is spent whether or not there is anything to find — a refusal to spend it would give the disguise away.
      // A player's token is clicked by name; the disguise hooks are owned by their id.
      const studiedId = fightOf(cid, investigatorId)?.findParticipant(targetId)?.id ?? targetId;
      if (studiedId === investigatorId) return;
      if (fightOf(cid, investigatorId) && !trySpendAction(cid, investigatorId, 'action')) return;
      const tags = await investigateIllusion(cid, studiedId, investigatorId);
      const targetName = fightOf(cid, studiedId)?.findParticipant(studiedId)?.name
        ?? (await getCharacter(cid, studiedId))?.name ?? targetId;
      const sid = playerSocketIds.get(investigatorId);
      if (tags.length && sid) io.to(sid).emit('combat:illusion:investigate:result', { targetId: studiedId, targetName, tags });
      const seen = tags.filter(t => t.succeeded).map(t => t.tagName.toLowerCase());
      void postChat(cid, { text: seen.length ? `You study ${targetName} and see through the illusion: they are ${seen.join(', ')}.` : `You study ${targetName} but notice nothing amiss.`, senderName: 'System', timestamp: Date.now() }, [investigatorId]);
    })();
  });

  // Silent Image: "As a Magic action, you can cause the image to move to any spot within range."
  socket.on('combat:illusion:move', ({ illusionId, gx, gy }) => {
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const dungeon = dungeonOf(cid, ctx.player ?? '');
      const entity = dungeon?.entities.find(e => e.id === illusionId && e.illusion?.casterId === charId);
      const rangeFt = entity?.illusion?.moveRangeFt;
      const from = positionsOf(cid, ctx.player ?? '')[ctx.player ?? ''];
      if (!dungeon || !entity || !rangeFt || !from) return;
      if (Math.max(Math.abs(gx - from.gx), Math.abs(gy - from.gy)) * 5 > rangeFt) return;
      if (fightOf(cid, charId) && !trySpendAction(cid, charId, 'action')) return;
      moveIllusion(cid, dungeon, entity, gx, gy);
    })();
  });

  // Roll your own rolling hazard (Flaming Sphere): a Bonus Action, up to its move (runtime/rollingHazard.ts).
  socket.on('combat:hazard:move', ({ hazardId, gx, gy }: { hazardId: string; gx: number; gy: number }) => {
    if (!inSession(ctx)) return;
    void moveRollingHazard(campaignId, charId, hazardId, gx, gy).then(reason => { if (reason) socket.emit('combat:attack:blocked', { reason }); });
  });

  socket.on('combat:attack', ({ cleave, ...payload }: { attackerId: string; attackerName: string; targetId: string; weapon: Weapon; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; actionType?: 'action' | 'bonusAction'; unarmedMode?: UnarmedMode; targetPart?: string; cleave?: boolean; flurry?: boolean }) => {
    if (payload.attackerId !== charId || payload.attackerName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx) || feral()) return;
    void (cleave ? resolveCleave(campaignId, payload) : resolvePlayerAttack(campaignId, payload));
  });

  socket.on('combat:attack:preview', (payload, ack) => {
    if (typeof ack !== 'function') return;
    void previewPlayerAttack(campaignId, charId, ctx.player, payload).then(p => ack(p ?? null), () => ack(null));
  });

  // Letting go of a grapple is free (2024 PHB) — only the grappler can release their own hold.
  socket.on('combat:grapple:release', ({ grapplerId, targetId }) => {
    if (grapplerId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const held = fightOf(campaignId, grapplerId)?.findCreature(targetId);
      if (grapplerOf(held?.conditions) === grapplerId) await releaseGrapple(campaignId, targetId);
    })();
  });

  socket.on('character:familiar:delete', ({ characterId, name }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    void (async () => {
      if (typeof name !== 'string') return;
      const key = name.toLowerCase();
      const updated = await updateCharacter(campaignId, characterId, c => ({ ...c, familiars: (c.familiars ?? []).filter(f => f.name.toLowerCase() !== key) }));
      const sid = playerSocketIds.get(characterId);
      if (sid && updated) io.to(sid).emit('character:familiars:update', { characterId, familiars: updated.familiars ?? [] });
    })();
  });

  // Pact of the Blade: conjure a pact weapon (or bond a carried magic one) into the main hand —
  // a Bonus Action mid-fight, free outside one. The old conjured weapon vanishes; a bonded magic
  // weapon just stops being the pact weapon. ponytail: RAW also ends the bond after a minute more
  // than 5 ft from the weapon, or on death — neither tracked; re-bonding is the only way it ends.
  socket.on('combat:pact:bond', ({ characterId, weaponId, itemId, damageType }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const char = await getCharacter(cid, characterId);
      if (!char?.invocations?.includes('Pact of the Blade')) return;
      if (damageType && !(PACT_WEAPON_DAMAGE_TYPES as readonly string[]).includes(damageType)) return;
      const template = weaponId ? PACT_WEAPON_CHOICES.find(w => w.id === weaponId) : undefined;
      const carried = itemId ? char.inventory?.find(i => i.id === itemId) : undefined;
      // RAW bonds by touch only with a magic weapon; an attack bonus is this app's only magic marker.
      const bondable = carried && isWeapon(carried) && carried.range <= 10 && (carried.attackBonus ?? 0) > 0 ? carried : undefined;
      const weapon = template ? { ...template, id: randomUUID(), name: `Pact ${template.name}`, type: 'weapon' as const } : bondable;
      if (!weapon) return;
      if (fightOf(cid, characterId) && !trySpendAction(cid, characterId, 'bonusAction')) return;

      const dropId = char.pactWeapon?.conjured && char.pactWeapon.itemId !== weapon.id ? char.pactWeapon.itemId : undefined;
      const pactWeapon = { itemId: weapon.id, conjured: !!template, ...(damageType ? { damageType } : {}) };
      const prevMain = char.inventory?.find(i => i.id === char.equipment?.mainHand);
      const equipment = { ...char.equipment, mainHand: weapon.id };
      // Two-handed takes the off hand too; freeing it from a two-hander (or the vanished weapon) empties it.
      if (weapon.twoHanded) equipment.offHand = weapon.id;
      else if (equipment.offHand === dropId || (prevMain && isWeapon(prevMain) && prevMain.twoHanded && equipment.offHand === prevMain.id)) delete equipment.offHand;
      await updateCharacter(cid, characterId, c => ({
        ...c,
        inventory: [...(c.inventory ?? []).filter(i => i.id !== dropId), ...(template ? [weapon] : [])],
        equipment,
        pactWeapon,
      }));

      const sid = playerSocketIds.get(characterId);
      if (sid && dropId) io.to(sid).emit('character:inventory:remove', { itemId: dropId, quantity: 0 });
      if (sid && template) io.to(sid).emit('character:inventory:add', [weapon]);
      for (const slot of ['mainHand', 'offHand'] as const) {
        io.to(campaignRoom(cid)).emit('character:equipment:update', { characterId, slot, itemId: equipment[slot] ?? null });
      }
      io.to(campaignRoom(cid)).emit('character:pactWeapon:update', { characterId, pactWeapon });
      const verb = template ? 'conjures' : 'bonds with';
      void postChat(cid, { text: `${char.name} ${verb} ${weapon.name}${damageType ? ` (${damageType})` : ''}.`, senderName: 'System', timestamp: Date.now() }, [characterId]);
    })();
  });

  // Pact of the Chain: forgo your attack (the Attack action, one attack at this level) so your
  // familiar makes one attack with its Reaction. It must already be within 5 ft of the target.
  socket.on('combat:familiar:attack', ({ attackerId, targetId }) => {
    if (attackerId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const encounter = fightOf(cid, attackerId);
      const char = await getCharacter(cid, attackerId);
      if (!encounter || !char?.invocations?.includes('Pact of the Chain')) return;
      const block = (reason: string) => {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
      };
      const familiar = encounter.turnOrder.find(p => p.ownerId === attackerId && !p.isDead() && p.creature?.reactionAttack);
      const atk = familiar?.creature?.reactionAttack;
      const target = encounter.findParticipant(targetId);
      if (!familiar?.creature || !atk) return block('No familiar with an attack in this fight');
      if (!target || target.isDead()) return;
      const positions = positionsOf(cid, attackerId);
      const fpos = positions[familiar.id];
      const tpos = positions[target.isPlayer ? target.name : target.id];
      if (!fpos || !tpos || Math.max(Math.abs(fpos.gx - tpos.gx), Math.abs(fpos.gy - tpos.gy)) > 1 || heightApart(campaignId, familiar.id, target.id) > 5) {
        return block(`${familiar.name} must be within 5 ft of ${target.name}`);
      }
      if (!familiar.hasResource('reaction')) return block(`${familiar.name} has already used its Reaction`);
      if (!trySpendAttack(cid, char, 'familiar')) return; // forgoes one of the Attack action's attacks
      familiar.trySpend('reaction');
      emitResources(cid, familiar);
      await resolveCreatureAttack(cid, familiar, familiar.creature, atk, target, positions, tpos);
    })();
  });

  // Spell attack (e.g. Fire Bolt, or Spellfire Flare's blasts) — mirrors combat:attack but
  // uses the caster's spellcasting modifier for the attack roll and adds no stat mod to damage.
  // One attack roll per entry in targetIds — most spells send a single entry (spellTargetCount
  // defaults to {min:1,max:1}), darts/blasts send one per accumulated target, and Chaos
  // Bolt/Chromatic Orb's dice-triggered leap pushes extra entries onto the queue mid-resolution.
  socket.on('combat:spell:attack', (payload: { casterId: string; casterName: string; targetIds: string[]; spell: Spell; slotLevel: number; chosenDamageType?: string; targetPart?: string; metamagic?: string[]; scrollId?: string; itemCast?: { itemId: string; part: number } }) => {
    if (payload.casterId !== charId || payload.casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx) || feral()) return;
    const { scrollId, itemCast, metamagic: _m, ...cast } = payload;
    if (itemCast) { void castFromItemPart(itemCast, (spell, slotLevel) => resolvePlayerSpellAttack(campaignId, { ...cast, spell, slotLevel })); return; }
    if (!scrollId) { void withOverchannel(campaignId, payload.casterId, payload.spell, payload.slotLevel, () => resolvePlayerSpellAttack(campaignId, payload)); return; }
    void castFromScroll(scrollId, cast.spell.name, spell => resolvePlayerSpellAttack(campaignId, { ...cast, spell, slotLevel: spell.level }));
  });

  socket.on('combat:spell:cast', payload => {
    if (payload.casterId !== charId || payload.casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx) || feral()) return;
    const { scrollId, itemCast, ritual: _r, metamagic: _m, ...cast } = payload;
    if (itemCast) { void castFromItemPart(itemCast, (spell, slotLevel) => resolvePlayerSpellCast(campaignId, { ...cast, spell, slotLevel })); return; }
    if (!scrollId) { void withOverchannel(campaignId, payload.casterId, payload.spell, payload.slotLevel, () => resolvePlayerSpellCast(campaignId, payload)); return; }
    void castFromScroll(scrollId, cast.spell.name, spell => resolvePlayerSpellCast(campaignId, { ...cast, spell, slotLevel: spell.level }));
  });

  /** A magic item's power or spell (runtime/magicItems.ts): rebuilt from the item, cast at its DC, paid by its charges. */
  async function castFromItemPart({ itemId, part }: { itemId: string; part: number }, run: (spell: Spell, slotLevel: number) => Promise<unknown>): Promise<void> {
    const reason = await castFromItem(campaignId, charId, itemId, part, run);
    if (reason) socket.emit('combat:attack:blocked', { reason });
  }

  /** A spell read off a Spell Scroll (runtime/scrolls.ts): the catalogue's spell at its own level — never upcast, a
   * ritual or shaped by Metamagic — paid by the scroll. A refusal goes back like any blocked cast. */
  async function castFromScroll(scrollId: string, spellName: string, run: (spell: Spell) => Promise<unknown>): Promise<void> {
    const spell = findSpell(spellName);
    const reason = spell ? await readScroll(campaignId, charId, scrollId, spell, () => run(spell)) : `No spell called ${spellName}`;
    if (reason) socket.emit('combat:attack:blocked', { reason });
  }

  // Generic "use ability" action — see resolvePlayerAbilityUse.
  socket.on('combat:ability:use', ({ casterId, casterName, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }: { casterId: string; casterName: string; abilityKey: string; targetId?: string; chosenItem?: string; chosenAmount?: number; cureCondition?: Condition }) => {
    if (casterId !== charId || casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx) || feral()) return;
    void resolvePlayerAbilityUse(campaignId, { casterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition });
  });

  // Wild Shape out of a fight (scouting as a cat): no action economy, the use is still spent. In a fight it is the HUD's Bonus Action.
  socket.on('character:wildShape', ({ characterId, form }) => {
    if (characterId !== charId || !inSession(ctx)) return;
    const refuse = (reason: string) => socket.emit('combat:attack:blocked', { reason });
    void (async () => {
      if (fightOf(campaignId, characterId)) return refuse('In a fight, Wild Shape is a Bonus Action on your turn');
      const char = await getCharacter(campaignId, characterId);
      if (!char || !ownsAbility(char, ABILITY_DEFS['wildShape']!)) return refuse("You can't Wild Shape");
      if (form === null) return void applyWildShape(campaignId, characterId, null).then(why => why && refuse(why));
      if (typeof form !== 'string' || !knownWildShapeForms(char).some(f => f.name === form)) return refuse('Pick a Beast form you know');
      const uses = trySpendResource(char, 'wildShape');
      if (!uses) return refuse('No uses of Wild Shape left');
      await updateCharacter(campaignId, characterId, c => ({ ...c, resourceUses: uses }));
      io.to(campaignRoom(campaignId)).emit('combat:player:featureResources', { characterId, resourceUses: uses });
      const why = await applyWildShape(campaignId, characterId, form);
      if (why) refuse(why);
    })();
  });

  // A feature out of a fight, from the sheet's Skills tab (featureOutOfCombat.ts). In a fight it is combat:ability:use.
  socket.on('character:ability:use', ({ characterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }) => {
    if (characterId !== charId || !inSession(ctx)) return;
    void resolveAbilityOutOfCombat(campaignId, { casterId: characterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition })
      .then(reason => { if (reason) socket.emit('combat:attack:blocked', { reason }); })
      .catch(err => logError('character:ability:use', err));
  });

  // A character made before languages existed picks its two Standard languages once, on the sheet.
  socket.on('character:languages:set', ({ characterId, languages }) => {
    if (characterId !== charId) return;
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      if (!char || char.languages) return socket.emit('combat:attack:blocked', { reason: 'Your languages are already chosen' });
      const picked = creationLanguages(languages);
      if (picked.length < 3) return socket.emit('combat:attack:blocked', { reason: 'Pick two standard languages' });
      await updateCharacter(campaignId, characterId, c => ({ ...c, languages: picked }));
      socket.emit('character:reward:update', { characterId }); // the sheet refetches
    })();
  });

  // Warlock 2 Magical Cunning: a 1-minute rite out of a fight — back come expended Pact Magic slots, up to half the
  // maximum (round up; all of them with Eldritch Master, Warlock 20), once per Long Rest. The minute goes on the world clock.
  socket.on('character:magicalCunning', ({ characterId }) => {
    if (characterId !== charId || !inSession(ctx)) return;
    const refuse = (reason: string) => socket.emit('combat:attack:blocked', { reason });
    void (async () => {
      if (fightOf(campaignId, characterId)) return refuse('Magical Cunning takes a minute — not in a fight');
      const char = await getCharacter(campaignId, characterId);
      const pact = char ? spellSlotTable(char).pact : undefined;
      if (!char || !pact || resourceMax(char, 'magicalCunning') <= 0) return refuse("You don't have Magical Cunning");
      const used = char.pactSlotsUsed ?? 0;
      if (used <= 0) return refuse('No Pact Magic slots to regain');
      const uses = trySpendResource(char, 'magicalCunning');
      if (!uses) return refuse('Magical Cunning is spent until your next Long Rest');
      // Warlock 20 Eldritch Master: every expended Pact Magic slot comes back.
      const pactSlotsUsed = hasFeature(char, 'Eldritch Master') ? 0 : Math.max(0, used - Math.ceil(pact.count / 2));
      await updateCharacter(campaignId, characterId, c => ({ ...c, pactSlotsUsed, resourceUses: uses }));
      io.to(campaignRoom(campaignId)).emit('combat:player:slots', { characterId, spellSlotsUsed: char.spellSlotsUsed ?? [], pactSlotsUsed });
      io.to(campaignRoom(campaignId)).emit('combat:player:featureResources', { characterId, resourceUses: uses });
      await advanceClock(campaignId, 60);
      void postChat(campaignId, { text: `${char.name} performs a short rite and regains ${used - pactSlotsUsed} Pact Magic slot${used - pactSlotsUsed === 1 ? '' : 's'}.`, senderName: 'System', timestamp: Date.now() }, [characterId]);
    })();
  });

  socket.on('combat:reaction:respond', ({ requestId, spellName }) => {
    resolveReaction(requestId, spellName, socket.id);
  });

  socket.on('combat:alert:select', ({ characterId, targetId }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    const encounter = fightOf(campaignId, characterId);
    if (encounter) updateAlertSelection(encounter, characterId, targetId);
  });

  socket.on('combat:alert:resolve', ({ characterId, targetId }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    const encounter = fightOf(campaignId, characterId);
    if (encounter) resolveAlertPause(campaignId, encounter, characterId, targetId);
  });

  // Origin feat Healer: Utilize action, expend a Healer's Kit use to tend an ally within 5ft.
  // That ally spends one of their own Hit Dice, rolled here (rerollable once on a 1) + the
  // healer's Proficiency Bonus. Hit Dice only exist for player characters, so the target must be one.
  socket.on('combat:healerKit:use', ({ casterId, casterName, targetId }) => {
    if (casterId !== charId || casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const encounter = fightOf(cid, casterId);
      if (!encounter) return;

      const char = await getCharacter(cid, casterId);
      if (!char || !hasOriginFeat(char, 'Healer')) return;
      const kit = char.inventory?.find(i => i.name === "Healer's Kit" && i.quantity > 0);
      if (!kit) return;

      const casterParticipant = encounter.findParticipant(casterId);
      const targetParticipant = encounter.findParticipant(targetId);
      if (!casterParticipant || casterParticipant.isDead() || !targetParticipant || targetParticipant.isDead() || !targetParticipant.isPlayer) return;

      const positions = positionsOf(cid, casterId);
      const casterPos = positions[casterParticipant.name] ?? positions[casterId];
      const targetPos = positions[targetParticipant.name] ?? positions[targetId];
      if (!casterPos || !targetPos || Math.max(Math.abs(casterPos.gx - targetPos.gx), Math.abs(casterPos.gy - targetPos.gy)) > 1 || heightApart(cid, casterId, targetId) > 5) return;

      const targetChar = await getCharacter(cid, targetId);
      if (!targetChar) return;
      const dieSize = hitDiceLeft(targetChar)[0];
      if (!dieSize) return;

      if (!trySpendAction(cid, casterId, 'action')) return;

      const quantity = kit.quantity - 1;
      await updateCharacter(cid, casterId, c => ({
        ...c,
        inventory: quantity > 0
          ? (c.inventory ?? []).map(i => i.id === kit.id ? { ...i, quantity } : i)
          : (c.inventory ?? []).filter(i => i.id !== kit.id),
      }));
      const casterSid = playerSocketIds.get(casterId);
      if (casterSid) io.to(casterSid).emit('character:inventory:remove', { itemId: kit.id, quantity: Math.max(0, quantity) });

      const healAmount = rollDiceRerollLow(`1d${dieSize}`, 1) + (char.proficiencyBonus ?? 2);
      await updateCharacter(cid, targetId, c => {
        const remaining = hitDiceLeft(c);
        remaining.shift();
        const used: Record<string, number> = {};
        for (const size of hitDicePool(c)) used[size] = (used[size] ?? 0) + 1;
        for (const size of remaining) used[size]!--;
        return { ...c, hitDiceUsed: hitDicePool(c).length - remaining.length, hitDiceUsedBySize: used };
      });
      applyHealingToPlayer(cid, targetParticipant, targetId, healAmount, 'Healer', casterId);

      const msg = { text: `${casterName} tends to ${targetParticipant.name} with a Healer's Kit, restoring ${healAmount} HP.`, senderName: 'System', timestamp: Date.now() };
      void postChat(cid, msg, [casterId]);
    })();
  });

  socket.on('combat:turn:end', () => {
    const encounter = fightOf(campaignId, charId);
    const actor = encounter?.currentActor;
    console.log(`[turn] combat:turn:end received — currentActor=${actor?.name ?? 'none'} isPlayer=${actor?.isPlayer}`);
    // Only the actor can end their own turn — a late click from someone whose fight was just merged
    // into this one must not skip whoever's actually up.
    if (actor?.isPlayer && actor.id === charId && !encounter?.cinematic && !actor.feral) {
      // Unused on-hit buffs (e.g. Divine Smite) expire if not spent by end of turn — advanceTurn drops them.
      if (encounter) advanceTurn(campaignId, encounter);
      // A held cored wand weighs the turn just ended (wandJudge.ts).
      void (async () => {
        const char = await getCharacter(campaignId, charId);
        if (char) await judgeCharacterTurn(campaignId, char, await readChatContext(campaignId, [charId]));
      })();
    }
  });
}

export { sleep, cellsOfId, participantsNearPoint, hasHostileWithinMeleeRange, hasHelpfulAllyWithinMeleeRange, resolveSplashAoE, expiryOf, grantItem, grantWeapon, sanitizeFamiliar, companionFor, rememberFamiliar, grantCompanion, effectOriginCell, isRangedWeapon, pendingBonusFor, dashFtFor, trySpendAction, pickChainTarget, impactVisualFor, placeTrapSpell, placeFollowingObject, placeHazardCells, clearHazardCells, targetBeyondAttackerVisionInDarkness, resolveShake } from './combatHelpers.ts';
export { resolvePlayerAbilityUse } from './combatAbility.ts';
export { spellModeSources, resolveCleave, previewPlayerAttack, resolvePlayerAttack } from './combatAttack.ts';
export { canonicalTargetIds, resolvePlayerSpellAttack } from './combatSpellAttack.ts';
export type { SpellCastPayload } from './combatSpellAttack.ts';
export { resolvePlayerSpellCast } from './combatSpellCast.ts';
