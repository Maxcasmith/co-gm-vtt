import type { EnemyStatBlock, Dungeon, TurnOrderEntry, AttackPreview } from 'shared';
import type { CoverDegree } from 'shared';
import { spellRangeFeet, spellTargetCount } from 'shared';
import { cellsTo, sizeCells, tokenCentre } from './canvas/tokenSpace.ts';
import { dispatch} from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { CELL, TOKEN_R, DOOR_BUTTON_R } from './canvas/constants.ts';
import type { Dispatch, SetStateAction, RefObject } from 'react';

export function makeHandleMouseMove({ elevations, characterId, presence, dragRef, dungeon, encounter, targetingRef, showBattleMap, tokenPositions, dungeonPanRef, dungeonZoomRef, player, setMultiTargetCursor, aoeMouseRef, setAoeTick, clearHitChance, allyAt, reachCells, hoveredTokenKey, setHoveredTokenKey, deadCreatureIds, invisible, hoverAtRef, previewAskedRef, previewRef, setHoverHitChance, chanceAt, visibleCells, connected, companions }: {
  /** Height off the ground by participant id (combat:elevation:update) — height counts in range. */
  elevations: Record<string, number>;
  characterId: string;
  presence: { layerRef: RefObject<HTMLCanvasElement | null>; move: (clientX: number, clientY: number) => void; leave: () => void; press: (e: { button: number; clientX: number; clientY: number; }) => void; pingedRef: RefObject<boolean>; };
  dragRef: RefObject<{ id: string; x: number; y: number; } | null>;
  dungeon: Dungeon | undefined;
  encounter: EnemyStatBlock[] | null | undefined;
  targetingRef: RefObject<TargetingStartPayload | null>;
  showBattleMap: boolean | undefined;
  tokenPositions: Record<string, { gx: number; gy: number; teleport?: boolean; }> | undefined;
  dungeonPanRef: RefObject<{ x: number; y: number; }>;
  dungeonZoomRef: RefObject<number>;
  player: string;
  setMultiTargetCursor: Dispatch<SetStateAction<{ x: number; y: number; } | null>>;
  aoeMouseRef: RefObject<{ gx: number; gy: number; } | null>;
  setAoeTick: Dispatch<SetStateAction<number>>;
  clearHitChance: () => void;
  allyAt: (mx: number, my: number, maxRangeCells: number, includeSelf: boolean) => string | undefined;
  reachCells: (t: TargetingStartPayload) => number;
  hoveredTokenKey: string | null;
  setHoveredTokenKey: Dispatch<SetStateAction<string | null>>;
  deadCreatureIds: Set<string> | undefined;
  invisible: Record<string, boolean>;
  hoverAtRef: RefObject<{ targetId: string; x: number; y: number; } | null>;
  previewAskedRef: RefObject<string | null>;
  previewRef: RefObject<AttackPreview | null>;
  setHoverHitChance: Dispatch<SetStateAction<{ percent: number; cover?: CoverDegree; x: number; y: number; } | null>>;
  chanceAt: (p: AttackPreview, x: number, y: number) => { x: number; y: number; cover?: "half" | "threeQuarters" | "total" | undefined; percent: number; };
  visibleCells: Set<string> | null;
  connected: string[];
  companions: TurnOrderEntry[];
}) {
function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    presence.move(e.clientX, e.clientY);
    if (dragRef.current) return;

    // Targeting mode cursor — encounter is required for normal combat targeting, but trap
    // placement (Snare) also targets during exploration, where there's no encounter at all.
    const exploringMouse = !!dungeon && !encounter;
    if (targetingRef.current && showBattleMap && (encounter || exploringMouse) && tokenPositions) {
      const targetingNow = targetingRef.current;
      const rect = e.currentTarget.getBoundingClientRect();
      const panX = dungeonPanRef.current.x;
      const panY = dungeonPanRef.current.y;
      const mmCellSz = CELL * dungeonZoomRef.current;
      const mx = e.clientX - rect.left - panX;
      const my = e.clientY - rect.top - panY;
      const playerPos = tokenPositions[player];

      if (targetingNow.kind === 'spell') {
        const { max } = spellTargetCount(targetingNow.spell, targetingNow.slotLevel ?? targetingNow.spell.level, targetingNow.casterLevel);
        setMultiTargetCursor(max > 1 ? { x: e.clientX, y: e.clientY } : null);
      }

      const spellArea = targetingNow.kind === 'spell' ? targetingNow.spell.combat?.area : undefined;
      if (spellArea && playerPos) {
        aoeMouseRef.current = { gx: mx / mmCellSz, gy: my / mmCellSz };
        setAoeTick(t => t + 1);
        e.currentTarget.style.cursor = 'crosshair';
        clearHitChance();
        return;
      }

      if (targetingNow.kind === 'ability' || targetingNow.kind === 'item') {
        const name = allyAt(mx, my, reachCells(targetingNow), !!targetingNow.includeSelf);
        if (name) {
          e.currentTarget.style.cursor = 'crosshair';
          if (hoveredTokenKey !== name) setHoveredTokenKey(name);
          return;
        }
        e.currentTarget.style.cursor = 'default';
        if (hoveredTokenKey) setHoveredTokenKey(null);
        return;
      }

      if (playerPos) {
        const range = targetingNow.kind === 'weapon' ? targetingNow.weapon.range
          : spellRangeFeet(targetingNow.spell, targetingNow.casterLevel);
        const extendedRange = targetingNow.kind === 'weapon' ? targetingNow.weapon.extendedRange : undefined;
        const maxRangeCells = extendedRange ? Math.floor(extendedRange / 5) : Math.floor(range / 5);
        for (const enemy of encounter ?? []) {
          if (deadCreatureIds?.has(enemy.id) || invisible[enemy.id]) continue;
          const epos = tokenPositions[enemy.id];
          if (!epos || cellsTo(playerPos, epos, enemy.size, elevations[characterId] ?? 0, elevations[enemy.id] ?? 0) > maxRangeCells) continue;
          const { x: ex, y: ey } = tokenCentre(epos, enemy.size, mmCellSz);
          if (Math.hypot(mx - ex, my - ey) <= TOKEN_R * sizeCells(enemy.size)) {
            e.currentTarget.style.cursor = 'crosshair';
            // The odds come from the server, worked out the way the real roll is (previewPlayerAttack): asked once on entering the token.
            const t = targetingNow;
            const rolls = t.kind === 'weapon' ? !t.viaFamiliar && (!t.unarmedMode || t.unarmedMode === 'damage') : t.spell.combat?.resolution === 'attack';
            if (rolls) {
              const key = `${enemy.id}|${t.kind === 'weapon' ? t.weapon.id : t.spell.name}`;
              hoverAtRef.current = { targetId: enemy.id, x: e.clientX, y: e.clientY };
              if (previewAskedRef.current !== key) {
                previewAskedRef.current = key;
                previewRef.current = null;
                dispatch('vtt:combat:preview', t.kind === 'weapon'
                  ? { kind: 'weapon', targetId: enemy.id, weapon: t.weapon, ...(t.bonusSpell ? { bonusSpell: t.bonusSpell } : {}) }
                  : { kind: 'spell', targetId: enemy.id, spell: t.spell });
              } else if (previewRef.current?.targetId === enemy.id) setHoverHitChance(chanceAt(previewRef.current, e.clientX, e.clientY));
            } else clearHitChance();
            return;
          }
        }
      }
      e.currentTarget.style.cursor = 'default';
      clearHitChance();
      return;
    }

    // Normal: nameplate hover + grab cursor over own token
    clearHitChance();
    if (!showBattleMap || !tokenPositions) {
      if (hoveredTokenKey) setHoveredTokenKey(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const panX = dungeonPanRef.current.x;
    const panY = dungeonPanRef.current.y;
    const grabCellSz = CELL * dungeonZoomRef.current;
    const mx = e.clientX - rect.left - panX;
    const my = e.clientY - rect.top - panY;

    // Nameplate hover — only tokens actually rendered on screen are hoverable, so a fogged
    // ally/enemy can't have its name revealed by mousing over the dark tile it sits under
    const isCellVisible = (gx: number, gy: number) => !dungeon || (visibleCells?.has(`${gx},${gy}`) ?? false);
    let hovered: string | null = null;
    for (const name of connected) {
      const p = tokenPositions[name];
      if (!p) continue;
      if (name !== player && (!isCellVisible(p.gx, p.gy) || invisible[name])) continue;
      const tx = p.gx * grabCellSz + grabCellSz / 2;
      const ty = p.gy * grabCellSz + grabCellSz / 2;
      if (Math.hypot(mx - tx, my - ty) <= TOKEN_R) { hovered = name; break; }
    }
    if (!hovered) {
      // Live creatures first — one can stand on a corpse's cell, and it's the one that should nameplate.
      const liveFirst = [...(encounter ?? [])].sort((a, b) => Number(!!deadCreatureIds?.has(a.id)) - Number(!!deadCreatureIds?.has(b.id)));
      for (const enemy of liveFirst) {
        const p = tokenPositions[enemy.id];
        if (!p || !isCellVisible(p.gx, p.gy) || invisible[enemy.id]) continue;
        const { x: tx, y: ty } = tokenCentre(p, enemy.size, grabCellSz);
        if (Math.hypot(mx - tx, my - ty) <= TOKEN_R * sizeCells(enemy.size)) { hovered = enemy.id; break; }
      }
    }
    if (!hovered) {
      for (const companion of companions) {
        const p = tokenPositions[companion.id];
        if (!p || !isCellVisible(p.gx, p.gy)) continue;
        const tx = p.gx * grabCellSz + grabCellSz / 2;
        const ty = p.gy * grabCellSz + grabCellSz / 2;
        if (Math.hypot(mx - tx, my - ty) <= TOKEN_R) { hovered = companion.id; break; }
      }
    }
    if (!hovered && dungeon) {
      // A creature met while exploring nameplates exactly as it does in a fight (drawScene draws it the same way).
      for (const entity of dungeon.entities) {
        if (entity.type !== 'creature' || encounter?.some(e => e.id === entity.id) || !isCellVisible(entity.x, entity.y) || invisible[entity.id]) continue;
        const { x: tx, y: ty } = tokenCentre({ gx: entity.x, gy: entity.y }, entity.statBlock?.size, grabCellSz);
        if (Math.hypot(mx - tx, my - ty) <= TOKEN_R * sizeCells(entity.statBlock?.size)) { hovered = entity.id; break; }
      }
    }
    if (!hovered && dungeon) {
      // A person the GM stood there. The GM's seat has no eyes of its own, so it names them all.
      hovered = dungeon.entities.find(e => e.type === 'npc' && (!player || isCellVisible(e.x, e.y))
        && Math.hypot(mx - (e.x + 0.5) * grabCellSz, my - (e.y + 0.5) * grabCellSz) <= TOKEN_R)?.id ?? null;
    }
    if (!hovered && dungeon) {
      for (const entity of dungeon.entities) {
        if (entity.type !== 'trap' || !entity.placedBy) continue;
        const tx = entity.x * grabCellSz + grabCellSz / 2;
        const ty = entity.y * grabCellSz + grabCellSz / 2;
        if (Math.hypot(mx - tx, my - ty) <= TOKEN_R) { hovered = entity.id; break; }
      }
    }
    if (!hovered && dungeon) {
      const doorButtonR = DOOR_BUTTON_R * dungeonZoomRef.current;
      for (const entity of dungeon.entities) {
        if (entity.type !== 'door') continue;
        const cx = (entity.x + (entity.width ?? 1) / 2) * grabCellSz;
        const cy = (entity.y + (entity.height ?? 1) / 2) * grabCellSz;
        if (Math.hypot(mx - cx, my - cy) <= doorButtonR) { hovered = entity.id; break; }
      }
    }
    if (!hovered && dungeon) {
      const stairsButtonR = DOOR_BUTTON_R * dungeonZoomRef.current;
      for (const entity of dungeon.entities) {
        if (entity.type !== 'stairs') continue;
        const cx = (entity.x + (entity.width ?? 1) / 2) * grabCellSz;
        const cy = (entity.y + (entity.height ?? 1) / 2) * grabCellSz;
        if (Math.hypot(mx - cx, my - cy) <= stairsButtonR) { hovered = entity.id; break; }
      }
    }
    if (hovered !== hoveredTokenKey) setHoveredTokenKey(hovered);

    const pos = tokenPositions[player];
    if (!pos) return;
    const cx = pos.gx * grabCellSz + grabCellSz / 2;
    const cy = pos.gy * grabCellSz + grabCellSz / 2;
    e.currentTarget.style.cursor = Math.hypot(mx - cx, my - cy) <= TOKEN_R ? 'grab' : 'default';
  }
  return handleMouseMove;
}
