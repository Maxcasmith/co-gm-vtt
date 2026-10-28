import { useEffect, useRef, useState } from 'react';
import type { Player, EnemyStatBlock, Dungeon, Character, TurnOrderEntry, HouseRules, AttackPreview, EnvironmentVfx } from 'shared';
import type { CoverDegree } from 'shared';
import { creatureInArea, isTargetableObject, partSpecsFor, spellRangeFeet, spellTargetCount, closedDoorCells, darkestIllumination } from 'shared';
import { cellsTo, sizeCells, tokenCentre } from './canvas/tokenSpace.ts';
import { dispatch, on } from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { CELL, TOKEN_R, DOOR_BUTTON_R } from './canvas/constants.ts';
import { ContextMenuItem } from './components/ContextMenuItem/ContextMenuItem.tsx';
import { bfsReachable } from './canvas/geometry.ts';
import { inArea, resolveAoeOrigin, nearestRingCell } from './canvas/aoe.ts';
import { hitChancePercent } from './canvas/combatMath.ts';
import { useMapPresence } from './canvas/remoteCursors.ts';
import { useVision } from './canvas/useVision.ts';
import { useCombatEffects } from './canvas/useCombatEffects.ts';
import { useVfx } from './canvas/vfx/useVfx.ts';
import { useEnvironmentVfx } from './canvas/environmentVfx.ts';
import { useCanvasPointerControls } from './canvas/useCanvasPointerControls.ts';
import { useTokenLerp } from './canvas/useTokenLerp.ts';
import { drawFloats, drawScene, type DrawSceneParams } from './canvas/drawScene.ts';
import { useSceneReady } from './canvas/useSceneReady.ts';
import type { GroundCache } from './canvas/groundCache.ts';
import './app.css';

// enemy.portraitSrc is a server-relative path ("/api/creatures/..."); client and API are
// different origins (same reasoning as dungeonThemes.ts's identical constant).
const API = `http://${window.location.hostname}:3001`;
/** One stable empty sky, so a default prop doesn't re-run the weather effect every render. */
const NO_WEATHER: EnvironmentVfx[] = [];

interface Props {
  player: Player;
  characterId: string;
  character?: Character;
  connected: Player[];
  showBattleMap?: boolean;
  encounter?: EnemyStatBlock[] | null;
  /** Party allies currently in the turn order (recruited NPCs, Find Familiar/Unseen Servant companions) — rendered as tokens; ownerId === characterId ones are draggable, same as the player's own. */
  companions?: TurnOrderEntry[];
  /** Height off the ground per token id (Feather Fall, falling damage) — badged above any token with a nonzero entry. */
  elevations?: Record<string, number>;
  tokenUrls?: Record<string, string>;
  /** `teleport`: the last move arrived without crossing the cells between — drawn snapped, not walked (useTokenLerp). */
  tokenPositions?: Record<string, { gx: number; gy: number; teleport?: boolean }>;
  movementRemaining?: number;
  /** Feet each foot of movement costs right now — 2 while dragging a grappled creature (dragCostMultiplier). */
  moveCostMultiplier?: number;
  deadCreatureIds?: Set<string>;
  downPlayerNames?: Set<string>;
  deadPlayerNames?: Set<string>;
  dungeon?: Dungeon;
  /** The campaign's sky (shared climate.ts skyAt) — what open dungeon rooms draw. */
  weather?: EnvironmentVfx[];
  speed?: number;
  sessionActive?: boolean;
  /** House-rule visuals: which element-effects module plays casts/hits, and whether rolls throw 3D dice. */
  vfx?: HouseRules['vfx'];
  dice3d?: boolean;
}

