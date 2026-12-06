import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Player, EnemyStatBlock, Dungeon, Character, TurnOrderEntry, HouseRules, AttackPreview, EnvironmentVfx } from 'shared';
import type { CoverDegree } from 'shared';
import { spellRangeFeet, spellTargetCount, darkestIllumination } from 'shared';
import { cellsTo, sizeCells, tokenCentre } from './canvas/tokenSpace.ts';
import { dispatch, on } from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { CELL, TOKEN_R} from './canvas/constants.ts';
import { ContextMenuItem } from './components/ContextMenuItem/ContextMenuItem.tsx';
import { hitChancePercent } from './canvas/combatMath.ts';
import { useMapPresence } from './canvas/remoteCursors.ts';
import { useVision } from './canvas/useVision.ts';
import { useCombatEffects } from './canvas/useCombatEffects.ts';
import type { CombatSfxPlayer } from './canvas/sfx/useCombatSfx.ts';
import { useVfx } from './canvas/vfx/useVfx.ts';
import { useEnvironmentVfx } from './canvas/environmentVfx.ts';
import { useCanvasPointerControls } from './canvas/useCanvasPointerControls.ts';
import { useTokenLerp } from './canvas/useTokenLerp.ts';
import { drawFloats, drawScene, type DrawSceneParams } from './canvas/drawScene.ts';
import { useSceneReady } from './canvas/useSceneReady.ts';
import type { GroundCache } from './canvas/groundCache.ts';
import { makeHandleMouseMove } from './canvasMouseMove.ts';
import { makePressAction, type GmPress } from './canvasPress.ts';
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
  playCombatCue: RefObject<CombatSfxPlayer>;
  /** The GM's seat (coGm/GmMap.tsx): no fog (pass no player), drag the waiting creature, click to pick a token. */
  gm?: GmPress;
}

