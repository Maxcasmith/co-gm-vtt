import type { RefObject } from 'react';
import type { CoverDegree, Dungeon, EnemyStatBlock, Player, TurnOrderEntry } from 'shared';
import { COVER_LABEL, creatureInArea, spellRangeFeet, spellTargetCount } from 'shared';
import { cellsTo, sizeCells, tokenCentre } from './tokenSpace.ts';
import type { TargetingStartPayload } from '../events.ts';
import { getTextureLoadVersion } from '../dungeonThemes.ts';
import { CELL, TOKEN_R, DUNGEON_ENTITY_R, FLOAT_DUR, DUNGEON_BG, FOG_OF_WAR_COLOR, DOOR_AWARENESS_RADIUS, DOOR_BUTTON_R } from './constants.ts';
import { inArea, resolveAoeOrigin, drawAoeShape, nearestRingCell, inSplash, drawSplashOutline } from './aoe.ts';
import { drawToken, flushNameplates, drawTurnGlow, drawHitFlash, drawTargetRing, drawDeadMarker, drawDeadSkull, drawTokenEffect, drawConcentrationLabel } from './drawToken.ts';
import { drawTokenIconStack, markIconFor, type TokenIconKey } from './tokenIcons.ts';
import { drawDoorMarker } from './drawDoor.ts';
import { drawStairsMarker } from './drawStairs.ts';
import { drawHazardCell } from './drawHazard.ts';
import { drawSwing, grapplePose, lungeCells } from './drawSwing.ts';
import { computeLighting, applyGroundLighting, tokenLightFilter } from './lighting.ts';
import { buildGroundCache, resolveFloorSlice, type GroundCache } from './groundCache.ts';
import { containFit, spriteBounds } from './spriteBounds.ts';
import type { FloatEffect, FlashEffect, GrappleEffect, TokenSpecialEffect, SwingEffect, SenseCells, TokenDim, LightSourceCells } from './types.ts';

// ponytail: debug-only perf overlay — draws aren't on a continuous rAF loop here (they fire per
// state change, see Canvas.tsx's draw effect deps), so "FPS" is draws/sec over a trailing 1s
// window, which is exactly what tells you whether redraws are keeping up with input. Toggle from
// DevModal (Shift+D).
let showPerfOverlay = false;
export function togglePerfOverlay(): void {
  showPerfOverlay = !showPerfOverlay;
}
export function isPerfOverlayEnabled(): boolean {
  return showPerfOverlay;
}
const perfState = { frameTimes: [] as number[], lastDrawMs: 0, lastSections: [] as [string, number][] };

// ponytail: debug-only — auto-reports lag-spike frames (well above the ~16.7ms/frame budget, i.e.
// attack-grade) to the local API's storage/logs, so the section breakdown can be reviewed directly
// instead of relying on someone copy-pasting console output. Throttled so a sustained bad stretch
// doesn't flood the log. Delete this + the debugPerfRouter/logDebug call site once diagnosed.
const PERF_LOG_API = `http://${window.location.hostname}:3001`;
const PERF_LOG_THRESHOLD_MS = 30;
const PERF_LOG_MIN_INTERVAL_MS = 500;
let lastPerfLogAt = 0;