export default function Canvas({ player, characterId, character, connected, showBattleMap, encounter, companions = [], elevations = {}, tokenUrls, tokenPositions, movementRemaining = 0, moveCostMultiplier = 1, deadCreatureIds, downPlayerNames, deadPlayerNames, dungeon, weather = NO_WEATHER, speed = 30, sessionActive = true, vfx = 'basic', dice3d = false }: Props) {
  const ref            = useRef<HTMLCanvasElement>(null);
  const tokenImgCache  = useRef<Record<string, HTMLImageElement>>({});
  // Keyed by portraitSrc URL (not enemy id/name) — multiple entities of the same creature share
  // one src, so they naturally share one cached image too.
  const enemyImgCache  = useRef<Record<string, HTMLImageElement>>({});
  // Keyed by spriteSrc URL, same reuse-by-shared-URL convention as enemyImgCache.
  const propImgCache   = useRef<Record<string, HTMLImageElement>>({});
  const [tokenCacheVer, setTokenCacheVer] = useState(0);
  // Images this scene still has in flight, across all three caches above. Shared rather than one
  // counter per loader because the loading overlays need a single "nothing left to wait on" answer
  // (see useSceneReady) — a per-loader count can hit zero while another is still fetching.
  // Counts an image as settled on error too: a portrait whose art hasn't been generated yet 404s,
  // and waiting on it would hold the loading screen forever.
  const pendingAssetsRef = useRef(0);

  // Per-cell floor texture variant, picked once and cached so it doesn't re-randomize (flicker)
  // every animation frame. Cleared when a different dungeon loads.
  const floorVariantRef = useRef<{ dungeonId: string | null; picks: Map<string, number> }>({ dungeonId: null, picks: new Map() });
  // Baked static-ground bitmap — see groundCache.ts.
  const groundCacheRef = useRef<GroundCache | null>(null);

  const { visibleCells, litCells, lightSources, senses, visiblePolygon } = useVision(dungeon, tokenPositions, player, character);

  // Refs to give window-level handlers (empty deps) access to latest prop values
  const playerRef           = useRef(player);
  const tokenPositionsRef   = useRef(tokenPositions);
  const movementRef         = useRef(movementRemaining);
  const dungeonRef          = useRef(dungeon);
  const showBattleMapRef    = useRef(showBattleMap);
  // Fog-of-war cells the player can currently see — a drag can't commit to (or walk past) a tile
  // outside this set, same as it can't cross a wall. Ref so the window-level drag handlers (empty
  // deps) read the latest value without re-subscribing.
  const visibleCellsRef     = useRef(visibleCells);
  useEffect(() => { playerRef.current = player; },               [player]);
  useEffect(() => { tokenPositionsRef.current = tokenPositions; }, [tokenPositions]);
  useEffect(() => { movementRef.current = movementRemaining; },   [movementRemaining]);
  const moveCostRef = useRef(moveCostMultiplier);
  useEffect(() => { moveCostRef.current = moveCostMultiplier; }, [moveCostMultiplier]);
  useEffect(() => { dungeonRef.current = dungeon; },              [dungeon]);
  useEffect(() => { showBattleMapRef.current = showBattleMap; },  [showBattleMap]);
  useEffect(() => { visibleCellsRef.current = visibleCells; },    [visibleCells]);

  const {
    dungeonPanRef, dungeonZoomRef, isPanningRef, panStartRef, dragRef, dragOffset, reachableRef, dragTick, sizeTick, armStairsRecenter,
  } = useCanvasPointerControls(ref, player, tokenPositions, dungeon, playerRef, tokenPositionsRef, movementRef, dungeonRef, showBattleMapRef, visibleCellsRef, moveCostRef);
  // Before the draw effect below: a drop's commit reads the drag point that effect noted on the last move.
  const { drawPos, noteDrag } = useTokenLerp(tokenPositions, dungeon, () => scheduleDraw());

  // Wall-aware combat move-reach highlight — computed once when the player's own token drag
  // starts (movementRemaining doesn't change mid-drag), not re-walked by drawScene every redraw.
  const combatReachableRef = useRef<Set<string> | null>(null);

  // Enemy rolls throw no 3D dice — `encounter` is the enemy side (party companions come in separately).
  const isEnemyRef = useRef<(idOrName: string) => boolean>(() => false);
  isEnemyRef.current = key => !!encounter?.some(e => e.id === key || e.name === key);

  // Hit/miss/save/damage floats: their own canvas above the WebGL overlay, so no effect covers them.
  const floatRef = useRef<HTMLCanvasElement>(null);

  // Other players' pointers and pings on this battle map (the world and town maps have their own ids).
  const presence = useMapPresence({
    player,
    mapId: showBattleMap ? `battle:${dungeon?.id ?? ''}` : null,
    toMap: (clientX, clientY) => {
      const rect = ref.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const cellSz = CELL * dungeonZoomRef.current;
      return { x: (clientX - rect.left - dungeonPanRef.current.x) / cellSz, y: (clientY - rect.top - dungeonPanRef.current.y) / cellSz };
    },
    toScreen: p => {
      const rect = ref.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const cellSz = CELL * dungeonZoomRef.current;
      return { x: p.x * cellSz + dungeonPanRef.current.x + rect.left, y: p.y * cellSz + dungeonPanRef.current.y + rect.top };
    },
  });

  // The WebGL overlay pins effects to the map: the canvas's own page offset + its pan, at its zoom.
  const { vfxRef, diceRef } = useVfx(vfx, dice3d, () => {
    const rect = ref.current?.getBoundingClientRect();
    return { panX: (rect?.left ?? 0) + dungeonPanRef.current.x, panY: (rect?.top ?? 0) + dungeonPanRef.current.y, zoom: dungeonZoomRef.current };
  });

  // Room weather (rain, fog): its own canvas above the map, animated only while a room with some is in sight.
  const envRef = useRef<HTMLCanvasElement>(null);
  useEnvironmentVfx(envRef, ref, dungeon?.rooms, weather, dungeon?.cells, visiblePolygon, dungeonPanRef, dungeonZoomRef, !!showBattleMap && !!dungeon);

  const {
    floatEffectsRef, flashEffectsRef, tokenEffectsRef, swingEffectsRef, concentrating, marks, raging, invisible, animTick,
  } = useCombatEffects(tokenPositionsRef, vfxRef, diceRef, isEnemyRef);

  // Targeting state — ref for window handlers, state for draw trigger
  const targetingRef = useRef<TargetingStartPayload | null>(null);
  /** The placed illusion (Silent Image) the caster has picked up and will drop on the next map click. */
  const movingIllusionRef = useRef<string | null>(null);
  const [targeting, setTargeting] = useState<TargetingStartPayload | null>(null);
  // Live cursor grid position while AoE targeting (point-placement + cone/line rotation)
  const aoeMouseRef = useRef<{ gx: number; gy: number } | null>(null);
  const [aoeTick, setAoeTick] = useState(0);
  // Hit-chance readout while hovering an enemy token during single-target attack targeting
  const [hoverHitChance, setHoverHitChance] = useState<{ percent: number; cover?: CoverDegree; x: number; y: number } | null>(null);
  // The server's odds for the hovered enemy (combat:attack:preview), asked once per enemy entered; hoverAt is where the readout sits.
  const previewRef = useRef<AttackPreview | null>(null);
  const previewAskedRef = useRef<string | null>(null);
  const hoverAtRef = useRef<{ targetId: string; x: number; y: number } | null>(null);
  const chanceAt = (p: AttackPreview, x: number, y: number) =>
    ({ percent: p.cover === 'total' ? 0 : hitChancePercent(p.bonus, p.ac, p.mode), ...(p.cover !== 'none' ? { cover: p.cover } : {}), x, y });
  const clearHitChance = () => {
    previewAskedRef.current = null;
    hoverAtRef.current = null;
    if (hoverHitChance) setHoverHitChance(null);
  };
  useEffect(() => on('vtt:combat:preview:result', ({ preview }) => {
    previewRef.current = preview;
    const at = hoverAtRef.current;
    if (preview && at?.targetId === preview.targetId) setHoverHitChance(chanceAt(preview, at.x, at.y));
  }), []);
  /** A part menu row's hit chance, once the hovered enemy's preview is in. */
  const partChance = (enemyId: string, name: string) => {
    const p = previewRef.current;
    const ac = p?.targetId !== enemyId ? undefined : name === 'body' ? p.ac : Object.entries(p.parts).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
    return p && ac !== undefined ? `${p.cover === 'total' ? 0 : hitChancePercent(p.bonus, ac, p.mode)}%` : undefined;
  };
  // Discrete multi-target casts (Magic Missile's darts, Bless/Aid's "up to three creatures") —
  // accumulates one id per click until spellTargetCount's max is reached, then fires.
  const multiTargetsRef = useRef<string[]>([]);
  const [multiTargetsPicked, setMultiTargetsPicked] = useState(0);
  // Screen-space cursor position, tracked only while multi-targeting, so the "Targeting X/Y"
  // label can follow the mouse instead of sitting fixed at the top of the screen.
  const [multiTargetCursor, setMultiTargetCursor] = useState<{ x: number; y: number } | null>(null);
  // Right-clicking an enemy while aiming an attack opens its body parts (combat/bodyParts.ts) at the cursor; picking one strikes it.
  const [partMenu, setPartMenu] = useState<{ x: number; y: number; enemy: EnemyStatBlock; parts: string[] } | null>(null);
  const [partHover, setPartHover] = useState<string | null>(null);
  // Nameplate reveal — set to the hovered token's key ("player name" or enemy id); null = no nameplate shown
  const [hoveredTokenKey, setHoveredTokenKey] = useState<string | null>(null);

  // Turn state — true when no combat active (free movement) or when it's this player's turn
  const isMyTurnRef = useRef(true);
  useEffect(() => on('vtt:combat:state', ({ active }) => { if (!active) isMyTurnRef.current = true; }), []);
  useEffect(() => on('vtt:combat:turn', ({ actorName }) => { isMyTurnRef.current = actorName === playerRef.current; }), []);
  // Whose turn it is — drives the yellow glow under that token (drawTurnGlow), redrawn ~25/s while combat runs so it pulses.
  const [turnActor, setTurnActor] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => on('vtt:combat:turn', ({ actorId, actorName }) => setTurnActor({ id: actorId, name: actorName })), []);
  useEffect(() => on('vtt:combat:state', ({ active }) => { if (!active) setTurnActor(null); }), []);
  useEffect(() => {
    if (!turnActor) return;
    const id = setInterval(scheduleDraw, 40);
    return () => clearInterval(id);
  }, [turnActor]);

  // One redraw when the last in-flight image lands, not one per image — a burst of portraits
  // arriving together would otherwise each force their own full drawScene.
  function settleAsset() {
    pendingAssetsRef.current--;
    if (pendingAssetsRef.current === 0) setTokenCacheVer(v => v + 1);
  }

  useEffect(() => {
    if (!tokenUrls) return;
    const wanted = Object.entries(tokenUrls).filter(([name]) => !tokenImgCache.current[name]);
    if (!wanted.length) return;
    pendingAssetsRef.current += wanted.length;
    wanted.forEach(([name, url]) => {
      const img = new Image();
      img.onload = () => { tokenImgCache.current[name] = img; settleAsset(); };
      img.onerror = settleAsset;
      img.src = url;
    });
  }, [tokenUrls]);

  useEffect(() => {
    // Same cache/keying for both sources — an exploration-mode creature marker (dungeon.entities)
    // and its combat token (encounter) share the same portraitSrc URL, so whichever loads first
    // covers both.
    const explorationUrls = (dungeon?.entities ?? [])
      .filter(e => e.type === 'creature')
      .map(e => e.statBlock?.portraitSrc);
    const urls = [...new Set([...(encounter ?? []).map(e => e.portraitSrc), ...explorationUrls].filter((u): u is string => !!u))]
      .filter(url => !enemyImgCache.current[url]);
    if (!urls.length) return;
    pendingAssetsRef.current += urls.length;
    urls.forEach(url => {
      const img = new Image();
      img.onload = () => { enemyImgCache.current[url] = img; settleAsset(); };
      img.onerror = settleAsset; // no portrait yet (fire-and-forget hasn't finished) — drawToken's img-less branch covers this
      img.src = `${API}${url}`;
    });
  }, [encounter, dungeon?.entities]);

  useEffect(() => {
    // Decorative props only — Tenser's Floating Disk also uses type 'object' but always sets
    // followsId and never has a spriteSrc, so it's naturally excluded by the filter below.
    const urls = [...new Set((dungeon?.entities ?? []).map(e => e.spriteSrc).filter((u): u is string => !!u))]
      .filter(url => !propImgCache.current[url]);
    if (!urls.length) return;
    pendingAssetsRef.current += urls.length;
    urls.forEach(url => {
      const img = new Image();
      img.onload = () => { propImgCache.current[url] = img; settleAsset(); };
      img.onerror = settleAsset; // no sprite yet (fire-and-forget hasn't finished) — drawScene's img-less fallback covers this
      // Cross-origin (the API is on its own port), so without this the canvas can't read the sprite's
      // pixels and spriteBounds can't trim it to its visible content. The API's global cors() already
      // sends the header this needs.
      img.crossOrigin = 'anonymous';
      img.src = `${API}${url}`;
    });
  }, [dungeon?.entities]);

  // Tells the loading overlays (GamePage, EncounterLoadingOverlay) when the map they're covering is
  // fully loaded and drawn. Declared after the three loaders above, so by the time it runs they
  // have already counted whatever the new scene brought with it.
  useSceneReady(dungeon, pendingAssetsRef);

  // Subscribe to targeting events (registered once)
  useEffect(() => {
    const u1 = on('vtt:targeting:start', payload => {
      targetingRef.current = payload;
      aoeMouseRef.current = null;
      multiTargetsRef.current = [];
      setMultiTargetsPicked(0);
      setMultiTargetCursor(null);
      setTargeting(payload);
    });
    const u2 = on('vtt:targeting:cancel', () => {
      setPartMenu(null);
      targetingRef.current = null;
      aoeMouseRef.current = null;
      multiTargetsRef.current = [];
      setMultiTargetsPicked(0);
      setMultiTargetCursor(null);
      setTargeting(null);
      setHoverHitChance(null);
      setHoveredTokenKey(null);
      if (ref.current) ref.current.style.cursor = 'default';
    });
    const u3 = on('vtt:combat:attack', () => {
      setPartMenu(null);
      targetingRef.current = null;
      aoeMouseRef.current = null;
      setTargeting(null);
      setHoverHitChance(null);
    });
    const u4 = on('vtt:combat:spell:attack', () => {
      setPartMenu(null);
      targetingRef.current = null;
      aoeMouseRef.current = null;
      setTargeting(null);
      setHoverHitChance(null);
    });
    // Ability targeting (Lay on Hands, Bardic Inspiration, ...) resolves via
    // vtt:combat:ability:use rather than an attack/spell event — same grid-highlight clear.
    const u6 = on('vtt:combat:ability:use', () => {
      targetingRef.current = null;
      aoeMouseRef.current = null;
      setTargeting(null);
      setHoverHitChance(null);
      setHoveredTokenKey(null);
    });
    const u5 = on('vtt:combat:spell:cast', () => {
      targetingRef.current = null;
      aoeMouseRef.current = null;
      multiTargetsRef.current = [];
      setMultiTargetsPicked(0);
      setMultiTargetCursor(null);
      setTargeting(null);
      setHoverHitChance(null);
    });
    // A healing item given or drunk (the item targeting below) — same clear.
    const u7 = on('vtt:consumable:used', () => {
      targetingRef.current = null;
      setTargeting(null);
      setHoveredTokenKey(null);
    });
    return () => { u1(); u2(); u3(); u4(); u5(); u6(); u7(); };
  }, []);

  // DevModal (lighting + perf overlay toggles) forces a redraw after flipping a module-level flag
  // the draw effect's dependency array can't see. scheduleDraw (below) coalesces it into the
  // once-per-frame draw like everything else.
  useEffect(() => on('vtt:dev:redraw', scheduleDraw), []);

  // Torch flicker — each draw samples the flicker curve once, so without a periodic nudge it'd only
  // move when something else changes the scene. 8/s is plenty for a "breathing" pulse and far
  // cheaper than riding the 60fps combat-effect rAF loop (useCombatEffects' animTick) just for
  // this. Off in a fully lit dungeon: lighting.ts draws no darkness there, so there's no flicker to
  // see and every tick would be a wasted full redraw.
  const illumination = dungeon ? darkestIllumination(dungeon) : 1;
  useEffect(() => {
    if (!lightSources?.length || illumination >= 1) return;
    const id = setInterval(scheduleDraw, 120);
    return () => clearInterval(id);
  }, [lightSources, illumination]);

  // A left click anywhere off the part menu closes it (on the canvas, handleMouseDown swallows that click too).
  useEffect(() => {
    if (!partMenu) return;
    const close = (e: MouseEvent) => { if (e.button === 0 && !(e.target as Element).closest('.part-menu')) setPartMenu(null); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [partMenu]);

  // Esc cancels active targeting (registered once) — the only window-level listener that isn't a
  // camera/drag concern, so it stays here rather than in useCanvasPointerControls.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { movingIllusionRef.current = null; setPartMenu(null); }
      if (e.key === 'Escape' && targetingRef.current) {
        targetingRef.current = null;
        setTargeting(null);
        dispatch('vtt:targeting:cancel', {});
        if (ref.current) ref.current.style.cursor = 'default';
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Draw — coalesced to at most one actual drawScene() per animation frame. Combat bursts fire
  // several independent state changes in quick succession (attack result, damage dealt, HP
  // update, concentration...), each its own React commit; without this, each one triggers its own
  // full redraw on top of the animTick RAF loop already running, so attempted draws pile up faster
  // than the browser can flush them — that's what shows up as a *dropped* draws/s number despite
  // (or because of) more draws being attempted, not fewer. Only the latest params matter each
  // frame, so every skipped intermediate call is free to discard.
  const drawRafPendingRef = useRef(false);
  const latestDrawParamsRef = useRef<DrawSceneParams | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width !== canvas.offsetWidth)  canvas.width  = canvas.offsetWidth;
    if (canvas.height !== canvas.offsetHeight) canvas.height = canvas.offsetHeight;

    const drag = dragRef.current;
    const dragCellSz = CELL * dungeonZoomRef.current;
    noteDrag(drag && { id: drag.id, gx: (drag.x - dungeonPanRef.current.x) / dragCellSz - 0.5, gy: (drag.y - dungeonPanRef.current.y) / dragCellSz - 0.5 });

    latestDrawParamsRef.current = {
      showBattleMap, dungeon, encounter, hoveredTokenKey, tokenPositions, drawPos, player, characterId, movementRemaining,
      targeting, connected, deadPlayerNames, downPlayerNames, concentrating, marks, raging, invisible, deadCreatureIds,
      companions, visiblePolygon, litCells, lightSources, senses, elevations, visibleCells,
      hoverHitChance, multiTargetCursor, multiTargetsPicked,
      floorVariantRef, dungeonZoomRef, dungeonPanRef, dragRef, reachableRef, combatReachableRef, groundCacheRef, aoeMouseRef,
      tokenImgCache, enemyImgCache, propImgCache, flashEffectsRef, tokenEffectsRef, floatEffectsRef, swingEffectsRef, turnActor,
    };

    scheduleDraw();
  }, [player, connected, showBattleMap, encounter, tokenCacheVer, tokenPositions, dragTick, targeting, movementRemaining, downPlayerNames, deadPlayerNames, animTick, dungeon, sizeTick, aoeTick, visibleCells, visiblePolygon, senses, hoverHitChance, hoveredTokenKey, multiTargetsPicked, multiTargetCursor, concentrating, marks, raging, invisible, turnActor]);

  function scheduleDraw() {
    if (drawRafPendingRef.current) return;
    drawRafPendingRef.current = true;
    requestAnimationFrame(() => {
      drawRafPendingRef.current = false;
      const c = ref.current;
      const params = latestDrawParamsRef.current;
      if (!c || !params) return;
      const cx = c.getContext('2d');
      if (cx) drawScene(c, cx, params);
      const f = floatRef.current;
      const fx = f?.getContext('2d');
      if (!f || !fx) return;
      if (f.width !== f.offsetWidth) f.width = f.offsetWidth;
      if (f.height !== f.offsetHeight) f.height = f.offsetHeight;
      fx.clearRect(0, 0, f.width, f.height);
      const rect = c.getBoundingClientRect();
      if (params.showBattleMap) drawFloats(fx, params, rect.left, rect.top);
    });
  }

  /** Cells this targeting reaches — a weapon's long range, an ability's 60 ft, an item handed over at 5 ft, else the spell's range. */
  function reachCells(t: TargetingStartPayload): number {
    const range = t.kind === 'weapon' ? t.weapon.range : t.kind === 'ability' ? 60 : t.kind === 'item' ? 5 : spellRangeFeet(t.spell, t.casterLevel);
    const extendedRange = t.kind === 'weapon' ? t.weapon.extendedRange : undefined;
    return Math.floor((extendedRange || range) / 5);
  }

  /** The living, visible enemy token under board point (mx, my) within `maxRangeCells` of the player. */
  function enemyAt(mx: number, my: number, maxRangeCells: number): EnemyStatBlock | undefined {
    const playerPos = tokenPositions?.[player];
    const cellSz = CELL * dungeonZoomRef.current;
    if (!playerPos) return undefined;
    return encounter?.find(enemy => {
      const epos = tokenPositions?.[enemy.id];
      if (deadCreatureIds?.has(enemy.id) || invisible[enemy.id] || !epos) return false;
      if (cellsTo(playerPos, epos, enemy.size) > maxRangeCells) return false;
      const c = tokenCentre(epos, enemy.size, cellSz);
      return Math.hypot(mx - c.x, my - c.y) <= TOKEN_R * sizeCells(enemy.size);
    });
  }

  /** The party token under board point (mx, my) within `maxRangeCells` of the player — your own only with `includeSelf`. */
  function allyAt(mx: number, my: number, maxRangeCells: number, includeSelf: boolean): string | undefined {
    const playerPos = tokenPositions?.[player];
    const cellSz = CELL * dungeonZoomRef.current;
    if (!playerPos) return undefined;
    return connected.find(name => {
      if (name === player ? !includeSelf : invisible[name]) return false;
      const at = tokenPositions?.[name];
      if (!at || Math.max(Math.abs(at.gx - playerPos.gx), Math.abs(at.gy - playerPos.gy)) > maxRangeCells) return false;
      return Math.hypot(mx - (at.gx * cellSz + cellSz / 2), my - (at.gy * cellSz + cellSz / 2)) <= TOKEN_R;
    });
  }

  /** A weapon attack, or a single-target attack-roll spell — the targetings that can aim at a part. */
  function aimsAtParts(t: TargetingStartPayload | null): t is Extract<TargetingStartPayload, { kind: 'weapon' | 'spell' }> {
    if (t?.kind === 'weapon') return !t.viaFamiliar && (!t.unarmedMode || t.unarmedMode === 'damage');
    return t?.kind === 'spell' && t.spell.combat?.resolution === 'attack' && !t.spell.combat.area
      && spellTargetCount(t.spell, t.slotLevel ?? t.spell.level, t.casterLevel).max === 1;
  }

  /** Attack `enemy` with the aimed weapon or spell — at `targetPart`, or the body (the server then picks a part on a hit). */
  function attackEnemy(t: Extract<TargetingStartPayload, { kind: 'weapon' | 'spell' }>, enemy: EnemyStatBlock, targetPart?: string) {
    const part = targetPart ? { targetPart } : {};
    if (t.kind === 'spell') {
      dispatch('vtt:combat:spell:attack', { casterName: player, casterId: t.casterId, targetIds: [enemy.id], spell: t.spell, slotLevel: t.slotLevel ?? t.spell.level, chosenDamageType: t.chosenDamageType, ...part });
      return;
    }
    dispatch('vtt:combat:attack', { attackerName: player, attackerId: characterId, targetId: enemy.id, targetName: enemy.name, weapon: t.weapon, actionType: t.actionType === 'bonusAction' ? 'bonusAction' : 'action', ...(t.bonusSpell ? { bonusSpell: t.bonusSpell } : {}), ...(t.bonusSpellDamageType ? { bonusSpellDamageType: t.bonusSpellDamageType } : {}), ...(t.bonusSpellSlotLevel ? { bonusSpellSlotLevel: t.bonusSpellSlotLevel } : {}), ...(t.isOffhand ? { isOffhand: true } : {}), ...(t.useInspiration ? { useInspiration: true } : {}), ...(t.unarmedMode ? { unarmedMode: t.unarmedMode } : {}), ...(t.cleave ? { cleave: true } : {}), ...part });
  }

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!showBattleMap) return;
    presence.press(e);
    const act = pressAction(e);
    if (!act) return;
    if (e.button !== 0) { act(); return; }
    // A left click acts on release, so a hold that turns into a ping never also attacks, casts or opens a door.
    window.addEventListener('pointerup', () => { if (!presence.pingedRef.current) act(); }, { once: true });
  }

  /**
   * What a press on the board does. Panning, the part menu and token drags start straight away; anything else
   * (attack, cast, door, stairs, cancel targeting...) comes back as the action to run once the click completes.
   */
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
        });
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
          dispatch('vtt:combat:illusion:move', { illusionId: movingIllusion, gx: Math.floor(mx / hdCellSz), gy: Math.floor(my / hdCellSz) });
          movingIllusionRef.current = null;
        };
      }
      const ownImage = dungeon.entities.find(en => en.placedBy === player && en.illusion?.moveRangeFt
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
              if (epos && creatureInArea(area, origin.originGx, origin.originGy, origin.dirGx, origin.dirGy, epos, enemy.size, origin.isSelf)) targetIds.push(enemy.id);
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
          return () => dispatch('vtt:combat:spell:cast', { casterName: player, casterId: targetingNow.casterId, spell: targetingNow.spell, slotLevel: targetingNow.slotLevel ?? targetingNow.spell.level, targetIds, chosenDamageType: targetingNow.chosenDamageType, chosenCommand: targetingNow.chosenCommand, chosenSkill: targetingNow.chosenSkill, chosenAbility: targetingNow.chosenAbility, chosenMode: targetingNow.chosenMode, ...trapCell, aimGx: origin.dirGx, aimGy: origin.dirGy });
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
          const slotLevel = targetingNow.slotLevel ?? targetingNow.spell.level;
          const { max } = spellTargetCount(targetingNow.spell, slotLevel, targetingNow.casterLevel);
          multiTargetsRef.current = [...multiTargetsRef.current, targetId];
          if (multiTargetsRef.current.length < max) {
            setMultiTargetsPicked(multiTargetsRef.current.length);
            return true;
          }
          const targetIds = multiTargetsRef.current;
          multiTargetsRef.current = [];
          setMultiTargetsPicked(0);
          if (targetingNow.spell.combat?.resolution === 'attack') {
            dispatch('vtt:combat:spell:attack', { casterName: player, casterId: targetingNow.casterId, targetIds, spell: targetingNow.spell, slotLevel, chosenDamageType: targetingNow.chosenDamageType });
          } else {
            dispatch('vtt:combat:spell:cast', { casterName: player, casterId: targetingNow.casterId, spell: targetingNow.spell, slotLevel, targetIds, chosenDamageType: targetingNow.chosenDamageType, chosenCommand: targetingNow.chosenCommand, chosenSkill: targetingNow.chosenSkill, chosenAbility: targetingNow.chosenAbility, chosenMode: targetingNow.chosenMode });
          }
          return true;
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
            if (picked) dispatch('vtt:combat:illusion:investigate', { targetId: picked.id, investigatorId: targetingNow.casterId });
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
                    dispatch('vtt:combat:ability:use', { casterId: targetingNow.casterId, casterName: player, abilityKey: targetingNow.abilityKey, targetId: name, ...(targetingNow.chosenAmount !== undefined ? { chosenAmount: targetingNow.chosenAmount } : {}), ...(targetingNow.cureCondition ? { cureCondition: true } : {}) });
                  } else {
                    tryCastOnTarget(name);
                  }
                };
              }
            }
          }
        }
        // Clicked empty — cancel targeting
        e.preventDefault();
        return () => dispatch('vtt:targeting:cancel', {});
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

  function handleDoubleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!tokenPositions) return;
    const pos = tokenPositions[player];
    if (!pos) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const panX = dungeonPanRef.current.x;
    const panY = dungeonPanRef.current.y;
    const dcCellSz = CELL * dungeonZoomRef.current;
    const mx = e.clientX - rect.left - panX;
    const my = e.clientY - rect.top - panY;
    const cx = pos.gx * dcCellSz + dcCellSz / 2;
    const cy = pos.gy * dcCellSz + dcCellSz / 2;
    if (Math.hypot(mx - cx, my - cy) <= TOKEN_R) {
      dispatch('vtt:sheet:opened', { characterId });
    }
  }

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
          if (!epos || cellsTo(playerPos, epos, enemy.size) > maxRangeCells) continue;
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
                  ? { kind: 'weapon', targetId: enemy.id, weapon: t.weapon, ...(t.bonusSpell ? { bonusSpell: t.bonusSpell } : {}), ...(t.useInspiration ? { useInspiration: true } : {}) }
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

  return (
    <>
    <canvas
      ref={ref}
      className={showBattleMap ? 'canvas' : 'canvas canvas--inactive'}
      /* Which map is on screen ('world' when there's none) — the one externally visible signal that
         a map swap actually reached the canvas, so a smoke test can catch a dropped update. */
      data-map-id={dungeon?.id ?? 'world'}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseLeave={presence.leave}
      onDoubleClick={handleDoubleClick}
      onAuxClick={e => e.preventDefault()}
      onContextMenu={e => { if (showBattleMap) e.preventDefault(); }}
    />
    <canvas ref={envRef} className="env-vfx-overlay" />
    <canvas ref={floatRef} className="float-overlay" />
    <canvas ref={presence.layerRef} className="float-overlay" />
    {partMenu && (
      // Positioned through the DOM, not a style prop: it sits at the cursor that opened it.
      <div className="part-menu" role="menu" aria-label={`${partMenu.enemy.name}'s body parts`}
        ref={el => el?.style.setProperty('translate', `${partMenu.x}px ${partMenu.y}px`)}>
        <div className="part-menu-title">{partMenu.enemy.name}</div>
        {partMenu.parts.map(name => (
          <ContextMenuItem key={name} label={name} description={partChance(partMenu.enemy.id, name)} active={partHover === name} onHover={() => setPartHover(name)}
            onSelect={() => { const t = targetingRef.current; setPartMenu(null); if (aimsAtParts(t)) attackEnemy(t, partMenu.enemy, name === 'body' ? undefined : name); }} />
        ))}
      </div>
    )}
    </>
  );
}
