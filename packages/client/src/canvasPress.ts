import type { EnemyStatBlock, Dungeon, TurnOrderEntry } from 'shared';
import { creatureInArea, explorationAim, isTargetableObject, partSpecsFor, spellRangeFeet, spellTargetCount, closedDoorCells } from 'shared';
import { dispatch} from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { CELL, TOKEN_R, DOOR_BUTTON_R } from './canvas/constants.ts';
import { bfsReachable } from './canvas/geometry.ts';
import { inArea, resolveAoeOrigin, nearestRingCell } from './canvas/aoe.ts';
import type { Dispatch, SetStateAction, RefObject } from 'react';

/** What the GM's map hands the Canvas: the creature they may drag (its turn waits on them), and a token picked. */
export interface GmPress {
  dragId?: string | null;
  onPick?: (tokenId: string) => void;
  /** The arena editor is open (docs/CO-GM.md, chunk 2b): a left press goes to it, where it landed in cells, with how to
   * turn later pointer positions into cells for the drag. */
  edit?: (at: { x: number; y: number }, toCell: (clientX: number, clientY: number) => { x: number; y: number }) => void;
  /** Filled by the Canvas: where a map point (in cells) is on the page, and a cell's size on screen — the editor's
   * preview draws with it. */
  cameraRef?: { current: GmCamera | null };
}

export interface GmCamera {
  toScreen: (p: { x: number; y: number }) => { x: number; y: number };
  cellPx: () => number;
}