function maybeReportPerfSpike(durationMs: number, sections: [string, number][], drawsPerSec: number, meta: Record<string, number | string>): void {
  if (durationMs < PERF_LOG_THRESHOLD_MS) return;
  const now = Date.now();
  if (now - lastPerfLogAt < PERF_LOG_MIN_INTERVAL_MS) return;
  lastPerfLogAt = now;
  fetch(`${PERF_LOG_API}/api/debug/perf-log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      totalMs: Math.round(durationMs * 10) / 10,
      drawsPerSec,
      sections: Object.fromEntries(sections.map(([label, ms]) => [label, Math.round(ms * 10) / 10])),
      meta,
    }),
  }).catch(() => {});
}

function recordFrame(durationMs: number, sections: [string, number][], meta: Record<string, number | string>): void {
  const now = performance.now();
  perfState.frameTimes.push(now);
  const cutoff = now - 1000;
  while (perfState.frameTimes.length && perfState.frameTimes[0]! < cutoff) perfState.frameTimes.shift();
  perfState.lastDrawMs = durationMs;
  perfState.lastSections = sections;
  maybeReportPerfSpike(durationMs, sections, perfState.frameTimes.length, meta);
}

function drawPerfOverlay(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void {
  const fps = perfState.frameTimes.length;
  const lines = [
    `${fps} draws/s  ${perfState.lastDrawMs.toFixed(1)}ms`,
    ...perfState.lastSections.map(([label, ms]) => `  ${label}: ${ms.toFixed(1)}ms`),
  ];
  ctx.save();
  ctx.font = 'bold 13px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const w = Math.max(...lines.map(l => ctx.measureText(l).width));
  const x = canvas.width - w - 18;
  const lineH = 16;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x - 6, 6, w + 12, lines.length * lineH + 4);
  lines.forEach((line, i) => {
    ctx.fillStyle = i === 0 ? (perfState.lastDrawMs > 16.7 ? '#ff5555' : '#55ff55') : '#cccccc';
    ctx.fillText(line, x, 10 + i * lineH);
  });
  ctx.restore();
}

export interface DrawSceneParams {
  showBattleMap?: boolean;
  dungeon?: Dungeon;
  encounter?: EnemyStatBlock[] | null;
  hoveredTokenKey: string | null;
  tokenPositions?: Record<string, { gx: number; gy: number }>;
  /** Where a token is painted this frame — its real cell, or part-way through a glide to it (useTokenLerp). Sprite placement only; everything else reads tokenPositions. */
  drawPos: (id: string, pos: { gx: number; gy: number }) => { gx: number; gy: number };
  player: Player;
  /** The viewer's character id — what an illusion's `seenBy` lists. */
  characterId: string;
  movementRemaining: number;
  targeting: TargetingStartPayload | null;
  connected: Player[];
  deadPlayerNames?: Set<string>;
  downPlayerNames?: Set<string>;
  concentrating: Record<string, string>;
  /** Keyed the same way as `concentrating` but by the MARKED creature, not the caster — a curse (Hunter's Mark, Hex) target-locked onto this token; see tokenIcons.ts. */
  marks: Record<string, string>;
  /** Who's currently raging — drives the 'raging' token icon; see tokenIcons.ts. */
  raging: Record<string, boolean>;
  /** Who's in Cursed Blood's werewolf form — the 'werewolf' token icon. */
  werewolf: Record<string, boolean>;
  /** Who is Invisible, by id and name: other tokens that are invisible are not drawn; your own is drawn faint with an icon. */
  invisible: Record<string, boolean>;
  deadCreatureIds?: Set<string>;
  companions: TurnOrderEntry[];
  visiblePolygon: { x: number; y: number }[] | null;
  litCells: Set<string> | null;
  lightSources: LightSourceCells[] | null;
  senses: SenseCells | null;
  elevations: Record<string, number>;
  visibleCells: Set<string> | null;
  hoverHitChance: { percent: number; cover?: CoverDegree | undefined; x: number; y: number } | null;
  multiTargetCursor: { x: number; y: number } | null;
  multiTargetsPicked: number;
  floorVariantRef: RefObject<{ dungeonId: string | null; picks: Map<string, number> }>;
  dungeonZoomRef: RefObject<number>;
  dungeonPanRef: RefObject<{ x: number; y: number }>;
  dragRef: RefObject<{ id: string; x: number; y: number } | null>;
  reachableRef: RefObject<Set<string> | null>;
  /** Wall-aware combat move-reach set, computed once at drag-start (see Canvas.tsx's handleMouseDown) rather than re-walked here every redraw. */
  combatReachableRef: RefObject<Set<string> | null>;
  /** Baked static-ground bitmap (floor/textures/grid), rebuilt only when the dungeon or a texture load changes — see groundCache.ts. */
  groundCacheRef: RefObject<GroundCache | null>;
  aoeMouseRef: RefObject<{ gx: number; gy: number } | null>;
  tokenImgCache: RefObject<Record<string, HTMLImageElement>>;
  enemyImgCache: RefObject<Record<string, HTMLImageElement>>;
  /** Keyed by spriteSrc URL — decorative prop entities (dungeon.entities, type 'object'), same keying convention as enemyImgCache. */
  propImgCache: RefObject<Record<string, HTMLImageElement>>;
  flashEffectsRef: RefObject<FlashEffect[]>;
  tokenEffectsRef: RefObject<TokenSpecialEffect[]>;
  floatEffectsRef: RefObject<FloatEffect[]>;
  swingEffectsRef: RefObject<SwingEffect[]>;
  /** Landed grapples by held token — their pose holds while the held creature is still Grappled (its encounter conditions). */
  grapplesRef: RefObject<Map<string, GrappleEffect>>;
  /** Whose turn it is in combat — players match by name (their token key), creatures/companions by id. */
  turnActor: { id: string; name: string } | null;
}

/**
 * The whole battle-map render — one call per draw effect run in Canvas.tsx. Pulled out of the
 * component because it's pure imperative canvas painting with no React hooks inside; the params
 * object is just every piece of state/ref the original inline effect closed over, unchanged.
 *
 * Painted in explicit layers, back to front: ground (map/hazards/entity markers, dimmed/
 * desaturated by lighting as a whole) → token sprites (each token individually dimmed/desaturated
 * per its own cell — own token is the only one exempt) → fog-of-war → per-token effects (rings,
 * flashes, auras/impacts, dead markers, swings) → text (floats,
 * elevation badges, hit-chance/multi-target readouts), which is always the top layer so it's never
 * obscured by an effect or a token drawn later in the same frame.
 */
export function drawScene(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, p: DrawSceneParams): void {
  const __drawStart = showPerfOverlay ? performance.now() : 0;
  let __mark = __drawStart;
  const __sections: [string, number][] = [];
  function mark(label: string): void {
    if (!showPerfOverlay) return;
    const now = performance.now();
    __sections.push([label, now - __mark]);
    __mark = now;
  }
  const __meta: Record<string, number | string> = {};
  const {
    showBattleMap, dungeon, encounter, hoveredTokenKey, tokenPositions, player, characterId, movementRemaining,
    targeting, connected, deadPlayerNames, downPlayerNames, concentrating, marks, raging, werewolf, invisible, deadCreatureIds,
    companions, visiblePolygon, litCells, lightSources, senses, elevations, visibleCells,
    hoverHitChance, multiTargetCursor, multiTargetsPicked,
    floorVariantRef, dungeonZoomRef, dungeonPanRef, dragRef, reachableRef, combatReachableRef, groundCacheRef, aoeMouseRef,
    tokenImgCache, enemyImgCache, propImgCache, flashEffectsRef, tokenEffectsRef, swingEffectsRef, grapplesRef, turnActor,
  } = p;
  // Where a token is painted: its movement lerp, pulled toward another token by a melee swing's lunge and by a
  // grapple's pose (grappler toward the held, held toward the grappler) while it holds, easing back once it breaks.
  const drawPos = (id: string, pos: { gx: number; gy: number }) => {
    const at = p.drawPos(id, pos);
    const pulls: [string, number][] = [];
    const swing = swingEffectsRef.current.find(s => s.melee && s.fromKey === id);
    if (swing) pulls.push([swing.toKey, lungeCells(swing.startTime)]);
    for (const g of grapplesRef.current.values()) {
      if (g.grapplerKey !== id && g.heldKey !== id) continue;
      const pose = grapplePose(g.startTime, g.releasedAt);
      pulls.push(g.grapplerKey === id ? [g.heldKey, pose.grappler] : [g.grapplerKey, pose.held]);
    }
    let { gx, gy } = at;
    for (const [key, cells] of pulls) {
      const other = tokenPositions[key];
      if (!other || !cells) continue;
      const to = p.drawPos(key, other);
      const dx = to.gx - at.gx, dy = to.gy - at.gy, dist = Math.hypot(dx, dy) || 1;
      gx += (dx / dist) * cells; gy += (dy / dist) * cells;
    }
    return { gx, gy };
  };

  if (showBattleMap) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const panX = dungeonPanRef.current.x;
      const panY = dungeonPanRef.current.y;
      const zoom = dungeonZoomRef.current;
      const cellSz = CELL * zoom;
      const tokenR = TOKEN_R * zoom;
      const lighting = computeLighting(dungeon, senses);

      if (dungeon) {
        // Dungeon grid: wall background, then baked floor layer, then entity markers
        ctx.fillStyle = DUNGEON_BG;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        mark('clear+bg');

        // Floor fallback + per-room textures + grid lines are static per
        // dungeon (only the room-material assignment and cell layout matter, both fixed once a
        // dungeon loads) — baked once into an offscreen bitmap instead of redrawing every cell
        // with its own canvas call on every frame. Rebuilt only on a new dungeon or once a texture
        // that was still decoding at bake time finishes loading (see groundCache.ts).
        if (floorVariantRef.current.dungeonId !== dungeon.id) {
          floorVariantRef.current = { dungeonId: dungeon.id, picks: new Map() };
        }
        const variantPicks = floorVariantRef.current.picks;
        const textureVersion = getTextureLoadVersion();
        // Which floor-block to bake — the whole grid for a single-floor dungeon, or just the
        // player's own floor for a multi-floor building (see resolveFloorSlice's doc). Keeps the
        // bake (and its corridor-material search) at single-floor cost regardless of how many
        // floors the building has.
        const slice = resolveFloorSlice(dungeon, tokenPositions?.[player]?.gx);
        let ground = groundCacheRef.current;
        if (!ground || ground.dungeonId !== dungeon.id || ground.textureVersion !== textureVersion || ground.floorKey !== slice.floorKey) {
          ground = buildGroundCache(dungeon, variantPicks, textureVersion, slice);
          groundCacheRef.current = ground;
          mark('ground-cache-REBUILD');
        } else {
          mark('ground-cache-check');
        }
        // Crop both source and destination to the actually-visible viewport, intersected with the
        // dungeon bounds AND the baked floor-slice's own column range — requesting a drawImage
        // scaled across the *full* dungeon extent (up to 12800x12800px destination at max zoom for
        // a 100-wide map) measured as costing roughly proportional to the requested area, not the
        // on-screen portion — the canvas's own clipping to its bounds did not make an oversized
        // scaled blit cheap in practice, contrary to the naive assumption that off-canvas pixels
        // are free. Cropping first keeps the cost proportional to what's actually visible instead.
        const floorX0 = ground.originX;
        const floorX1 = ground.originX + ground.canvas.width / CELL;
        const visX0 = Math.max(0, floorX0, Math.floor(-panX / cellSz));
        const visY0 = Math.max(0, Math.floor(-panY / cellSz));
        const visX1 = Math.min(dungeon.width, floorX1, Math.ceil((canvas.width - panX) / cellSz));
        const visY1 = Math.min(dungeon.height, Math.ceil((canvas.height - panY) / cellSz));
        if (visX1 > visX0 && visY1 > visY0) {
          const sx = (visX0 - ground.originX) * CELL, sy = visY0 * CELL;
          const sw = (visX1 - visX0) * CELL, sh = (visY1 - visY0) * CELL;
          const dx = visX0 * cellSz + panX, dy = visY0 * cellSz + panY;
          const dw = (visX1 - visX0) * cellSz, dh = (visY1 - visY0) * cellSz;
          ctx.drawImage(ground.canvas, sx, sy, sw, sh, dx, dy, dw, dh);
        }
        mark('ground-drawImage');
        __meta.dungeonId = dungeon.id;
        __meta.theme = dungeon.theme ?? '';
        __meta.structureType = dungeon.structureType ?? '';
        __meta.illum = dungeon.illumination ?? 1;
        __meta.zoom = zoom;
        __meta.canvasW = canvas.width;
        __meta.canvasH = canvas.height;
        __meta.dungeonWxH = `${dungeon.width}x${dungeon.height}`;
        __meta.groundCanvasWxH = `${ground.canvas.width}x${ground.canvas.height}`;
        __meta.cropCellsWxH = `${visX1 - visX0}x${visY1 - visY0}`;
        __meta.cropPxWxH = `${(visX1 - visX0) * cellSz}x${(visY1 - visY0) * cellSz}`;

        // Lasting map hazards (Entangle's vines, Grease/Fog Cloud's smudge) — filled per cell,
        // under entities/tokens so nothing painted on top of them gets visually buried.
        for (const cell of dungeon.hazardCells ?? []) {
          if (!cell.style) continue;
          drawHazardCell(ctx, cell.gx, cell.gy, cell.gx * cellSz + panX, cell.gy * cellSz + panY, cellSz, cell.style, cell.color ?? '#888888');
        }
        mark('hazards');

        // Entity markers
        const entityR = DUNGEON_ENTITY_R * dungeonZoomRef.current;
        for (const entity of dungeon.entities) {
          // Creatures paint in their own pass below, after props, so a creature never sits under furniture.
          if (entity.type === 'creature') continue;
          const ex = entity.x * cellSz + cellSz / 2 + panX;
          const ey = entity.y * cellSz + cellSz / 2 + panY;
          // Party-placed traps (Snare, ...) get their own pip + "X's Snare" hover nameplate,
          // same treatment as a token — the party always sees where their own trap sits, unlike
          // an AI-authored trap that stays a plain dot until Perception finds it.
          if (entity.type === 'trap' && entity.placedBy) {
            drawToken(ctx, ex, ey, '', `${entity.placedBy}'s ${entity.name}`, 'rgba(150,60,220,0.85)', entityR, hoveredTokenKey === entity.id, zoom, undefined, 'trap');
            continue;
          }
          // Doors are drawn later, in their own passive-awareness pass (see below) — a flat
          // radius, not the wall-blocked fog polygon every other marker here uses.
          if (entity.type === 'door') continue;
          // Decorative props (not Tenser's Floating Disk, which also uses type 'object' but always
          // sets followsId and has no sprite) — drawn at their authored footprint, anchored at their
          // top-left cell, same convention DungeonRoom uses. Falls back to the plain dot below while
          // the sprite is still generating (spriteSrc set but not yet in cache) or entirely absent.
          if (entity.type === 'object' && !entity.followsId) {
            const propImg = entity.spriteSrc ? propImgCache.current?.[entity.spriteSrc] : undefined;
            if (propImg) {
              // The sprite is drawn once in a fixed canonical orientation (PROP_ART_ORIENTATION:
              // back at the top, use side facing down). Size and facing both come from the map:
              // its visible content is fitted inside the footprint at its own aspect ratio (never
              // stretched — see spriteBounds.ts), then turned. width/height are the footprint AFTER
              // rotation, so a quarter-turned prop is fitted to its un-rotated box (h x w) and the
              // turn lays it across the footprint.
              const w = entity.width ?? 1;
              const h = entity.height ?? 1;
              const rotation = entity.rotation ?? 0;
              const quarterTurn = rotation === 90 || rotation === 270;
              const { sx, sy, sw, sh } = spriteBounds(propImg);
              const fit = containFit(sw, sh, (quarterTurn ? h : w) * cellSz, (quarterTurn ? w : h) * cellSz);
              ctx.save();
              ctx.translate((entity.x + w / 2) * cellSz + panX, (entity.y + h / 2) * cellSz + panY);
              ctx.rotate((rotation * Math.PI) / 180);
              ctx.drawImage(propImg, sx, sy, sw, sh, -fit.w / 2, -fit.h / 2, fit.w, fit.h);
              ctx.restore();
              // On fire (Fire Bolt on a flammable prop): a flickering orange glow over its footprint.
              if (entity.burning) {
                const gx = (entity.x + w / 2) * cellSz + panX, gy = (entity.y + h / 2) * cellSz + panY;
                const glowR = Math.max(w, h) * cellSz * 0.7;
                const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, glowR);
                glow.addColorStop(0, 'rgba(255,170,40,0.65)');
                glow.addColorStop(1, 'rgba(255,90,0,0)');
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.fillStyle = glow;
                ctx.fillRect(gx - glowR, gy - glowR, glowR * 2, glowR * 2);
                ctx.restore();
              }
              continue;
            }
          }
          ctx.beginPath();
          ctx.arc(ex, ey, entityR, 0, Math.PI * 2);
          // An illusion you've seen through is faint to you (Minor Illusion).
          ctx.fillStyle = entity.illusion?.seenBy.includes(characterId) ? 'rgba(212,172,13,0.25)' : 'rgba(212,172,13,0.8)';
          ctx.fill();
          // A locked container wears a heavy dark-iron ring until it's opened.
          ctx.strokeStyle = entity.locked ? 'rgba(60,60,70,0.95)' : 'rgba(255,255,255,0.5)';
          ctx.lineWidth = entity.locked ? 3 : 1;
          ctx.stroke();
        }
        for (const entity of dungeon.entities) {
          if (entity.type !== 'creature') continue;
          // Combat token (drawn below) replaces the marker only for a creature actually in the
          // active encounter — a creature that hasn't joined the fight yet (not yet aggro'd, e.g.
          // a second monster in the same room) still needs its own marker or it renders as nothing.
          if (encounter?.some(e => e.id === entity.id)) continue;
          const portraitSrc = entity.statBlock?.portraitSrc;
          const portraitImg = portraitSrc ? enemyImgCache.current?.[portraitSrc] : undefined;
          // Full combat-token size (tokenR), not the smaller entityR other map markers use —
          // a creature should read at its normal battle size while exploring, not as a pip.
          const c = tokenCentre({ gx: entity.x, gy: entity.y }, entity.statBlock?.size, cellSz);
          drawToken(ctx, c.x + panX, c.y + panY, (entity.name[0] ?? '?').toUpperCase(), entity.name, 'rgba(192,57,43,0.8)', tokenR * sizeCells(entity.statBlock?.size), hoveredTokenKey === entity.id, zoom, portraitImg);
        }
      } else {
        // Plain battle map grid with pan/zoom
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const offX = ((panX % cellSz) + cellSz) % cellSz;
        const offY = ((panY % cellSz) + cellSz) % cellSz;
        for (let x = offX; x <= canvas.width;  x += cellSz) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, canvas.height); }
        for (let y = offY; y <= canvas.height; y += cellSz) { ctx.moveTo(0, y + 0.5); ctx.lineTo(canvas.width, y + 0.5); }
        ctx.stroke();
      }

      // Ground layer done — dim/desaturate the map painted above before anything else goes on top
      // of it, so the movement/targeting highlights and every token drawn afterward get their own
      // treatment (constant color for highlights, per-token dimming for tokens — see
      // tokenLightFilter below) rather than inheriting a second darkening pass from this one.
      mark('entities');
      if (dungeon) applyGroundLighting(ctx, dungeon, cellSz, panX, panY, litCells, lightSources, senses, lighting);
      mark('lighting');

      if ((encounter || dungeon) && tokenPositions) {
        const drag = dragRef.current;
        const playerPos = tokenPositions[player];

        // Movement range highlight — shown while dragging own token. Wall-aware (matches the
        // findPath gate on drop) when a dungeon grid is loaded; plain square in arena combat
        // with no grid to path against.
        if (drag?.id === player && playerPos && movementRemaining > 0) {
          const reach = Math.floor(movementRemaining / 5);
          ctx.fillStyle = 'rgba(255, 200, 50, 0.13)';
          if (dungeon) {
            const reachable = combatReachableRef.current;
            for (const key of reachable ?? []) {
              const [kx, ky] = key.split(',').map(Number) as [number, number];
              if (kx === playerPos.gx && ky === playerPos.gy) continue;
              ctx.fillRect(kx * cellSz + panX, ky * cellSz + panY, cellSz, cellSz);
            }
          } else {
            for (let dx = -reach; dx <= reach; dx++) {
              for (let dy = -reach; dy <= reach; dy++) {
                if (dx === 0 && dy === 0) continue;
                const tx = playerPos.gx + dx;
                const ty = playerPos.gy + dy;
                if (tx < 0 || ty < 0) continue;
                ctx.fillRect(tx * cellSz + panX, ty * cellSz + panY, cellSz, cellSz);
              }
            }
            ctx.strokeStyle = 'rgba(255, 200, 50, 0.3)';
            ctx.lineWidth = 1;
            for (let dx = -reach; dx <= reach; dx++) {
              for (let dy = -reach; dy <= reach; dy++) {
                const tx = playerPos.gx + dx;
                const ty = playerPos.gy + dy;
                if (tx < 0 || ty < 0) continue;
                const onEdge = Math.abs(dx) === reach || Math.abs(dy) === reach;
                if (!onEdge) continue;
                ctx.strokeRect(tx * cellSz + panX + 0.5, ty * cellSz + panY + 0.5, cellSz - 1, cellSz - 1);
              }
            }
          }
        }

        // Exploration movement highlight — wall-aware reachable cells, own eyes only
        if (drag?.id === player && reachableRef.current) {
          ctx.fillStyle = 'rgba(255, 200, 50, 0.13)';
          for (const key of reachableRef.current) {
            const [kx, ky] = key.split(',').map(Number) as [number, number];
            if (playerPos && kx === playerPos.gx && ky === playerPos.gy) continue;
            ctx.fillRect(kx * cellSz + panX, ky * cellSz + panY, cellSz, cellSz);
          }
        }

        // Targeting range highlights (drawn under tokens)
        const spellArea = targeting?.kind === 'spell' ? targeting.spell.combat?.area : undefined;
        if (targeting && playerPos && !spellArea) {
          const range = targeting.kind === 'weapon' ? targeting.weapon.range
            : targeting.kind === 'ability' ? 60
            : targeting.kind === 'item' ? 5
            : spellRangeFeet(targeting.spell, targeting.casterLevel);
          const extendedRange = targeting.kind === 'weapon' ? targeting.weapon.extendedRange : undefined;
          const rangeCells = Math.floor(range / 5);
          const extRangeCells = extendedRange ? Math.floor(extendedRange / 5) : 0;

          // Extended range cells (dimmer) — drawn first so normal range overpaints them
          if (extRangeCells > rangeCells) {
            for (let dx = -extRangeCells; dx <= extRangeCells; dx++) {
              for (let dy = -extRangeCells; dy <= extRangeCells; dy++) {
                if (dx === 0 && dy === 0) continue;
                if (Math.abs(dx) <= rangeCells && Math.abs(dy) <= rangeCells) continue;
                const tx = playerPos.gx + dx;
                const ty = playerPos.gy + dy;
                if (tx < 0 || ty < 0) continue;
                ctx.fillStyle = 'rgba(255, 200, 50, 0.06)';
                ctx.fillRect(tx * cellSz + panX, ty * cellSz + panY, cellSz, cellSz);
                ctx.strokeStyle = 'rgba(255, 200, 50, 0.18)';
                ctx.lineWidth = 1;
                ctx.strokeRect(tx * cellSz + panX + 1, ty * cellSz + panY + 1, cellSz - 2, cellSz - 2);
              }
            }
          }

          // Normal range cells (brighter) — the origin cell (dx=0,dy=0) is skipped by default
          // since you can't target your own floor tile with a weapon/spell, but an ability that
          // opts into self-targeting (Lay on Hands' includeSelf, a healing item) needs it highlighted too.
          const includesOriginCell = (targeting.kind === 'ability' || targeting.kind === 'item') && targeting.includeSelf;
          for (let dx = -rangeCells; dx <= rangeCells; dx++) {
            for (let dy = -rangeCells; dy <= rangeCells; dy++) {
              if (dx === 0 && dy === 0 && !includesOriginCell) continue;
              const tx = playerPos.gx + dx;
              const ty = playerPos.gy + dy;
              if (tx < 0 || ty < 0) continue;
              ctx.fillStyle = 'rgba(255, 200, 50, 0.18)';
              ctx.fillRect(tx * cellSz + panX, ty * cellSz + panY, cellSz, cellSz);
              ctx.strokeStyle = 'rgba(255, 200, 50, 0.55)';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(tx * cellSz + panX + 1, ty * cellSz + panY + 1, cellSz - 2, cellSz - 2);
            }
          }
        }

        // AoE spell template origin — shape itself is drawn after fog, below, so a template
        // extending past the visible radius still renders in full
        let aoeOrigin: { originGx: number; originGy: number; dirGx: number; dirGy: number; isSelf: boolean } | null = null;
        if (targeting?.kind === 'spell' && spellArea && playerPos) {
          aoeOrigin = resolveAoeOrigin(spellArea, playerPos, aoeMouseRef.current, spellRangeFeet(targeting.spell, targeting.casterLevel));
          // Trap placement picks one of the 8 ring cells around the player (see the matching
          // nearestRingCell() at cast time below) rather than the raw continuous cursor position.
          if (targeting.spell.combat?.placesTrap) {
            const cell = nearestRingCell(playerPos, aoeMouseRef.current);
            aoeOrigin = { ...aoeOrigin, originGx: cell.gx + 0.5, originGy: cell.gy + 0.5 };
          }
        }

        // Splash selector (Ice Knife, a special ammunition burst): the single-target cursor as ever, plus — on the creature
        // under it — the blast's edge, and a ring on everyone it would catch in place of the range rings.
        const splashFt = targeting?.kind === 'weapon' ? targeting.splashFt ?? 0
          : targeting?.kind === 'spell' && targeting.spell.combat?.resolution === 'attack' ? targeting.spell.combat.splashRadiusFt ?? 0 : 0;
        const splashAt = splashFt && hoveredTokenKey ? tokenPositions[hoveredTokenKey] : undefined;
        const splashSize = splashAt ? encounter?.find(e => e.id === hoveredTokenKey)?.size : undefined;
        const caught = (key: string, pos: { gx: number; gy: number }, size?: EnemyStatBlock['size']) => !!splashAt && inSplash(splashAt, splashSize, splashFt, pos, size, elevations[key] ?? 0);

        // A token is only worth an effect (ring/flash/aura/dead-marker) if its own cell is
        // actually visible — matches the fog-of-war paint below, which otherwise buries a token's
        // sprite; without this gate a hidden token's effects would still show since they're drawn
        // in a later, separate pass (see effectDraws below) rather than interleaved with the fog.
        const inSight = (gx: number, gy: number) => !dungeon || !visibleCells || visibleCells.has(`${gx},${gy}`);

        // Deferred so every token's ring/flash/aura/impact/dead-marker/concentration-badge paints
        // in one pass above every token's sprite, rather than each token's effects sitting right
        // on top of only that one sprite — see the module doc's layer order.
        const effectDraws: (() => void)[] = [];

        // Ally tokens — fogged the same as enemies; own token is drawn separately after fog and is
        // the only token exempt from lighting/darkvision dimming, see Canvas.tsx's caller.
        connected.forEach(name => {
          if (name === player || invisible[name]) return; // an invisible ally is not drawn
          const pos = tokenPositions[name];
          if (!pos) return;
          const isDragged = drag?.id === name;
          const at = drawPos(name, pos);
          const x = isDragged ? drag!.x : at.gx * cellSz + cellSz / 2 + panX;
          const y = isDragged ? drag!.y : at.gy * cellSz + cellSz / 2 + panY;
          const img = tokenImgCache.current[name];
          const isDead = deadPlayerNames?.has(name) ?? false;
          const isDown = !isDead && (downPlayerNames?.has(name) ?? false);

          const dim: TokenDim = isDead ? { grayscale: true, opacity: 0.25 } : isDown ? { grayscale: true, opacity: 0.55 } : tokenLightFilter(pos.gx, pos.gy, litCells, senses, lighting);
          if (!isDead && turnActor?.name === name) drawTurnGlow(ctx, x, y, tokenR);
          drawToken(ctx, x, y, (name[0] ?? '?').toUpperCase(), name, '#5a9ff5', tokenR, hoveredTokenKey === name, zoom, img, undefined, dim);

          if (!inSight(pos.gx, pos.gy)) return;
          effectDraws.push(() => {
            // Ally caught in an AoE template — same red ring as enemies, so friendly fire is visible before confirming
            if (spellArea && aoeOrigin && inArea(spellArea, aoeOrigin.originGx, aoeOrigin.originGy, aoeOrigin.dirGx, aoeOrigin.dirGy, pos.gx + 0.5, pos.gy + 0.5, aoeOrigin.isSelf)) {
              drawTargetRing(ctx, x, y, tokenR);
            }
            if (caught(name, pos)) drawTargetRing(ctx, x, y, tokenR);
            // Ally in range of a non-attack point-target spell (Bless, Aid, ...) — every valid
            // target in range rings at once, same treatment as enemies get for weapon/attack-spell
            // targeting. An ally-target ability (Bardic Inspiration, Lay on Hands) only rings the
            // one token currently under the cursor — one caster picks one target at a time, so
            // ringing every eligible ally in range at once reads as "targeting everyone".
            if (!spellArea && playerPos && targeting?.kind === 'spell' && targeting.spell.combat?.resolution !== 'attack') {
              const range = spellRangeFeet(targeting.spell, targeting.casterLevel);
              const dist = Math.max(Math.abs(pos.gx - playerPos.gx), Math.abs(pos.gy - playerPos.gy));
              if (dist <= Math.floor(range / 5)) drawTargetRing(ctx, x, y, tokenR);
            }
            if (!spellArea && (targeting?.kind === 'ability' || targeting?.kind === 'item') && hoveredTokenKey === name) {
              drawTargetRing(ctx, x, y, tokenR);
            }
            drawHitFlash(ctx, x, y, tokenR, flashEffectsRef.current.find(f => f.tokenKey === name));
            tokenEffectsRef.current.filter(e => e.tokenKey === name).forEach(e => drawTokenEffect(ctx, x, y, tokenR, e));
            if (isDead) drawDeadMarker(ctx, x, y, tokenR);
            if (concentrating[name] && hoveredTokenKey === name) drawConcentrationLabel(ctx, x, y, tokenR, concentrating[name], zoom);
            const markIcon = marks[name] && markIconFor(marks[name]);
            const icons: TokenIconKey[] = [...(concentrating[name] ? ['concentrating' as const] : []), ...(raging[name] ? ['raging' as const] : []), ...(werewolf[name] ? ['werewolf' as const] : []), ...(markIcon ? [markIcon] : [])];
            if (icons.length) drawTokenIconStack(ctx, x, y, tokenR, icons);
          });
        });

        // Enemy tokens — dimmed/desaturated per-cell like the ground beneath them; not exempt.
        // Dead ones paint first and faded, so a live creature standing on a corpse's cell sits on top.
        const deadFirst = [...(encounter ?? [])].sort((a, b) => Number(!!deadCreatureIds?.has(b.id)) - Number(!!deadCreatureIds?.has(a.id)));
        deadFirst.forEach(enemy => {
          if (invisible[enemy.id]) return; // an invisible creature is not drawn
          const pos = tokenPositions[enemy.id];
          if (!pos) return;
          const isDragged = drag?.id === enemy.id;
          // A big creature fills its whole square: drawn at its centre, its token as wide as the square.
          const centre = tokenCentre(drawPos(enemy.id, pos), enemy.size, cellSz);
          const x = isDragged ? drag!.x : centre.x + panX;
          const y = isDragged ? drag!.y : centre.y + panY;
          const enemyR = tokenR * sizeCells(enemy.size);

          const isDead = deadCreatureIds?.has(enemy.id);
          const dim: TokenDim = isDead ? { redHue: true, opacity: 0.3 } : tokenLightFilter(pos.gx, pos.gy, litCells, senses, lighting);
          // enemy.portraitSrc missing or not yet loaded (fire-and-forget generation still running,
          // or never ran) -> img is undefined -> drawToken's existing img-less branch (colored
          // circle + initial) covers it, same fallback it's always had.
          const portraitImg = enemy.portraitSrc ? enemyImgCache.current?.[enemy.portraitSrc] : undefined;
          if (!isDead && turnActor?.id === enemy.id) drawTurnGlow(ctx, x, y, enemyR);
          drawToken(ctx, x, y, (enemy.name[0] ?? '?').toUpperCase(), enemy.name, isDead ? '#555' : '#c0392b', enemyR, hoveredTokenKey === enemy.id, zoom, portraitImg, undefined, dim);
          if (isDead) drawDeadSkull(ctx, x, y, enemyR);

          if (!inSight(pos.gx, pos.gy)) return;
          effectDraws.push(() => {
            // Red targeting ring for enemies in weapon/single-target-spell range, or inside an AoE
            // template — abilities (Bardic Inspiration) target allies only, so enemies never ring for them.
            if (targeting && targeting.kind !== 'ability' && targeting.kind !== 'item' && playerPos && !isDead) {
              if (spellArea && aoeOrigin) {
                if (creatureInArea(spellArea, aoeOrigin.originGx, aoeOrigin.originGy, aoeOrigin.dirGx, aoeOrigin.dirGy, pos, enemy.size, aoeOrigin.isSelf, { originElevFt: aoeOrigin.isSelf ? elevations[characterId] ?? 0 : 0, elevFt: elevations[enemy.id] ?? 0 })) {
                  drawTargetRing(ctx, x, y, enemyR);
                }
              } else if (splashAt) {
                if (caught(enemy.id, pos, enemy.size)) drawTargetRing(ctx, x, y, enemyR);
              } else if (!spellArea) {
                const range = targeting.kind === 'weapon' ? targeting.weapon.range : spellRangeFeet(targeting.spell, targeting.casterLevel);
                const extendedRange = targeting.kind === 'weapon' ? targeting.weapon.extendedRange : undefined;
                const dist = cellsTo(playerPos, pos, enemy.size, elevations[characterId] ?? 0, elevations[enemy.id] ?? 0);
                const inNormal = dist <= Math.floor(range / 5);
                const inExtended = !inNormal && !!extendedRange && dist <= Math.floor(extendedRange / 5);
                if (inNormal) {
                  drawTargetRing(ctx, x, y, enemyR);
                } else if (inExtended) {
                  ctx.save();
                  ctx.setLineDash([4, 4]);
                  ctx.beginPath();
                  ctx.arc(x, y, enemyR + 6, 0, Math.PI * 2);
                  ctx.strokeStyle = 'rgba(255, 60, 60, 0.45)';
                  ctx.lineWidth = 2;
                  ctx.stroke();
                  ctx.restore();
                }
              }
            }
            drawHitFlash(ctx, x, y, enemyR, flashEffectsRef.current.find(f => f.tokenKey === enemy.id));
            // Impact burst (enemies never carry an aura — only players arm self-buffs)
            tokenEffectsRef.current.filter(e => e.tokenKey === enemy.id).forEach(e => drawTokenEffect(ctx, x, y, enemyR, e));
            if (concentrating[enemy.id] && hoveredTokenKey === enemy.id) drawConcentrationLabel(ctx, x, y, enemyR, concentrating[enemy.id], zoom);
            const markIcon = marks[enemy.id] && markIconFor(marks[enemy.id]);
            const icons: TokenIconKey[] = [...(concentrating[enemy.id] ? ['concentrating' as const] : []), ...(raging[enemy.id] ? ['raging' as const] : []), ...(markIcon ? [markIcon] : [])];
            if (icons.length) drawTokenIconStack(ctx, x, y, enemyR, icons);
          });
        });

        // Ally/companion tokens (recruited NPCs, Find Familiar/Unseen Servant) — green, distinct
        // from enemies (red) and players (blue). ownerId === characterId ones are draggable, see
        // Canvas.tsx's handleMouseDown companion check. Not player tokens — dimmed like enemies.
        companions.forEach(companion => {
          const pos = tokenPositions[companion.id];
          if (!pos) return;
          const isDragged = drag?.id === companion.id;
          const at = drawPos(companion.id, pos);
          const x = isDragged ? drag!.x : at.gx * cellSz + cellSz / 2 + panX;
          const y = isDragged ? drag!.y : at.gy * cellSz + cellSz / 2 + panY;

          const dim = tokenLightFilter(pos.gx, pos.gy, litCells, senses, lighting);
          if (turnActor?.id === companion.id) drawTurnGlow(ctx, x, y, tokenR);
          drawToken(ctx, x, y, (companion.name[0] ?? '?').toUpperCase(), companion.name, '#2ecc71', tokenR, hoveredTokenKey === companion.id, zoom, undefined, undefined, dim);

          if (!inSight(pos.gx, pos.gy)) return;
          effectDraws.push(() => {
            tokenEffectsRef.current.filter(e => e.tokenKey === companion.id).forEach(e => drawTokenEffect(ctx, x, y, tokenR, e));
            if (!concentrating[companion.id]) return;
            if (hoveredTokenKey === companion.id) drawConcentrationLabel(ctx, x, y, tokenR, concentrating[companion.id], zoom);
            drawTokenIconStack(ctx, x, y, tokenR, ['concentrating']);
          });
        });

        // Fog-of-war: black over anything outside my own sight radius OR behind a wall from my
        // own position — computed from my own token only, never synced, so nobody else's sight
        // lines are visible to me or mine to them. Drawn before the AoE template, own token, and
        // effects/text below, so those always render in full regardless of fog.
        // The hole is the sight polygon; fill rule 'evenodd' keeps everything outside it dark
        // while leaving the polygon's interior untouched, so the boundary itself reads as the
        // ray-swept lines rather than a grid of cell edges.
        if (dungeon && visiblePolygon && visiblePolygon.length > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(panX, panY, dungeon.width * cellSz, dungeon.height * cellSz);
          ctx.moveTo(visiblePolygon[0]!.x * cellSz + panX, visiblePolygon[0]!.y * cellSz + panY);
          for (let i = 1; i < visiblePolygon.length; i++) {
            ctx.lineTo(visiblePolygon[i]!.x * cellSz + panX, visiblePolygon[i]!.y * cellSz + panY);
          }
          ctx.closePath();
          ctx.fillStyle = FOG_OF_WAR_COLOR;
          ctx.fill('evenodd');
          ctx.restore();
        }

        // Doors — passive-awareness radius around the player's own token (see DOOR_AWARENESS_RADIUS),
        // not the strict wall-blocked fog polygon every other marker uses above. Drawn on top of
        // fog so a door within range never gets swallowed by it regardless of the exact sight-ray geometry.
        if (dungeon && playerPos) {
          for (const entity of dungeon.entities) {
            if (entity.type !== 'door') continue;
            const w = entity.width ?? 1, h = entity.height ?? 1;
            const dx = Math.max(entity.x - playerPos.gx, 0, playerPos.gx - (entity.x + w - 1));
            const dy = Math.max(entity.y - playerPos.gy, 0, playerPos.gy - (entity.y + h - 1));
            if (Math.max(dx, dy) > DOOR_AWARENESS_RADIUS) continue;
            // True center of the footprint, not a cell-snapped position — a 1x2 doorway's center
            // sits half a cell into its span, same math Canvas.tsx's click hit-test uses.
            const cx = (entity.x + w / 2) * cellSz + panX;
            const cy = (entity.y + h / 2) * cellSz + panY;
            drawDoorMarker(ctx, cx, cy, DOOR_BUTTON_R * zoom, entity.doorState, hoveredTokenKey === entity.id, entity.name, (entity.transparency ?? 0) > 0, zoom);
          }
          for (const entity of dungeon.entities) {
            if (entity.type !== 'stairs') continue;
            const w = entity.width ?? 1, h = entity.height ?? 1;
            const dx = Math.max(entity.x - playerPos.gx, 0, playerPos.gx - (entity.x + w - 1));
            const dy = Math.max(entity.y - playerPos.gy, 0, playerPos.gy - (entity.y + h - 1));
            if (Math.max(dx, dy) > DOOR_AWARENESS_RADIUS) continue;
            const cx = (entity.x + w / 2) * cellSz + panX;
            const cy = (entity.y + h / 2) * cellSz + panY;
            drawStairsMarker(ctx, cx, cy, DOOR_BUTTON_R * zoom, hoveredTokenKey === entity.id);
          }
        }

        // AoE spell template shape — drawn on top of fog so it always renders in full
        if (spellArea && aoeOrigin) {
          drawAoeShape(ctx, spellArea, aoeOrigin.originGx, aoeOrigin.originGy, aoeOrigin.dirGx, aoeOrigin.dirGy, aoeOrigin.isSelf, cellSz, panX, panY);
        }
        if (splashAt) drawSplashOutline(ctx, splashAt, splashSize, splashFt, cellSz, panX, panY);

        // Own token — drawn on top of fog so it's never obscured, even mid-drag into an unrevealed
        // cell, and always full brightness/color: the only token exempt from lighting/darkvision.
        if (playerPos) {
          const isDragged = drag?.id === player;
          const at = drawPos(player, playerPos);
          const x = isDragged ? drag!.x : at.gx * cellSz + cellSz / 2 + panX;
          const y = isDragged ? drag!.y : at.gy * cellSz + cellSz / 2 + panY;
          const img = tokenImgCache.current[player];
          const isDead = deadPlayerNames?.has(player) ?? false;
          const isDown = !isDead && (downPlayerNames?.has(player) ?? false);

          if (!isDown && !isDead) {
            ctx.beginPath();
            ctx.arc(x, y, tokenR + 4, 0, Math.PI * 2);
            ctx.strokeStyle = isDragged ? 'rgba(255,220,50,0.9)' : 'rgba(255,220,50,0.4)';
            ctx.lineWidth = 2;
            ctx.stroke();
          }

          const dim: TokenDim | undefined = isDead ? { grayscale: true, opacity: 0.25 } : isDown ? { grayscale: true, opacity: 0.55 } : invisible[player] ? { opacity: 0.5 } : undefined;
          if (!isDead && turnActor?.name === player) drawTurnGlow(ctx, x, y, tokenR);
          drawToken(ctx, x, y, (player[0] ?? '?').toUpperCase(), player, '#3a7bd5', tokenR, hoveredTokenKey === player, zoom, img, undefined, dim);

          effectDraws.push(() => {
            // Caught in own AoE template — same red ring as enemies/allies, so friendly fire is visible before confirming
            if (spellArea && aoeOrigin && inArea(spellArea, aoeOrigin.originGx, aoeOrigin.originGy, aoeOrigin.dirGx, aoeOrigin.dirGy, playerPos.gx + 0.5, playerPos.gy + 0.5, aoeOrigin.isSelf)) {
              drawTargetRing(ctx, x, y, tokenR);
            }
            if (caught(player, playerPos)) drawTargetRing(ctx, x, y, tokenR);
            // Self as a valid target of a non-attack point-target spell (Bless, Aid, ...) — you're
            // always in range of yourself, no distance check needed. An ability that opts into
            // self-targeting (Lay on Hands) only rings while the cursor is actually over your own
            // token, same one-token-at-a-time treatment the ally loop above gives other targets.
            if (!spellArea && ((targeting?.kind === 'spell' && targeting.spell.combat?.resolution !== 'attack') || ((targeting?.kind === 'ability' || targeting?.kind === 'item') && targeting.includeSelf && hoveredTokenKey === player))) {
              drawTargetRing(ctx, x, y, tokenR);
            }
            drawHitFlash(ctx, x, y, tokenR, flashEffectsRef.current.find(f => f.tokenKey === player));
            tokenEffectsRef.current.filter(e => e.tokenKey === player).forEach(e => drawTokenEffect(ctx, x, y, tokenR, e));
            if (isDead) drawDeadMarker(ctx, x, y, tokenR);
            if (concentrating[player] && hoveredTokenKey === player) drawConcentrationLabel(ctx, x, y, tokenR, concentrating[player], zoom);
            const markIcon = marks[player] && markIconFor(marks[player]);
            const icons: TokenIconKey[] = [...(concentrating[player] ? ['concentrating' as const] : []), ...(raging[player] ? ['raging' as const] : []), ...(werewolf[player] ? ['werewolf' as const] : []), ...(invisible[player] ? ['invisible' as const] : []), ...(markIcon ? [markIcon] : [])];
            if (icons.length) drawTokenIconStack(ctx, x, y, tokenR, icons);
          });
        }

        mark('tokens');

        // Effects layer — every token's ring/flash/aura/impact/dead-marker/concentration-badge,
        // now painted as one pass above every token's sprite (see effectDraws above), followed by
        // weapon swings. Both sit above tokens/ground/fog but below the text layer next.
        effectDraws.forEach(draw => draw());

        for (const swing of swingEffectsRef.current) {
          if (swing.startTime > Date.now()) continue; // queued behind a move or an earlier swing
          const fromPos = tokenPositions[swing.fromKey];
          const toPos = tokenPositions[swing.toKey];
          if (!fromPos || !toPos) continue;
          if (dungeon && visibleCells && !visibleCells.has(`${fromPos.gx},${fromPos.gy}`)) continue;
          const fromAt = drawPos(swing.fromKey, fromPos), toAt = drawPos(swing.toKey, toPos);
          drawSwing(
            ctx,
            fromAt.gx * cellSz + cellSz / 2 + panX, fromAt.gy * cellSz + cellSz / 2 + panY,
            toAt.gx * cellSz + cellSz / 2 + panX, toAt.gy * cellSz + cellSz / 2 + panY,
            swing.kind, swing.startTime,
          );
        }
        mark('effects');

        // Text layer — always topmost, painted last so no token, effect, or fog drawn above ever
        // buries it, and always full brightness/color: every token's dimming above is applied via
        // drawToken's own clipped overlay (see drawToken.ts), never ctx.filter, so there's nothing
        // for text drawn from here on to inherit.

        // The hovered token's nameplate, above the fog — only if its own cell is in sight.
        flushNameplates(ctx, (x, y) => inSight(Math.floor((x - panX) / cellSz), Math.floor((y - panY) / cellSz)));

        // Elevation badges (Feather Fall, falling damage) — one small label per token currently
        // off the ground.
        for (const [tokenId, ft] of Object.entries(elevations)) {
          if (!ft) continue;
          const epos = tokenPositions[tokenId];
          if (!epos) continue;
          const eat = drawPos(tokenId, epos);
          const ex = eat.gx * cellSz + cellSz / 2 + panX;
          const ey = eat.gy * cellSz + panY - tokenR - 6;
          ctx.font = `${Math.max(10, 11 * zoom)}px 'Crimson Pro', Georgia, serif`;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#a78bfa';
          ctx.fillText(`↑${ft}ft`, ex, ey);
        }

        // Drag line: origin → cursor with distance label at midpoint
        if (drag?.id === player && playerPos) {
          const ox = playerPos.gx * cellSz + cellSz / 2 + panX;
          const oy = playerPos.gy * cellSz + cellSz / 2 + panY;
          const cx = drag.x;
          const cy = drag.y;
          const snapGx = Math.max(0, Math.floor((cx - panX) / cellSz));
          const snapGy = Math.max(0, Math.floor((cy - panY) / cellSz));
          const dist = Math.max(Math.abs(snapGx - playerPos.gx), Math.abs(snapGy - playerPos.gy)) * 5;

          if (dist > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(ox, oy);
            ctx.lineTo(cx, cy);
            ctx.strokeStyle = 'rgba(255, 200, 50, 0.55)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 5]);
            ctx.stroke();
            ctx.setLineDash([]);

            const mx = (ox + cx) / 2;
            const my = (oy + cy) / 2;
            const label = `${dist}ft`;
            ctx.font = `bold ${Math.round(11 * zoom)}px monospace`;
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(14, 12, 20, 0.75)';
            ctx.beginPath();
            ctx.roundRect(mx - tw / 2 - 5, my - 9, tw + 10, 18, 4);
            ctx.fill();
            ctx.fillStyle = 'rgba(255, 200, 50, 0.95)';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, mx, my);
            ctx.restore();
          }
        }
      }

        // Hit-chance readout — follows the cursor while hovering a target during attack targeting
        if (hoverHitChance) {
          const hcRect = canvas.getBoundingClientRect();
          const hcX = hoverHitChance.x - hcRect.left + 14;
          const hcY = hoverHitChance.y - hcRect.top - 14;
          ctx.save();
          ctx.font = 'bold 15px monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = 'rgba(0,0,0,0.8)';
          ctx.strokeText(`${hoverHitChance.percent}%`, hcX, hcY);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`${hoverHitChance.percent}%`, hcX, hcY);
          // A little "(Half Cover)" under the percent when the target is sheltered.
          const coverLabel = hoverHitChance.cover && hoverHitChance.cover !== 'none' ? COVER_LABEL[hoverHitChance.cover] : undefined;
          if (coverLabel) {
            ctx.font = 'bold 11px monospace';
            ctx.lineWidth = 2;
            ctx.strokeText(`(${coverLabel})`, hcX, hcY + 16);
            ctx.fillStyle = '#ffd27a';
            ctx.fillText(`(${coverLabel})`, hcX, hcY + 16);
          }
          ctx.restore();
        }

        // Discrete multi-target progress — "Targeting 1/3" while clicking through Magic
        // Missile's darts, Bless/Aid's allies, etc. Only shown once the spell needs more than
        // one, and follows the cursor the same way the hit-chance readout does.
        if (targeting?.kind === 'spell' && multiTargetCursor) {
          const { max } = spellTargetCount(targeting.spell, targeting.slotLevel ?? targeting.spell.level, targeting.casterLevel);
          if (max > 1) {
            const mtRect = canvas.getBoundingClientRect();
            const tx = multiTargetCursor.x - mtRect.left + 18;
            const ty = multiTargetCursor.y - mtRect.top - 24;
            ctx.save();
            const label = `Targeting ${multiTargetsPicked}/${max}`;
            ctx.font = 'bold 15px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(14, 12, 20, 0.75)';
            ctx.beginPath();
            ctx.roundRect(tx - 6, ty - 12, tw + 12, 24, 6);
            ctx.fill();
            ctx.fillStyle = '#f0ebde';
            ctx.fillText(label, tx, ty);
            ctx.restore();
          }
        }
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  mark('text');

  if (showPerfOverlay) {
    recordFrame(performance.now() - __drawStart, __sections, __meta);
    drawPerfOverlay(ctx, canvas);
  }
}