export default function Canvas({ player, characterId, character, connected, showBattleMap, encounter, companions = [], elevations = {}, tokenUrls, tokenPositions, movementRemaining = 0, moveCostMultiplier = 1, deadCreatureIds, downPlayerNames, deadPlayerNames, dungeon, weather = NO_WEATHER, speed = 30, sessionActive = true, vfx = 'basic', dice3d = false, playCombatCue, gm }: Props) {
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
  // Aloft (flying), the ground's Difficult Terrain costs nothing extra.
  const aloftRef = useRef(false);
  useEffect(() => { aloftRef.current = (elevations[characterId] ?? 0) > 0; }, [elevations, characterId]);
  useEffect(() => { dungeonRef.current = dungeon; },              [dungeon]);
  useEffect(() => { showBattleMapRef.current = showBattleMap; },  [showBattleMap]);
  useEffect(() => { visibleCellsRef.current = visibleCells; },    [visibleCells]);

  const {
    dungeonPanRef, dungeonZoomRef, isPanningRef, panStartRef, dragRef, dragOffset, reachableRef, dragTick, sizeTick, armStairsRecenter,
  } = useCanvasPointerControls(ref, player, tokenPositions, dungeon, playerRef, tokenPositionsRef, movementRef, dungeonRef, showBattleMapRef, visibleCellsRef, moveCostRef, aloftRef);
  // Before the draw effect below: a drop's commit reads the drag point that effect noted on the last move.
  // A token's glide waits out any attack swing it's in (filled below, once useCombatEffects has the swings).
  const swingHoldRef = useRef<(id: string) => number>(() => 0);
  const { drawPos, noteDrag, movingUntil } = useTokenLerp(tokenPositions, dungeon, () => scheduleDraw(), swingHoldRef);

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

  // The GM's arena editor draws its preview with the map's camera (coGm/ArenaPreview.tsx).
  if (gm?.cameraRef) {
    gm.cameraRef.current = {
      toScreen: p => {
        const rect = ref.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const cellSz = CELL * dungeonZoomRef.current;
        return { x: p.x * cellSz + dungeonPanRef.current.x + rect.left, y: p.y * cellSz + dungeonPanRef.current.y + rect.top };
      },
      cellPx: () => CELL * dungeonZoomRef.current,
    };
  }

  // The WebGL overlay pins effects to the map: the canvas's own page offset + its pan, at its zoom.
  const { vfxRef, diceRef } = useVfx(vfx, dice3d, () => {
    const rect = ref.current?.getBoundingClientRect();
    return { panX: (rect?.left ?? 0) + dungeonPanRef.current.x, panY: (rect?.top ?? 0) + dungeonPanRef.current.y, zoom: dungeonZoomRef.current };
  });

  // Room weather (rain, fog): its own canvas above the map, animated only while a room with some is in sight.
  const envRef = useRef<HTMLCanvasElement>(null);
  useEnvironmentVfx(envRef, ref, dungeon?.rooms, weather, dungeon?.cells, visiblePolygon, dungeonPanRef, dungeonZoomRef, !!showBattleMap && !!dungeon);

  const {
    floatEffectsRef, flashEffectsRef, tokenEffectsRef, swingEffectsRef, grapplesRef, holdUntil, concentrating, marks, raging, werewolf, invisible, animTick,
  } = useCombatEffects(tokenPositionsRef, vfxRef, diceRef, isEnemyRef, movingUntil, encounter, playCombatCue);
  swingHoldRef.current = holdUntil;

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
      targeting, connected, deadPlayerNames, downPlayerNames, concentrating, marks, raging, werewolf, invisible, deadCreatureIds,
      companions, visiblePolygon, litCells, lightSources, senses, elevations, visibleCells,
      hoverHitChance, multiTargetCursor, multiTargetsPicked,
      floorVariantRef, dungeonZoomRef, dungeonPanRef, dragRef, reachableRef, combatReachableRef, groundCacheRef, aoeMouseRef,
      tokenImgCache, enemyImgCache, propImgCache, flashEffectsRef, tokenEffectsRef, floatEffectsRef, swingEffectsRef, grapplesRef, turnActor,
    };

    scheduleDraw();
  }, [player, connected, showBattleMap, encounter, tokenCacheVer, tokenPositions, dragTick, targeting, movementRemaining, downPlayerNames, deadPlayerNames, animTick, dungeon, sizeTick, aoeTick, visibleCells, visiblePolygon, senses, hoverHitChance, hoveredTokenKey, multiTargetsPicked, multiTargetCursor, concentrating, marks, raging, werewolf, invisible, turnActor]);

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
      if (cellsTo(playerPos, epos, enemy.size, elevations[characterId] ?? 0, elevations[enemy.id] ?? 0) > maxRangeCells) return false;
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
      dispatch('vtt:combat:spell:attack', { casterName: player, casterId: t.casterId, targetIds: [enemy.id], spell: t.spell, slotLevel: t.slotLevel ?? t.spell.level, chosenDamageType: t.chosenDamageType, ...(t.scrollId ? { scrollId: t.scrollId } : {}), ...(t.itemCast ? { itemCast: t.itemCast } : {}), ...(t.metamagic ? { metamagic: t.metamagic } : {}), ...part });
      return;
    }
    dispatch('vtt:combat:attack', { attackerName: player, attackerId: characterId, targetId: enemy.id, targetName: enemy.name, weapon: t.weapon, actionType: t.actionType === 'bonusAction' ? 'bonusAction' : 'action', ...(t.bonusSpell ? { bonusSpell: t.bonusSpell } : {}), ...(t.bonusSpellDamageType ? { bonusSpellDamageType: t.bonusSpellDamageType } : {}), ...(t.bonusSpellSlotLevel ? { bonusSpellSlotLevel: t.bonusSpellSlotLevel } : {}), ...(t.isOffhand ? { isOffhand: true } : {}), ...(t.unarmedMode ? { unarmedMode: t.unarmedMode } : {}), ...(t.cleave ? { cleave: true } : {}), ...(t.flurry ? { flurry: true } : {}), ...(t.ammoId ? { ammoId: t.ammoId } : {}), ...part });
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
  const pressAction = makePressAction({ elevations, partMenu, targetingRef, sessionActive, encounter, isMyTurnRef, aimsAtParts, enemyAt, dungeonPanRef, reachCells, setPartMenu, setPartHover, isPanningRef, panStartRef, dungeon, tokenPositions, dungeonZoomRef, allyAt, player, aoeMouseRef, movingIllusionRef, characterId, armStairsRecenter, connected, multiTargetsRef, setMultiTargetsPicked, deadCreatureIds, invisible, attackEnemy, reachableRef, speed, visibleCells, combatReachableRef, movementRemaining, moveCostMultiplier, dragRef, dragOffset, companions, gm });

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

  const handleMouseMove = makeHandleMouseMove({ elevations, characterId, presence, dragRef, dungeon, encounter, targetingRef, showBattleMap, tokenPositions, dungeonPanRef, dungeonZoomRef, player, setMultiTargetCursor, aoeMouseRef, setAoeTick, clearHitChance, allyAt, reachCells, hoveredTokenKey, setHoveredTokenKey, deadCreatureIds, invisible, hoverAtRef, previewAskedRef, previewRef, setHoverHitChance, chanceAt, visibleCells, connected, companions });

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