export function makePressAction({ elevations, partMenu, targetingRef, sessionActive, encounter, isMyTurnRef, aimsAtParts, enemyAt, dungeonPanRef, reachCells, setPartMenu, setPartHover, isPanningRef, panStartRef, dungeon, tokenPositions, dungeonZoomRef, allyAt, player, aoeMouseRef, movingIllusionRef, characterId, armStairsRecenter, connected, multiTargetsRef, setMultiTargetsPicked, deadCreatureIds, invisible, attackEnemy, reachableRef, speed, visibleCells, combatReachableRef, movementRemaining, moveCostMultiplier, dragRef, dragOffset, companions, gm }: {
  /** Height off the ground by participant id (combat:elevation:update) — height counts in range and areas. */
  elevations: Record<string, number>;
  partMenu: { x: number; y: number; enemy: EnemyStatBlock; parts: string[]; } | null;
  targetingRef: RefObject<TargetingStartPayload | null>;
  sessionActive: boolean;
  encounter: EnemyStatBlock[] | null | undefined;
  isMyTurnRef: RefObject<boolean>;
  aimsAtParts: (t: TargetingStartPayload | null) => t is Extract<TargetingStartPayload, { kind: "weapon" | "spell"; }>;
  enemyAt: (mx: number, my: number, maxRangeCells: number) => EnemyStatBlock | undefined;
  dungeonPanRef: RefObject<{ x: number; y: number; }>;
  reachCells: (t: TargetingStartPayload) => number;
  setPartMenu: Dispatch<SetStateAction<{ x: number; y: number; enemy: EnemyStatBlock; parts: string[]; } | null>>;
  setPartHover: Dispatch<SetStateAction<string | null>>;
  isPanningRef: RefObject<boolean>;
  panStartRef: RefObject<{ mx: number; my: number; px: number; py: number; }>;
  dungeon: Dungeon | undefined;
  tokenPositions: Record<string, { gx: number; gy: number; teleport?: boolean; }> | undefined;
  dungeonZoomRef: RefObject<number>;
  allyAt: (mx: number, my: number, maxRangeCells: number, includeSelf: boolean) => string | undefined;
  player: string;
  aoeMouseRef: RefObject<{ gx: number; gy: number; } | null>;
  movingIllusionRef: RefObject<string | null>;
  characterId: string;
  armStairsRecenter: (fromPos: { gx: number; gy: number; }) => void;
  connected: string[];
  multiTargetsRef: RefObject<string[]>;
  setMultiTargetsPicked: Dispatch<SetStateAction<number>>;
  deadCreatureIds: Set<string> | undefined;
  invisible: Record<string, boolean>;
  attackEnemy: (t: Extract<TargetingStartPayload, { kind: "weapon" | "spell"; }>, enemy: EnemyStatBlock, targetPart?: string) => void;
  reachableRef: RefObject<Set<string> | null>;
  speed: number;
  visibleCells: Set<string> | null;
  combatReachableRef: RefObject<Set<string> | null>;
  movementRemaining: number;
  moveCostMultiplier: number;
  dragRef: RefObject<{ id: string; x: number; y: number; } | null>;
  dragOffset: RefObject<{ x: number; y: number; }>;
  companions: TurnOrderEntry[];
  /** The GM's seat (coGm/GmMap.tsx): no token of their own, no turn gate. */
  gm?: GmPress;
}) {
function pressAction(e: React.MouseEvent<HTMLCanvasElement>): (() => void) | undefined {

    // The part menu is open: a left click on the board only closes it (the window listener does that).
    if (partMenu && e.button === 0) { e.preventDefault(); return; }

    // Right-click an enemy in reach while aiming an attack: pick a part from a menu instead of panning.
    const aimed = targetingRef.current;
    if (e.button === 2 && sessionActive && encounter && isMyTurnRef.current && aimsAtParts(aimed)) {
      const rect = e.currentTarget.getBoundingClientRect();
      const enemy = enemyAt(e.clientX - rect.left - dungeonPanRef.current.x, e.clientY - rect.top - dungeonPanRef.current.y, reachCells(aimed));
      // The body heads the list: a plain attack, as a left click (a random part on a hit). A creature with no parts gets no menu.
      const parts = enemy ? ['body', ...partSpecsFor(enemy).map(p => p.name)] : [];
      if (enemy && parts.length > 1) {
        setPartMenu({ x: e.clientX, y: e.clientY, enemy, parts });
        setPartHover(null);
        e.preventDefault();
        return;
      }
    }

    // Right-mouse: start pan
    if (e.button === 2) {
      isPanningRef.current = true;
      panStartRef.current = { mx: e.clientX, my: e.clientY, px: dungeonPanRef.current.x, py: dungeonPanRef.current.y };
      e.currentTarget.style.cursor = 'grabbing';
      e.preventDefault();
      return;
    }

    // The GM's arena editor takes left presses, session on or off.
    if (gm?.edit && e.button === 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      const toCell = (clientX: number, clientY: number) => {
        const cellSz = CELL * dungeonZoomRef.current;
        return { x: (clientX - rect.left - dungeonPanRef.current.x) / cellSz, y: (clientY - rect.top - dungeonPanRef.current.y) / cellSz };
      };
      e.preventDefault();
      gm.edit(toCell(e.clientX, e.clientY), toCell);
      return;
    }

    // No moves, attacks, or targeting while the session is paused/ended — panning above still works
    if (!sessionActive) return;

    // Exploration mode: dungeon loaded, no active encounter — free click-hold movement,
    // no turn-gating, no targeting (those are combat-only concerns)
    const exploring = !!dungeon && !encounter;
    if (!exploring && (!encounter || !tokenPositions)) return;
    if (!tokenPositions) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rawMx = e.clientX - rect.left;
    const rawMy = e.clientY - rect.top;
    const panX = dungeonPanRef.current.x;
    const panY = dungeonPanRef.current.y;
    const hdCellSz = CELL * dungeonZoomRef.current;
    const mx = rawMx - panX;
    const my = rawMy - panY;

    // The GM drags the creature whose turn waits on them (the drop sends its id through vtt:token:move); a press on
    // any other token picks it.
    if (gm) {
      const hit = Object.keys(tokenPositions).find(id => {
        const p = tokenPositions[id]!;
        return Math.hypot(mx - (p.gx * hdCellSz + hdCellSz / 2), my - (p.gy * hdCellSz + hdCellSz / 2)) <= TOKEN_R;
      });
      if (!hit) return;
      e.preventDefault();
      if (hit !== gm.dragId) return () => gm.onPick?.(hit);
      const p = tokenPositions[hit]!;
      const cx = p.gx * hdCellSz + hdCellSz / 2, cy = p.gy * hdCellSz + hdCellSz / 2;
      reachableRef.current = null;
      dragRef.current = { id: hit, x: cx + panX, y: cy + panY };
      dragOffset.current = { x: rawMx - (cx + panX), y: rawMy - (cy + panY) };
      e.currentTarget.style.cursor = 'grabbing';
      return;
    }

    // A healing item (InventoryTab): yourself or a party member within 5 ft — exploring a dungeon, or on your turn in a fight.
    if (targetingRef.current?.kind === 'item' && (exploring || isMyTurnRef.current)) {
      const t = targetingRef.current;
      const target = allyAt(mx, my, reachCells(t), true);
      e.preventDefault();
      return () => {
        if (target) dispatch('vtt:consumable:used', { item: t.item, characterId: t.casterId, ...(target !== player ? { targetName: target } : {}) });
        else dispatch('vtt:targeting:cancel', {});
      };
    }

    // Trap placement (Snare) works in exploration mode too — explorationCastable spells skip
    // the turn-gated targeting flow below entirely, since there's no turn to gate against. Cast
    // mid-combat, this doesn't fire (exploring is false) and it falls through to the normal
    // turn-gated placesTrap handling further down instead.
    if (exploring && targetingRef.current?.kind === 'spell' && targetingRef.current.spell.combat?.placesTrap) {
      const targetingNow = targetingRef.current;
      const spell = targetingNow.spell;
      const playerPos = tokenPositions[player];
      e.preventDefault();
      return () => {
        if (!playerPos) return;
        const ring = nearestRingCell(playerPos, aoeMouseRef.current);
        dispatch('vtt:combat:spell:cast', {
          casterName: player, casterId: targetingNow.casterId, spell,
          slotLevel: targetingNow.slotLevel ?? spell.level, targetIds: [],
          chosenDamageType: targetingNow.chosenDamageType,
          originGx: ring.gx, originGy: ring.gy,
          ...(targetingNow.ritual ? { ritual: true } : {}),
          ...(targetingNow.scrollId ? { scrollId: targetingNow.scrollId } : {}),
          ...(targetingNow.itemCast ? { itemCast: targetingNow.itemCast } : {}),
        });
      };
    }

    // A spell cast out of a fight at a door or container (Arcane Lock), or at party members (Aid, Longstrider): click it /
    // them (as many as the spell allows); a click on empty ground casts at the ones picked so far, or cancels with none.
    if (exploring && targetingRef.current?.kind === 'spell' && explorationAim(targetingRef.current.spell)) {
      const t = targetingRef.current;
      const playerPos = tokenPositions[player];
      const aim = explorationAim(t.spell);
      const entity = aim === 'entity' && playerPos ? lockableAt(mx, my, hdCellSz, playerPos, reachCells(t)) : undefined;
      const ally = aim === 'party' ? allyAt(mx, my, reachCells(t), true) : undefined;
      const cell = aim === 'point' ? { originGx: Math.floor(mx / hdCellSz), originGy: Math.floor(my / hdCellSz) } : undefined;
      e.preventDefault();
      return () => {
        if (cell) dispatch('vtt:combat:spell:cast', { casterName: player, casterId: t.casterId, spell: t.spell, slotLevel: t.slotLevel ?? t.spell.level, targetIds: [t.casterId], ...cell });
        else if (entity) castPicked(t, [entity.id]);
        else if (ally) pickTarget(t, ally);
        else if (multiTargetsRef.current.length) castPicked(t);
        else dispatch('vtt:targeting:cancel', {});
      };
    }

    // Door click — toggle open/closed. Works regardless of turn/combat state (not gated by
    // exploring or isMyTurn — an environment interaction, not an action-economy one), but not
    // while actively targeting a spell/attack, so a click meant to cancel targeting doesn't also
    // fire a door. Reach/locked-state validation is server-side (see toggleDoor) — this only
    // sends intent.
    if (!targetingRef.current && dungeon) {
      const doorButtonR = DOOR_BUTTON_R * dungeonZoomRef.current;
      const doorHit = dungeon.entities.find(en => {
        if (en.type !== 'door') return false;
        // Same fractional-center math drawDoorMarker's caller (drawScene.ts) uses — the click
        // target is the drawn button, not the door's full (possibly multi-cell) footprint.
        const cx = (en.x + (en.width ?? 1) / 2) * hdCellSz;
        const cy = (en.y + (en.height ?? 1) / 2) * hdCellSz;
        return Math.hypot(mx - cx, my - cy) <= doorButtonR;
      });
      if (doorHit) {
        e.preventDefault();
        return () => dispatch('vtt:door:toggle', { doorId: doorHit.id });
      }

      // Your own movable image (Silent Image): click it, then click where it should go.
      const movingIllusion = movingIllusionRef.current;
      if (movingIllusion) {
        e.preventDefault();
        return () => {
          const at = { gx: Math.floor(mx / hdCellSz), gy: Math.floor(my / hdCellSz) };
          // A rolling hazard (Flaming Sphere) rolls; an image (Silent Image) moves.
          if (dungeon.entities.some(en => en.id === movingIllusion && en.rolling)) dispatch('vtt:combat:hazard:move', { hazardId: movingIllusion, ...at });
          else dispatch('vtt:combat:illusion:move', { illusionId: movingIllusion, ...at });
          movingIllusionRef.current = null;
        };
      }
      const ownImage = dungeon.entities.find(en => ((en.placedBy === player && en.illusion?.moveRangeFt) || en.rolling?.casterId === characterId)
        && mx >= en.x * hdCellSz && mx <= (en.x + (en.width ?? 1)) * hdCellSz && my >= en.y * hdCellSz && my <= (en.y + (en.height ?? 1)) * hdCellSz);
      if (ownImage) {
        e.preventDefault();
        return () => { movingIllusionRef.current = ownImage.id; };
      }

      // Study a placed illusion (Minor Illusion): clicking it spends the Study action on an Investigation check against the caster's DC.
      const illusionHit = dungeon.entities.find(en => en.illusion && !en.illusion.seenBy.includes(characterId) && en.placedBy !== player
        && mx >= en.x * hdCellSz && mx <= (en.x + (en.width ?? 1)) * hdCellSz && my >= en.y * hdCellSz && my <= (en.y + (en.height ?? 1)) * hdCellSz);
      if (illusionHit) {
        e.preventDefault();
        return () => dispatch('vtt:combat:illusion:investigate', { targetId: illusionHit.id, investigatorId: characterId });
      }

      // Stairs click — warp to the paired stairs entity. Same reach validation deferred to the
      // server (see useStairs) as the door click above; this only sends intent.
      const stairsHit = dungeon.entities.find(en => {
        if (en.type !== 'stairs') return false;
        const cx = (en.x + (en.width ?? 1) / 2) * hdCellSz;
        const cy = (en.y + (en.height ?? 1) / 2) * hdCellSz;
        return Math.hypot(mx - cx, my - cy) <= doorButtonR;
      });
      if (stairsHit) {
        const myPos = tokenPositions[player];
        e.preventDefault();
        return () => {
          if (myPos) armStairsRecenter(myPos);
          dispatch('vtt:stairs:use', { stairsId: stairsHit.id });
        };
      }
    }

    if (!exploring) {
      // Block all interaction when it's not this player's turn
      if (!isMyTurnRef.current) return;

      // Targeting mode: resolve attack/cast or cancel
      if (targetingRef.current) {
        const targetingNow = targetingRef.current;
        const playerPos = tokenPositions[player];

        if (targetingNow.kind === 'spell' && targetingNow.spell.combat?.area && playerPos) {
          const area = targetingNow.spell.combat.area;
          const origin = resolveAoeOrigin(area, playerPos, aoeMouseRef.current, spellRangeFeet(targetingNow.spell, targetingNow.casterLevel));
          const targetIds: string[] = [];
          // Placement spells (Snare) target the empty cell itself, not whoever's standing there —
          // the trap resolves later, against whoever steps on it.
          if (!targetingNow.spell.combat.placesTrap) {
            for (const enemy of encounter!) {
              const epos = tokenPositions[enemy.id];
              // Height counts (shared creatureInArea): a point's area is on the ground, a shape from you starts at your height.
              if (epos && creatureInArea(area, origin.originGx, origin.originGy, origin.dirGx, origin.dirGy, epos, enemy.size, origin.isSelf, { originElevFt: origin.isSelf ? elevations[characterId] ?? 0 : 0, elevFt: elevations[enemy.id] ?? 0 })) targetIds.push(enemy.id);
            }
            for (const name of connected) {
              const ppos = tokenPositions[name];
              if (ppos && inArea(area, origin.originGx, origin.originGy, origin.dirGx, origin.dirGy, ppos.gx + 0.5, ppos.gy + 0.5, origin.isSelf)) targetIds.push(name);
            }
          }
          // Trap placement needs a discrete grid cell (matches every other DungeonEntity's
          // integer x/y) picked from the 8-cell ring around the player, not resolveAoeOrigin's
          // continuous point — see nearestRingCell for why (Touch range is too short for its
          // corner-anchored clamp to reach evenly).
          let trapCell = { originGx: origin.originGx, originGy: origin.originGy };
          if (targetingNow.spell.combat.placesTrap) {
            const ring = nearestRingCell(playerPos, aoeMouseRef.current);
            trapCell = { originGx: ring.gx, originGy: ring.gy };
          }
          e.preventDefault();
          return () => dispatch('vtt:combat:spell:cast', { casterName: player, casterId: targetingNow.casterId, spell: targetingNow.spell, slotLevel: targetingNow.slotLevel ?? targetingNow.spell.level, targetIds, chosenDamageType: targetingNow.chosenDamageType, chosenCommand: targetingNow.chosenCommand, chosenSkill: targetingNow.chosenSkill, chosenAbility: targetingNow.chosenAbility, chosenMode: targetingNow.chosenMode, ...trapCell, aimGx: origin.dirGx, aimGy: origin.dirGy, ...(targetingNow.scrollId ? { scrollId: targetingNow.scrollId } : {}), ...(targetingNow.itemCast ? { itemCast: targetingNow.itemCast } : {}), ...(targetingNow.metamagic ? { metamagic: targetingNow.metamagic } : {}), ...(targetingNow.question ? { question: targetingNow.question } : {}) });
        }

        // Discrete multi-target casts (Magic Missile darts, Bless/Aid allies, Spellfire
        // Flare's blasts) — accumulate one click per target until
        // spellTargetCount's max is reached, then fire once with the whole batch; below max, stay
        // in targeting mode for the next click. Shared by both the enemy and ally click loops below,
        // and by both resolution shapes: attack-roll spells route to combat:spell:attack (one roll
        // per accumulated target), everything else to combat:spell:cast — spellTargetCount defaults
        // to {min:1,max:1} for ordinary single-target spells, so this fires on the very first click
        // for them, same as before.
        function tryCastOnTarget(targetId: string): boolean {
          if (targetingNow.kind !== 'spell') return false;
          return pickTarget(targetingNow, targetId);
        }

        // Study (an 'ability' targeting with the key 'study', so it shares the dock pip and the 60 ft ring): examine the creature
        // clicked — the server spends the Action and rolls Investigation against whatever it is hiding (Disguise Self).
        if (targetingNow.kind === 'ability' && targetingNow.abilityKey === 'study' && playerPos) {
          const picked = [
            ...encounter!.filter(en => !deadCreatureIds?.has(en.id) && !invisible[en.id]).map(en => ({ id: en.id, key: en.id })),
            ...connected.filter(name => name !== player && !invisible[name]).map(name => ({ id: name, key: name })),
          ].find(t => {
            const at = tokenPositions[t.key];
            return !!at && Math.max(Math.abs(at.gx - playerPos.gx), Math.abs(at.gy - playerPos.gy)) <= 12
              && Math.hypot(mx - (at.gx * hdCellSz + hdCellSz / 2), my - (at.gy * hdCellSz + hdCellSz / 2)) <= TOKEN_R;
          });
          e.preventDefault();
          return () => {
            if (picked) dispatch('vtt:combat:study', { targetId: picked.id, investigatorId: targetingNow.casterId, isCreature: !connected.includes(picked.id) });
            dispatch('vtt:targeting:cancel', {});
          };
        }

        // Plant shield (an 'ability' targeting, key 'plantShield'): the clicked square — the server checks it's next to you and free.
        if (targetingNow.kind === 'ability' && targetingNow.abilityKey === 'plantShield') {
          const at = { gx: Math.floor(mx / hdCellSz), gy: Math.floor(my / hdCellSz) };
          e.preventDefault();
          return () => {
            dispatch('vtt:combat:shield', { actorId: targetingNow.casterId, use: 'plant', at });
            dispatch('vtt:targeting:cancel', {});
          };
        }

        if (playerPos) {
          // Bardic Inspiration is currently the only ability targeting, at 60ft per the 2024 PHB —
          // hardcoded rather than a lookup table until a second ranged ability shows up (reachCells).
          const maxRangeCells = reachCells(targetingNow);
          // Abilities (Bardic Inspiration) target allies only — skip the enemy lookup entirely.
          // An invisible creature isn't drawn, so it can't be clicked as a single target (an area spell still catches it, see the area branch).
          const enemy = targetingNow.kind !== 'ability' ? enemyAt(mx, my, maxRangeCells) : undefined;
          if (enemy && targetingNow.kind !== 'ability') {
            e.preventDefault();
            return () => {
              if (targetingNow.kind === 'weapon' && targetingNow.viaFamiliar) {
                dispatch('vtt:combat:familiar:attack', { attackerId: characterId, targetId: enemy.id });
              } else if (targetingNow.kind === 'weapon') {
                attackEnemy(targetingNow, enemy);
              } else {
                tryCastOnTarget(enemy.id);
              }
            };
          }

          // A door or container to lock (Arcane Lock): one click on it casts.
          if (targetingNow.kind === 'spell' && (targetingNow.spell.combat?.locksObject || targetingNow.spell.combat?.unlocks || targetingNow.spell.combat?.dispels)) {
            const lock = lockableAt(mx, my, hdCellSz, playerPos, maxRangeCells);
            if (lock) {
              e.preventDefault();
              return () => { castPicked(targetingNow, [lock.id]); };
            }
          }

          // "A creature or an object" (Fire Bolt, Eldritch Blast, ...): a prop is a legal attack-roll
          // target. Clicked anywhere on its footprint; range runs to the nearest cell of it.
          if (targetingNow.kind === 'spell' && targetingNow.spell.combat?.targetsObjects && dungeon) {
            for (const entity of dungeon.entities) {
              if (!isTargetableObject(entity)) continue;
              const w = entity.width ?? 1, h = entity.height ?? 1;
              if (mx < entity.x * hdCellSz || mx > (entity.x + w) * hdCellSz || my < entity.y * hdCellSz || my > (entity.y + h) * hdCellSz) continue;
              const nearestGx = Math.min(Math.max(playerPos.gx, entity.x), entity.x + w - 1);
              const nearestGy = Math.min(Math.max(playerPos.gy, entity.y), entity.y + h - 1);
              if (Math.max(Math.abs(nearestGx - playerPos.gx), Math.abs(nearestGy - playerPos.gy)) > maxRangeCells) continue;
              e.preventDefault();
              return () => { tryCastOnTarget(entity.id); };
            }
          }

          // Buff/utility spells (Bless, Aid, ...) target party members, not enemies — including
          // the caster's own token. Ability targeting (Bardic Inspiration, Lay on Hands) does
          // too, but only includes the caster's own token when the ability opts in via
          // includeSelf (Lay on Hands can heal yourself; Bardic Inspiration can't self-target).
          // Weapon attacks and attack-roll spells skip this: there's no legitimate reason to
          // attack-roll a party member from a stray click.
          if (targetingNow.kind === 'ability' || (targetingNow.kind === 'spell' && targetingNow.spell.combat?.resolution !== 'attack')) {
            for (const name of connected) {
              if (name === player && targetingNow.kind === 'ability' && !targetingNow.includeSelf) continue;
              if (name !== player && invisible[name]) continue;
              const ppos = tokenPositions[name];
              if (!ppos) continue;
              if (Math.max(Math.abs(ppos.gx - playerPos.gx), Math.abs(ppos.gy - playerPos.gy)) > maxRangeCells) continue;
              const px = ppos.gx * hdCellSz + hdCellSz / 2;
              const py = ppos.gy * hdCellSz + hdCellSz / 2;
              if (Math.hypot(mx - px, my - py) <= TOKEN_R) {
                e.preventDefault();
                return () => {
                  if (targetingNow.kind === 'ability') {
                    dispatch('vtt:combat:ability:use', { casterId: targetingNow.casterId, casterName: player, abilityKey: targetingNow.abilityKey, targetId: name, ...(targetingNow.chosenAmount !== undefined ? { chosenAmount: targetingNow.chosenAmount } : {}), ...(targetingNow.cureCondition ? { cureCondition: targetingNow.cureCondition } : {}) });
                  } else {
                    tryCastOnTarget(name);
                  }
                };
              }
            }
          }
        }
        // Clicked empty — cast at the creatures picked so far (fewer than the spell allows), or cancel with none
        e.preventDefault();
        return () => {
          if (targetingNow.kind === 'spell' && multiTargetsRef.current.length) castPicked(targetingNow);
          else dispatch('vtt:targeting:cancel', {});
        };
      }
    }

    // Drag mode: own token, or an owned companion's (Find Familiar/Unseen Servant, recruited
    // allies) — "the same control as their own token," per the design call on the telepathic
    // link. Companions skip the reachable/movement-budget accounting entirely (onUp's fallthrough
    // for any non-player token id already treats it as free wall-aware repositioning, same as a
    // GM dragging an NPC — there's no tracked movement pool for a companion to spend against).
    const pos = tokenPositions[player];
    if (pos) {
      const cx = pos.gx * hdCellSz + hdCellSz / 2;
      const cy = pos.gy * hdCellSz + hdCellSz / 2;
      if (Math.hypot(mx - cx, my - cy) <= TOKEN_R) {
        // Closed doors block a walked route the same as a wall; the fog-of-war set (visibleCells)
        // caps it further — a route can't cross into a tile the player hasn't actually seen yet.
        const doorBlocked = dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined;
        reachableRef.current = exploring && dungeon
          ? bfsReachable(dungeon.cells, pos.gx, pos.gy, Math.max(1, Math.floor(speed / 5)), doorBlocked, visibleCells ?? undefined)
          : null;
        combatReachableRef.current = !exploring && dungeon && movementRemaining > 0
          ? bfsReachable(dungeon.cells, pos.gx, pos.gy, Math.floor(movementRemaining / (5 * moveCostMultiplier)), doorBlocked, visibleCells ?? undefined)
          : null;
        // Store drag position in screen space (includes pan so drag line renders correctly)
        dragRef.current = { id: player, x: cx + panX, y: cy + panY };
        dragOffset.current = { x: rawMx - (cx + panX), y: rawMy - (cy + panY) };
        e.currentTarget.style.cursor = 'grabbing';
        e.preventDefault();
        return;
      }
    }

    for (const companion of companions) {
      if (companion.ownerId !== characterId) continue;
      const cpos = tokenPositions[companion.id];
      if (!cpos) continue;
      const cx = cpos.gx * hdCellSz + hdCellSz / 2;
      const cy = cpos.gy * hdCellSz + hdCellSz / 2;
      if (Math.hypot(mx - cx, my - cy) <= TOKEN_R) {
        reachableRef.current = null;
        dragRef.current = { id: companion.id, x: cx + panX, y: cy + panY };
        dragOffset.current = { x: rawMx - (cx + panX), y: rawMy - (cy + panY) };
        e.currentTarget.style.cursor = 'grabbing';
        e.preventDefault();
        return;
      }
    }
  }

  /** Casts the targeting spell at the creatures picked so far (or `targetIds`), and clears the picks. */
  function castPicked(t: Extract<TargetingStartPayload, { kind: 'spell' }>, targetIds = multiTargetsRef.current): void {
    multiTargetsRef.current = [];
    setMultiTargetsPicked(0);
    const slotLevel = t.slotLevel ?? t.spell.level;
    const extra = { ...(t.scrollId ? { scrollId: t.scrollId } : {}), ...(t.itemCast ? { itemCast: t.itemCast } : {}), ...(t.metamagic ? { metamagic: t.metamagic } : {}) };
    if (t.spell.combat?.resolution === 'attack') {
      dispatch('vtt:combat:spell:attack', { casterName: player, casterId: t.casterId, targetIds, spell: t.spell, slotLevel, chosenDamageType: t.chosenDamageType, ...extra });
    } else {
      dispatch('vtt:combat:spell:cast', { casterName: player, casterId: t.casterId, spell: t.spell, slotLevel, targetIds, chosenDamageType: t.chosenDamageType, chosenCommand: t.chosenCommand, chosenSkill: t.chosenSkill, chosenAbility: t.chosenAbility, chosenMode: t.chosenMode, ...(t.ritual ? { ritual: true } : {}), ...(t.question ? { question: t.question } : {}), ...extra });
    }
  }

  /** Adds a target to the picks; once the spell has as many as it allows, it is cast. */
  function pickTarget(t: Extract<TargetingStartPayload, { kind: 'spell' }>, targetId: string): boolean {
    const { max } = spellTargetCount(t.spell, t.slotLevel ?? t.spell.level, t.casterLevel);
    multiTargetsRef.current = [...multiTargetsRef.current, targetId];
    if (multiTargetsRef.current.length < max) setMultiTargetsPicked(multiTargetsRef.current.length);
    else castPicked(t);
    return true;
  }

  /** The door or container under the pointer, within `reach` cells of `from` (Arcane Lock's touch). */
  function lockableAt(mx: number, my: number, cellSz: number, from: { gx: number; gy: number }, reach: number) {
    return dungeon?.entities.find(en => {
      if (en.type !== 'door' && en.type !== 'loot') return false;
      const w = en.width ?? 1, h = en.height ?? 1;
      if (mx < en.x * cellSz || mx > (en.x + w) * cellSz || my < en.y * cellSz || my > (en.y + h) * cellSz) return false;
      const nx = Math.min(Math.max(from.gx, en.x), en.x + w - 1), ny = Math.min(Math.max(from.gy, en.y), en.y + h - 1);
      return Math.max(Math.abs(nx - from.gx), Math.abs(ny - from.gy)) <= reach;
    });
  }
  return pressAction;
}