/**
 * Floating hit/miss/save/damage/heal text, on its own canvas stacked above the VFX overlay so no spell effect ever
 * covers it. `ox`/`oy`: the map canvas's top-left on screen (the float canvas covers the whole viewport).
 */
export function drawFloats(ctx: CanvasRenderingContext2D, p: DrawSceneParams, ox: number, oy: number): void {
  const { dungeon, visibleCells, floatEffectsRef, dungeonPanRef, dungeonZoomRef } = p;
  const zoom = dungeonZoomRef.current;
  const cellSz = CELL * zoom;
  const panX = dungeonPanRef.current.x + ox;
  const panY = dungeonPanRef.current.y + oy;
  // Floating hit/miss text — the animation drifts upward, possibly into a different cell, so
  // it's gated once on the origin cell's visibility rather than the animated pixel position:
  // a float still shows in full if the token it's attached to was in sight when it fired.
  const now = Date.now();
  for (const eff of floatEffectsRef.current) {
    if (eff.startTime > now) continue; // queued behind its swing
    if (dungeon && visibleCells && !visibleCells.has(`${eff.gx},${eff.gy}`)) continue;
    const t = Math.min((now - eff.startTime) / FLOAT_DUR, 1);
    const scale   = t < 0.2 ? 0.3 + (t / 0.2) * 0.85 : 1.15 - t * 0.15; // pop up, slight shrink
    // The crit label rides the same rise as its damage number, just further up so the two
    // never overlap.
    const yOff    = -t * 55 - (eff.isCrit ? 26 : 0);
    const alpha   = t > 0.65 ? 1 - (t - 0.65) / 0.35 : 1;
    const rot     = Math.sin(t * Math.PI * 2.5) * 0.13;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(eff.gx * cellSz + cellSz / 2 + panX, eff.gy * cellSz + cellSz / 2 + yOff + panY);
    ctx.rotate(rot);
    ctx.scale(scale, scale);
    ctx.font = `bold ${Math.round(21 * zoom)}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Dark stroke behind the fill reads against any background, same purpose shadowBlur
    // served — but shadowBlur (like ctx.filter) is a known trigger for Chromium/Skia
    // dropping the whole 2D canvas out of GPU-accelerated rendering, and this fires once per
    // float, every float, so it's worth avoiding here specifically.
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(eff.text, 0, 0);
    if (eff.isCrit) {
      const textWidth = ctx.measureText(eff.text).width;
      const gradient = ctx.createLinearGradient(-textWidth / 2, 0, textWidth / 2, 0);
      gradient.addColorStop(0, '#ff4040');
      gradient.addColorStop(0.25, '#ffb020');
      gradient.addColorStop(0.5, '#ffe020');
      gradient.addColorStop(0.75, '#40ff70');
      gradient.addColorStop(1, '#40c0ff');
      ctx.fillStyle = gradient;
    } else {
      ctx.fillStyle = eff.isHeal ? '#32cd32' : eff.isHit ? '#ff4040' : '#ffffff';
    }
    ctx.fillText(eff.text, 0, 0);
    ctx.restore();
  }
}
