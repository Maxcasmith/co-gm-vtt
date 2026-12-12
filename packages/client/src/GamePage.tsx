import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Character, Player, EnemyStatBlock, Dungeon, Quest, QuestlineSummary, TurnOrderEntry, StoryboardQueuePayload, HouseRules, Goal, PartyGroups, CurrencyDenomination, Hex, LocationDetail, NotePayload, PlayerWorldMap, RoutePreview, TownState, StoryEnding, AttackPreview, CalendarStart, SpellAcEffect, CampaignGenre, GenreTone, GroupColor } from 'shared';
import { GROUP_COLORS, formatPrice, HIT_DICE, DEFAULT_HOUSE_RULES, trackOf, activeSplit, dragCostMultiplier, grapplerOf, formatWorldTime, formatCalendarDate, formatClockTime, MARCH_STEP_MS, heatAt, skyAt, skyWith, speedFt, trackTown, findRoomAt, inRoom, RESOLVE_MAX } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { clearLogin, readLogin } from './login.ts';
import type { Login } from './login.ts';
import Canvas from './Canvas.tsx';
import { useCombatSfx } from './canvas/sfx/useCombatSfx.ts';
import EncounterLoadingOverlay from './EncounterLoadingOverlay.tsx';
import DungeonLoadingOverlay from './DungeonLoadingOverlay.tsx';
import StageTransition from './StageTransition.tsx';
import StoryboardOverlay from './StoryboardOverlay.tsx';
import IntroCurtain from './IntroCurtain.tsx';
import { setSessionRunning, useSessionOwner } from './sessionControl.ts';
import { useAppMeta } from './AppMetaContext.tsx';
import PartyMemberOverlay from './PartyMemberOverlay.tsx';
import CommandPalette, { type PaletteItem } from './CommandPalette.tsx';
import CharacterSheetOverlay from './CharacterSheetOverlay.tsx';
import JournalOverlay from './JournalOverlay.tsx';
import PartyOverlay from './PartyOverlay.tsx';
import { allyPortrait, useAllies } from './allies.tsx';
import ItemNotifications from './ItemNotifications.tsx';
import QuestLog from './QuestLog.tsx';
import CodexOverlay from './CodexOverlay.tsx';
import CombatLogOverlay from './CombatLogOverlay.tsx';
import CombatLogWidget from './CombatLogWidget.tsx';
import NotesOverlay from './NotesOverlay.tsx';
import ChatWidget from './ChatWidget.tsx';
import ShortcutsOverlay from './ShortcutsOverlay.tsx';
import { DiscordBotOverlay } from './DiscordBotPanel.tsx';
import HudShortcuts from './HudShortcuts.tsx';
import CalendarOverlay from './CalendarOverlay.tsx';
import DevModal, { weatherSky, type DevView } from './DevModal.tsx';
import RestModal from './RestModal.tsx';
import DowntimeOverlay from './DowntimeOverlay.tsx';
import CraftingOverlay from './crafting/CraftingOverlay.tsx';
import { RestChoicesOverlay } from './RestChoicesOverlay.tsx';
import PollModal from './polls/PollModal.tsx';
import SceneOffer from './scenes/SceneOffer.tsx';
import TradePicker from './trade/TradePicker.tsx';
import TradeModal from './trade/TradeModal.tsx';
import CombatDock from './CombatDock.tsx';
import FatalityMeter from './FatalityMeter.tsx';
import type { CombatCinematicPayload } from './events.ts';
import PartyHud from './PartyHud.tsx';
import PartyGroupsModal from './PartyGroupsModal.tsx';
import ShopOverlay from './shop/ShopOverlay.tsx';
import MissiveBoardOverlay from './missives/MissiveBoardOverlay.tsx';
import TurnOrderBar from './TurnOrderBar.tsx';
import VictoryScreen from './VictoryScreen.tsx';
import TestBattleOverlay from './TestBattleOverlay.tsx';
import { isTestBattleRun, leaveTestBattle } from './testBattle.ts';
import DefeatScreen from './DefeatScreen.tsx';
import CongratsScreen from './CongratsScreen.tsx';
import ReactionPrompt from './ReactionPrompt.tsx';
import StudySidebar from './StudySidebar.tsx';
import AlertSwapSidebar from './AlertSwapSidebar.tsx';
import WorldMapCanvas from './worldMap/WorldMapCanvas.tsx';
import VoyageDock from './worldMap/VoyageDock.tsx';
import PlaceTitleCard from './worldMap/PlaceTitleCard.tsx';
import TownMapCanvas from './townMap/TownMapCanvas.tsx';
import { createHexInfo } from './worldMap/drawWorldMap.ts';
import { dispatch, on } from './events.ts';
import { initNarration, narrate, setGameNarrator, voiceFor } from './narration.ts';
import { loadRuntimeTilesets } from './dungeonThemes.ts';
import './app.css';
import { useGameSocket } from './useGameSocket.ts';
import { OutOfCreditsModal } from './credits/OutOfCreditsModal.tsx';
import { useCreditBalance } from './credits/useCreditBalance.ts';
import { useGameShortcuts } from './useGameShortcuts.ts';
import JukeboxOverlay from './JukeboxOverlay.tsx';

export const API = `http://${window.location.hostname}:3001`;

/** No login, or the server refused it (token replaced by a newer login, character gone) — back to the lobby to log in. */
export function signOutToLobby(campaignId: string): void {
  clearLogin(campaignId);
  window.location.href = `/${campaignId}/lobby`;
}

// ── game canvas once authenticated ───────────────────────────────────────────


function GameCanvas({ character, login, onCharacterUpdate }: { character: Character; login: Login; onCharacterUpdate: (c: Character) => void }) {
  const [connected, setConnected] = useState<Player[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteOpens, setPaletteOpens] = useState(() => {
    try { return Number(sessionStorage.getItem('vtt-palette-opens')) || 0; } catch { return 0; }
  });
  useEffect(() => { try { sessionStorage.setItem('vtt-palette-opens', String(paletteOpens)); } catch { /* storage blocked */ } }, [paletteOpens]);
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalVariant, setJournalVariant] = useState<'full' | 'side'>('side');
  const [combatLogOpen, setCombatLogOpen] = useState(false);
  const [partyOpen, setPartyOpen] = useState(false);
  const [combatLogWidgetOpen, setCombatLogWidgetOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [discordOpen, setDiscordOpen] = useState(false);
  const [hudSettingsOpen, setHudSettingsOpen] = useState(false);
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null); // place panels portal into the right HUD rail
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [devModalOpen, setDevModalOpen] = useState(false);
  // DEBUG_MODE (server env) gates the dev tools; it's also the default for the combat log's plain-text lines.
  const [debugMode, setDebugMode] = useState(false);
  const [combatLogText, setCombatLogText] = useState(false);
  const [forceEvents, setForceEvents] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [storyboardQueue, setStoryboardQueue] = useState<StoryboardQueuePayload | null>(null);
  const [firstSession, setFirstSession] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [curtainUp, setCurtainUp] = useState(false);
  const [combatActive, setCombatActive] = useState(false);
  const [encounter, setEncounter] = useState<EnemyStatBlock[] | null>(null);
  const [tokenPositions, setTokenPositions] = useState<Record<string, { gx: number; gy: number; teleport?: boolean }>>({});
  const [movementRemaining, setMovementRemaining] = useState(0);
  const movementRef = useRef(0);
  const [dmThinking, setDmThinking] = useState(false);
  const [dmTurns, setDmTurns] = useState({ turns: [] as boolean[], locked: false });
  const [typers, setTypers] = useState<string[]>([]);
  const [victory, setVictory] = useState<import('./VictoryScreen.tsx').VictoryData | null>(null);
  const [defeated, setDefeated] = useState(false);
  const [deadCreatureIds, setDeadCreatureIds] = useState<Set<string>>(new Set());
  // Each creature's AC right now (breaks, a hardened hide, buffs) — the hover hit chance reads it, not the stat block's.
  // A boss finale's state (api/combat/finishHim.ts): while active the combat HUD gives way to the fatality meter.
  const [cinematic, setCinematic] = useState<CombatCinematicPayload>({ active: false, promptedName: null, meter: 0 });
  useEffect(() => on('vtt:combat:cinematic', setCinematic), []);
  const [downPlayerNames, setDownPlayerNames] = useState<Set<string>>(new Set());
  // This session's dead party members (skull on the HUD) — outlives any one fight; the server
  // resends it on join (party:dead) and clears it when the session ends and they're buried.
  const [deadPlayerNames, setDeadPlayerNames] = useState<Set<string>>(new Set());
  // Party members on the after-rest choices overlay (rest:choices:waiting) — the party HUD's hourglass.
  const [restWaiting, setRestWaiting] = useState<Set<string>>(new Set());
  useEffect(() => on('vtt:rest:choices:waiting', ({ characterName, waiting }) => setRestWaiting(prev => {
    const next = new Set(prev);
    if (waiting) next.add(characterName); else next.delete(characterName);
    return next;
  })), []);
  // Your character fell in a split group's wipe — the defeat screen leads back to the lobby.
  const [permadead, setPermadead] = useState(false);
  function leaveForLobby() {
    if (isTestBattleRun(character.campaignId)) void leaveTestBattle(character.campaignId);
    else signOutToLobby(character.campaignId);
  }
  const selfDead = deadPlayerNames.has(character.name);
  const [playerHpState, setPlayerHpState] = useState<{ current: number; max: number; temp?: number } | null>(null);
  // Live spell-slot spend pushed by the server (combat:player:slots, rest:result) — merged into liveCharacter like resourceOverrides.
  const [slotOverrides, setSlotOverrides] = useState<Pick<Character, 'spellSlotsUsed' | 'pactSlotsUsed'> | null>(null);
  const [partyHp, setPartyHp] = useState<Record<string, { current: number; max: number }>>({});
  const [tokenUrls, setTokenUrls] = useState<Record<string, string>>({});
  const [portraitUrls, setPortraitUrls] = useState<Record<string, string>>({});
  const [partyCharacterIds, setPartyCharacterIds] = useState<Record<string, string>>({});
  const partyCharacterIdsRef = useRef<Record<string, string>>({});
  useEffect(() => { partyCharacterIdsRef.current = partyCharacterIds; }, [partyCharacterIds]);
  const [partyAiControlled, setPartyAiControlled] = useState<Record<string, boolean>>({});
  const [viewingMemberId, setViewingMemberId] = useState<string | null>(null);
  const [partyGroups, setPartyGroups] = useState<PartyGroups | null>(null);
  const [worldMap, setWorldMap] = useState<PlayerWorldMap | null>(null);
  const myTrack = partyGroups ? trackOf(partyGroups, character.name) : undefined;
  // Tracks someone stands on — a group everyone left keeps its hex server-side but loses its map token.
  const occupiedTracks = useMemo(() => new Set<GroupColor>(partyGroups ? [character.name, ...Object.keys(partyCharacterIds)].map(n => trackOf(partyGroups, n)) : GROUP_COLORS), [partyGroups, partyCharacterIds, character.name]);
  /** My group's town (null out in the world, or before its map is laid out). */
  const [townState, setTownState] = useState<TownState>({ town: null, hub: null });
  const worldMapInfo = useMemo(() => worldMap && createHexInfo(worldMap), [worldMap]);
  // Latest route each player has proposed — only my own group's ever arrive.
  const [routePreviews, setRoutePreviews] = useState<Record<string, RoutePreview>>({});
  const [selectedPlace, setSelectedPlace] = useState<string | null>(null);
  const [placeDetail, setPlaceDetail] = useState<LocationDetail | null>(null);
  /** Party notes written from a map: empty hexes, places, and the World overlay's continents/islands/seas. */
  const [mapNotes, setMapNotes] = useState<NotePayload[]>([]);
  const selectedPlaceRef = useRef<string | null>(null);
  // Fetch the open place's panel — again whenever the map changes (a place lit, a visit made).
  useEffect(() => {
    selectedPlaceRef.current = selectedPlace;
    if (selectedPlace) socketRef.current?.emit('map:location:get', { slug: selectedPlace });
  }, [selectedPlace, worldMap]);
  const [groupsOpen, setGroupsOpen] = useState(false);
  // The session ending closes the modal with it — every group change is refused outside one.
  useEffect(() => { if (!sessionActive) setGroupsOpen(false); }, [sessionActive]);
  // A solo party has nothing to split: no button, no modal, no shortcut.
  const canSplitParty = Object.keys(partyCharacterIds).length > 1;
  const { allies, notices: allyNotices } = useAllies(character.campaignId);
  const inMyGroup = (name: string) => !partyGroups || trackOf(partyGroups, name) === myTrack;
  // Trade partners: everyone else online in your group, and the recruited allies standing with someone in it.
  const tradePartners = [
    ...Object.entries(partyCharacterIds)
      .filter(([name]) => name !== character.name && connected.includes(name) && inMyGroup(name))
      .map(([name, id]) => ({ id, name, portrait: portraitUrls[name] })),
    ...allies.filter(a => a.tradable && a.owner && inMyGroup(a.owner))
      .map(a => ({ id: a.id, name: a.name, portrait: allyPortrait(a) })),
  ];
  // Why trading is off right now, or null when it's on.
  const tradeOff = !sessionActive ? 'Session hasn\'t started yet' : combatActive ? 'Not during a fight' : null;
  const tradeBlocked = tradeOff ?? (!tradePartners.length ? 'Nobody in your group is here' : null);
  const canTradeNow = !tradeBlocked;
  const [acquisitions, setAcquisitions] = useState<Character['inventory']>([]);
  const [itemQtyOverrides, setItemQtyOverrides] = useState<Record<string, number>>({});
  // Whole-inventory snapshot from character:inventory:set (container moves, a spell burning a
  // pouched material) — replaces the base inventory; later add/remove events layer on top as usual.
  const [inventoryOverride, setInventoryOverride] = useState<Character['inventory'] | null>(null);
  // A new `character` is always a full server fetch (GamePage's setCharacter), so the live overlays
  // above are now baked in — drop them, or a picked-up item shows twice after any refetch (a coin
  // pickup, combat end). Acquisitions the fetch doesn't have yet stay: they landed after it was read.
  useEffect(() => {
    const fresh = new Set((character.inventory ?? []).map(i => i.id));
    setAcquisitions(prev => (prev ?? []).filter(i => !fresh.has(i.id)));
    setItemQtyOverrides({});
    setInventoryOverride(null);
  }, [character]);
  const [resourceOverrides, setResourceOverrides] = useState<Record<string, number> | null>(null);
  const [inspirationOverride, setInspirationOverride] = useState<boolean | null>(null);
  const [acEffects, setAcEffects] = useState<SpellAcEffect[]>([]);
  const [pactWeapon, setPactWeapon] = useState<Character['pactWeapon']>(character.pactWeapon);
  const [familiars, setFamiliars] = useState<Character['familiars']>(character.familiars);
  const [equipment, setEquipment] = useState<Character['equipment']>(character.equipment);
  const [liveConditions, setLiveConditions] = useState<Character['conditions']>(character.conditions);
  // Same pattern `equipment` uses: AITab edits its own copy of tactics/aiControlled and never
  // touches the `character` object the overlay was opened with, so without mirroring the saved
  // value back here, switching tabs (which unmounts AITab) would show stale pre-edit tactics
  // even though the edit already made it to disk.
  const [tactics, setTactics] = useState<Character['tactics']>(character.tactics);
  const [aiControlled, setAiControlled] = useState<Character['aiControlled']>(character.aiControlled);
  const [goals, setGoals] = useState<Goal[]>([]);
  // Party allies (recruited NPCs, Find Familiar/Unseen Servant companions) — a subset of the
  // turn order, kept separately so Canvas can render their tokens and let an owner (ownerId
  // matching this character) drag theirs the same way they drag their own.
  const [companions, setCompanions] = useState<TurnOrderEntry[]>([]);
  // HUD actions unlocked by an active buff this turn (Expeditious Retreat's Dash-as-Bonus-Action,
  // Jump) — see ActionUnlockHook/emitTurn (server) and CombatDock's ACTION_UNLOCKS table (client).
  const [activeBuffs, setActiveBuffs] = useState<string[]>([]);
  // Elevation (Feather Fall, falling damage) — every token's height, not just this player's, so
  // Canvas can badge anyone currently off the ground.
  const [elevations, setElevations] = useState<Record<string, number>>({});
  const [itemNotifications, setItemNotifications] = useState<{ id: string; name: string }[]>([]);
  const [errorNotifications, setErrorNotifications] = useState<{ id: string; reason: string }[]>([]);
  const [currencyNotifications, setCurrencyNotifications] = useState<{ id: string; denom: CurrencyDenomination; amount: number }[]>([]);
  const [questNotifications, setQuestNotifications] = useState<{ id: string; name: string; label: string }[]>([]);
  // The quest list as last pushed, so quest:update can tell what changed (completed, new log entry).
  const lastQuestsRef = useRef<Quest[] | null>(null);
  const [dungeon, setDungeon] = useState<Dungeon | null>(null);
  // The big socket-setup effect below only re-registers on character.name change, so its handlers
  // close over stale state — this mirror lets the quest:update handler read the CURRENT dungeon.
  const dungeonRef = useRef<Dungeon | null>(null);
  useEffect(() => { dungeonRef.current = dungeon; }, [dungeon]);
  const [dungeonGenerating, setDungeonGenerating] = useState(false);
  // The map-loading screen's own lifetime: raised the moment a new map is announced or delivered,
  // lowered only when Canvas reports the scene fully loaded and drawn (vtt:scene:ready). NOT
  // derived from `dungeon` being set — the map object arrives long before its textures, props and
  // creature art do, which is what used to drop this screen over a blank floor.
  const [mapLoading, setMapLoading] = useState(false);
  // Mirrors EncounterLoadingOverlay's own visibility (it owns the encounter:generating →
  // scene-ready sequence) rather than re-deriving it here.
  const [combatLoading, setCombatLoading] = useState(false);
  // A turn waiting on the dungeon's climax to be written (server dungeon/climax.ts).
  const [climaxPending, setClimaxPending] = useState(false);
  // Either loading screen blocks this player's input entirely. The overlay itself covers every
  // pointer surface (z-index), but a focused text input still takes keystrokes through it, so chat
  // is disabled explicitly rather than merely covered.
  const generationLocked = mapLoading || combatLoading || climaxPending;
  const generationLockedRef = useRef(generationLocked);
  generationLockedRef.current = generationLocked;
  const [questLogOpen, setQuestLogOpen] = useState(false);
  // A co-GM game's codex (chunk 3): only offered there, once the socket says it's one.
  const [coGm, setCoGm] = useState(false);
  const [codexOpen, setCodexOpen] = useState(false);
  useEffect(() => on('vtt:coGm', () => setCoGm(true)), []);
  const [quests, setQuests] = useState<Quest[]>([]);
  const [questlines, setQuestlines] = useState<QuestlineSummary[]>([]);
  // Set when a dungeon crawl's story ends (game:complete) — the full page Congrats -> Scores screens.
  // Cleared by navigating away (Back to Lobby). The epilogue streams in after it (game:epilogue).
  const [congrats, setCongrats] = useState<{ dungeonName: string; theme?: string; questlines: { name: string; outcome: string }[]; roster: Character[]; failed?: true } | null>(null);
  const [epilogue, setEpilogue] = useState({ text: '', done: false });
  const [act, setAct] = useState(1);
  const [worldTimeSecs, setWorldTimeSecs] = useState(43200);
  const [calendar, setCalendar] = useState<CalendarStart | null>(null);
  const [worldOpen, setWorldOpen] = useState(false);
  // Only campaigns with continents have one; dungeon crawls have no world map at all.
  const hasWorldMap = !!worldMap?.world;
  // The campaign's sky (shared climate.ts) — worked out here from the clock, the same as the server does.
  // Dev Tools previews (DevModal) — local only: the server's clock and sky don't move.
  const [devView, setDevView] = useState<DevView>({});
  const shownTime = devView.hour === undefined ? worldTimeSecs : Math.floor(worldTimeSecs / 86400) * 86400 + devView.hour * 3600;
  const sky = useMemo(() => {
    // Warmer or colder by where the group stands on the landmass (latitude, height).
    const live = calendar && skyAt(character.campaignId, calendar, shownTime, heatAt(worldMap, myTrack ? worldMap?.groupHexes[myTrack] : undefined));
    return live && (devView.weather || devView.tempC !== undefined) ? skyWith(live, { ...(devView.weather ? weatherSky(devView.weather) : {}), tempC: devView.tempC }) : live;
  }, [character.campaignId, calendar, shownTime, devView.weather, devView.tempC, worldMap, myTrack]);
  const skyVfx = useMemo(() => sky?.vfx ?? [], [sky]);
  // Reaction-sidebar display prefs — set on GameSettingsPage, fetched once here since they never
  // change mid-session (a settings change means leaving this page and coming back).
  const [houseRules, setHouseRules] = useState<HouseRules>(DEFAULT_HOUSE_RULES);
  const playCombatCue = useCombatSfx(combatActive, houseRules.combatSfx, inMyGroup);
  const [tone, setTone] = useState<GenreTone | undefined>();
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const socketRef = useRef<ReturnType<typeof io> | null>(null);
  // Every movement change also reports the new total so the server can restore it after a refresh.
  const applyMovement = (fn: (n: number) => number) => {
    const next = fn(movementRef.current);
    movementRef.current = next;
    setMovementRemaining(next);
    socketRef.current?.emit('combat:movement:sync', next);
  };
  const onCharacterUpdateRef = useRef(onCharacterUpdate);
  useEffect(() => { onCharacterUpdateRef.current = onCharacterUpdate; });

  // Ref so navigation interceptors always see the latest values without re-registering
  const shouldConfirmRef = useRef(false);
  const sessionOwner = useSessionOwner(character.campaignId);
  // The owner's AI credits (SaaS), shown in the menu header each time it opens.
  const credits = useCreditBalance(sessionOwner, paletteOpen);
  const { platform } = useAppMeta();
  // Only the owner can end the session, so only they're asked to on leaving.
  shouldConfirmRef.current = sessionOwner && sessionActive && connected.length <= 1;

  // Block refresh/close when session is live and we're the last one
  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (shouldConfirmRef.current) { e.preventDefault(); e.returnValue = ''; }
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Block browser back button — push a sentinel state so we can intercept popstate
  // The one way out of a game: the menu's Leave, the browser's back button, and walking out of a
  // dungeon crawl ([[DUNGEON_EXIT]] -> game:left) all come through here — confirm first while the
  // adventure is still running, otherwise straight back to the main menu.
  function requestLeave() {
    if (shouldConfirmRef.current) { setShowLeaveConfirm(true); return; }
    socketRef.current?.disconnect();
    window.location.href = '/';
  }

  useEffect(() => {
    history.pushState(null, '', window.location.href);
    function onPopState() {
      history.pushState(null, '', window.location.href); // re-push to stay on page
      requestLeave();
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    fetch(`${API}/api/config`)
      .then(r => r.json())
      .then((c: import('shared').AppConfig) => {
        initNarration(c.workflows, c.customProviders);
      })
      .catch(() => {});
  }, []);

  useEffect(() => { loadRuntimeTilesets(); }, []);

  // The single exit from the map loading screen: Canvas has drawn the scene with every texture,
  // token, portrait and prop sprite in place.
  useEffect(() => on('vtt:scene:ready', ({ ready }) => { if (ready) setMapLoading(false); }), []);
  useEffect(() => on('vtt:climax', ({ pending }) => setClimaxPending(pending)), []);

  useEffect(() => {
    const derivedMax = (HIT_DICE[character.class] ?? 8) + Math.floor((character.stats.con - 10) / 2);
    const max = character.maxHp ?? derivedMax;
    const current = character.currentHp ?? max;
    setPartyHp(prev => ({ ...prev, [character.name]: { current, max } }));
  }, [character.id, character.maxHp, character.currentHp]);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${character.campaignId}`)
      .then(r => r.json())
      .then((c: { houseRules?: HouseRules; genre?: CampaignGenre }) => { setHouseRules({ ...DEFAULT_HOUSE_RULES, ...c.houseRules }); setGameNarrator(c.houseRules?.narratorVoice); setTone(c.genre?.tone); })
      .catch(() => {});
  }, [character.campaignId]);

  useEffect(() => {
    fetch(`${API}/api/debug/mode`)
      .then(r => r.json())
      .then((d: { debugMode?: boolean }) => { setDebugMode(!!d.debugMode); setCombatLogText(!!d.debugMode); })
      .catch(() => {});
  }, []);

  useEffect(() => on('vtt:chat:message-received', msg => {
    const feature = voiceFor(msg);
    if (feature) narrate(msg.text, feature, msg.npcVoice);
  }), []);

  useGameSocket({ login, socketRef, character, onCharacterUpdateRef, setEquipment, setTactics, setAiControlled, setConnected, setPartyCharacterIds, setTokenUrls, setPortraitUrls, setPartyHp, setPartyAiControlled, partyCharacterIdsRef, setItemNotifications, setAcquisitions, setGoals, setItemQtyOverrides, setInventoryOverride, setResourceOverrides, setFamiliars, setPactWeapon, setInspirationOverride, setAcEffects, setCurrencyNotifications, setEncounter, setLiveConditions, setElevations, applyMovement, setErrorNotifications, setTypers, setMapNotes, setSessionActive, setFirstSession, setIntroDone, setStoryboardQueue, setDmThinking, setDmTurns, setCombatActive, setPlayerHpState, setDownPlayerNames, setSlotOverrides, setDeadPlayerNames, setDeadCreatureIds, setDefeated, leaveForLobby, setPermadead, setVictory, setTokenPositions, setDungeonGenerating, setMapLoading, dungeonRef, setDungeon, setQuests, setQuestlines, setAct, lastQuestsRef, setQuestNotifications, setCongrats, setEpilogue, requestLeave, setWorldTimeSecs, setCalendar, setPartyGroups, setWorldMap, setTownState, setRoutePreviews, setPlaceDetail, selectedPlaceRef, generationLockedRef }); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:rest:open', () => {
    setJournalOpen(o => o && journalVariant === 'side' ? false : o);
  }), [journalVariant]);

  useEffect(() => on('vtt:combat:state', ({ active }) => {
    setCombatActive(active);
    if (active) setJournalOpen(false);
    if (!active) { setVictory(null); setDefeated(false); setDeadCreatureIds(new Set()); setDownPlayerNames(new Set()); setPlayerHpState(null); setCompanions([]); setActiveBuffs([]); setElevations({}); }
  }), []);
  // Ally roster (teamId 'players') — recruited NPCs, spell-summoned companions, and offline
  // party members who opted into AI control (see the AI tab) all flow through the same
  // turn-order broadcasts real players do; the last group is isPlayer:true but absent from
  // `connected`, which is what distinguishes them from an actually-present player here.
  useEffect(() => on('vtt:combat:initiative', ({ entry }) => {
    if (entry.teamId !== 'players' || (entry.isPlayer && connected.includes(entry.name))) return;
    setCompanions(prev => [...prev.filter(e => e.id !== entry.id), entry]);
  }), [connected]);
  useEffect(() => on('vtt:combat:turn:order', ({ entries }) => {
    setCompanions(entries.filter(e => e.teamId === 'players' && (!e.isPlayer || !connected.includes(e.name))));
  }), [connected]);
  useEffect(() => on('vtt:combat:attack', ({ attackerId, attackerName, targetId, weapon, bonusSpell, bonusSpellDamageType, bonusSpellSlotLevel, isOffhand, actionType, unarmedMode, targetPart, cleave, flurry, ammoId }) => {
    socketRef.current?.emit('combat:attack', { attackerId, attackerName, targetId, weapon, ...(bonusSpell ? { bonusSpell } : {}), ...(bonusSpellDamageType ? { bonusSpellDamageType } : {}), ...(bonusSpellSlotLevel ? { bonusSpellSlotLevel } : {}), ...(isOffhand ? { isOffhand } : {}), ...(actionType ? { actionType } : {}), ...(unarmedMode ? { unarmedMode } : {}), ...(targetPart ? { targetPart } : {}), ...(cleave ? { cleave } : {}), ...(flurry ? { flurry } : {}), ...(ammoId ? { ammoId } : {}) });
  }), []);
  useEffect(() => on('vtt:combat:preview', payload => {
    socketRef.current?.emit('combat:attack:preview', payload, (preview: AttackPreview | null) => dispatch('vtt:combat:preview:result', { preview }));
  }), []);
  useEffect(() => on('vtt:familiar:delete', payload => {
    socketRef.current?.emit('character:familiar:delete', payload);
  }), []);
  useEffect(() => on('vtt:combat:pact:bond', payload => {
    socketRef.current?.emit('combat:pact:bond', payload);
  }), []);
  useEffect(() => on('vtt:combat:familiar:attack', payload => {
    socketRef.current?.emit('combat:familiar:attack', payload);
  }), []);
  useEffect(() => on('vtt:combat:ability:use', ({ casterId, casterName, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }) => {
    socketRef.current?.emit('combat:ability:use', { casterId, casterName, abilityKey, targetId, chosenItem, chosenAmount, cureCondition });
  }), []);
  useEffect(() => on('vtt:character:wildShape', payload => { socketRef.current?.emit('character:wildShape', payload); }), []);
  useEffect(() => on('vtt:character:magicalCunning', payload => { socketRef.current?.emit('character:magicalCunning', payload); }), []);
  useEffect(() => on('vtt:character:ability:use', payload => { socketRef.current?.emit('character:ability:use', payload); }), []);
  useEffect(() => on('vtt:character:languages:set', payload => { socketRef.current?.emit('character:languages:set', payload); }), []);
  useEffect(() => on('vtt:combat:spell:attack', ({ casterId, casterName, targetIds, spell, slotLevel, chosenDamageType, targetPart, metamagic, scrollId, itemCast }) => {
    socketRef.current?.emit('combat:spell:attack', { casterId, casterName, targetIds, spell, slotLevel, chosenDamageType, ...(targetPart ? { targetPart } : {}), ...(metamagic ? { metamagic } : {}), ...(scrollId ? { scrollId } : {}), ...(itemCast ? { itemCast } : {}) });
  }), []);
  useEffect(() => on('vtt:combat:spell:cast', ({ casterId, casterName, spell, slotLevel, targetIds, chosenDamageType, chosenCommand, chosenSkill, chosenAbility, chosenMode, chosenFamiliar, originGx, originGy, aimGx, aimGy, metamagic, scrollId, itemCast, question, ritual }) => {
    socketRef.current?.emit('combat:spell:cast', { casterId, casterName, spell, slotLevel, targetIds, chosenDamageType, chosenCommand, chosenSkill, chosenAbility, chosenMode, ...(chosenFamiliar ? { chosenFamiliar } : {}), ...(originGx !== undefined ? { originGx, originGy } : {}), ...(aimGx !== undefined ? { aimGx, aimGy } : {}), ...(metamagic ? { metamagic } : {}), ...(scrollId ? { scrollId } : {}), ...(itemCast ? { itemCast } : {}), ...(question ? { question } : {}), ...(ritual ? { ritual } : {}) });
  }), []);
  useEffect(() => on('vtt:scroll:learn', payload => { socketRef.current?.emit('scroll:learn', payload); }), []);
  useEffect(() => on('vtt:potion:coat', payload => { socketRef.current?.emit('potion:coat', payload); }), []);
  useEffect(() => on('vtt:downtime:submit', payload => { socketRef.current?.emit('downtime:submit', payload); }), []);
  useEffect(() => on('vtt:downtime:check', () => { socketRef.current?.emit('downtime:check'); }), []);
  useEffect(() => on('vtt:craft:prepare', payload => { socketRef.current?.emit('craft:prepare', payload); }), []);
  useEffect(() => on('vtt:craft:cancel', payload => { socketRef.current?.emit('craft:cancel', payload); }), []);
  useEffect(() => on('vtt:craft:supplies', payload => { socketRef.current?.emit('craft:supplies', payload); }), []);
  useEffect(() => on('vtt:shop:commission', payload => { socketRef.current?.emit('shop:commission', payload); }), []);
  useEffect(() => on('vtt:shop:collect', payload => { socketRef.current?.emit('shop:collect', payload); }), []);
  useEffect(() => on('vtt:item:attune', payload => { socketRef.current?.emit('item:attune', payload); }), []);
  useEffect(() => on('vtt:item:use', payload => { socketRef.current?.emit('item:use', payload); }), []);
  useEffect(() => on('vtt:equipment:update', payload => {
    socketRef.current?.emit('character:equipment:update', payload);
  }), []);
  useEffect(() => on('vtt:inventory:move', payload => {
    socketRef.current?.emit('character:inventory:move', payload);
  }), []);
  useEffect(() => on('vtt:item:rename', payload => {
    socketRef.current?.emit('character:item:rename', payload);
  }), []);
  useEffect(() => on('vtt:rune', payload => {
    socketRef.current?.emit('character:rune', payload);
  }), []);
  useEffect(() => on('vtt:shop:trade', payload => { socketRef.current?.emit('shop:trade', payload); }), []);
  useEffect(() => on('vtt:shop:haggle', payload => { socketRef.current?.emit('shop:haggle', payload); }), []);
  useEffect(() => on('vtt:board:take', payload => { socketRef.current?.emit('board:take', payload); }), []);
  useEffect(() => on('vtt:tactics:update', payload => {
    socketRef.current?.emit('character:tactics:update', payload);
  }), []);
  useEffect(() => on('vtt:goal:save', payload => {
    socketRef.current?.emit('goal:save', payload);
  }), []);
  useEffect(() => on('vtt:goal:delete', payload => {
    socketRef.current?.emit('goal:delete', payload);
  }), []);
  useEffect(() => on('vtt:goals:fetch', payload => {
    socketRef.current?.emit('goals:fetch', payload);
  }), []);
  // The Goals tab has no data until fetched — request it once when the sheet is opened rather
  // than on every join, since goals only matter once a player actually looks at their sheet.
  useEffect(() => on('vtt:sheet:opened', () => {
    socketRef.current?.emit('goals:fetch', { characterId: character.id });
  }), [character.id]);
  // Movement resets to full only at the START of this player's turn, not on combat start
  useEffect(() => { if (!combatActive) { movementRef.current = 0; setMovementRemaining(0); } }, [combatActive]);
  useEffect(() => on('vtt:combat:turn', ({ actorName, speedMultiplier, speedBonusFt, speedCapFt, buffs, resync, movementRemainingFt }) => {
    if (actorName !== character.name) return;
    setActiveBuffs(buffs ?? []);
    // A rejoin replay of the current turn must not refill movement already spent before the refresh.
    // Nor a mid-turn resync (a kill that sets off morale): no figure sent means keep what's left.
    if (resync) {
      if (movementRemainingFt !== undefined) { movementRef.current = movementRemainingFt; setMovementRemaining(movementRemainingFt); }
      return;
    }
    applyMovement(() => Math.min(speedCapFt ?? Infinity, Math.floor((speedFt(character) + (speedBonusFt ?? 0)) * (speedMultiplier ?? 1))));
  }), [character.name, character.speed, character.exhaustion]);
  useEffect(() => on('vtt:movement:used',   ({ ft }) => applyMovement(n => Math.max(0, n - ft))), []);
  useEffect(() => on('vtt:movement:gained', ({ ft }) => applyMovement(n => n + ft)), []);

  useEffect(() => {
    if (!dungeon) return;
    const socket = socketRef.current;
    const room = dungeon.rooms.find(r => r.role === 'entrance') ?? dungeon.rooms[0];
    if (!room) return;

    // Spread players across the entrance room without stacking any two on the same cell —
    // a raw +i offset collapses onto the room's edge once the party outgrows a small room.
    const cx = room.x + Math.floor(room.width / 2);
    const cy = room.y + Math.floor(room.height / 2);
    const used = new Set<string>();
    const key = (x: number, y: number) => `${x},${y}`;
    // Organic-grid rooms are irregular shapes, not solid rects — a bounding-box cell can be a wall
    // (e.g. the geometric center of an L-shaped room). Must check the actual floor, not just the box.
    const isFloor = (x: number, y: number) => dungeon.cells[y]?.[x] === 1;
    const inside = (x: number, y: number) => inRoom(room, x, y) && isFloor(x, y);
    const findFree = (targetX: number, targetY: number): { gx: number; gy: number } => {
      if (inside(targetX, targetY) && !used.has(key(targetX, targetY))) return { gx: targetX, gy: targetY };
      const maxRadius = Math.max(room.width, room.height);
      for (let r = 1; r <= maxRadius; r++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const x = targetX + dx, y = targetY + dy;
            if (!inside(x, y)) continue;
            if (!used.has(key(x, y))) return { gx: x, gy: y };
          }
        }
      }
      return { gx: targetX, gy: targetY }; // room genuinely full — overlap is the least-bad fallback
    };

    // dungeon.positions is the server's saved-position snapshot, bundled directly on this same
    // payload — never default-place (or emit a move for) a player who already has one, otherwise
    // every reconnect/refresh silently stomps their real position with a fresh entrance spawn.
    const saved = dungeon.positions ?? {};
    const defaults: Record<string, { gx: number; gy: number }> = {};
    // Only the group standing in THIS dungeon — another group is on its own map (or out in the
    // world) and must not be placed here. Older payloads carry no occupants: then it's everyone.
    const here = dungeon.occupants ?? connected;
    connected.filter(name => here.includes(name)).forEach((name, i) => {
      if (saved[name]) return;
      const pos = findFree(cx + i, cy);
      used.add(key(pos.gx, pos.gy));
      defaults[name] = pos;
    });

    // Saved positions only fill tokens this client doesn't know yet (first load, reconnect). A token
    // it already tracks is kept: this effect re-runs on EVERY rebroadcast of the same dungeon (room
    // entered, entity discovered, door toggled), and that payload's positions are a snapshot taken
    // when the server sent it — overwriting from it yanked a token that had already moved on back
    // to an earlier cell ("dropped into the room, landed nearer the doorway"). Live moves arrive as
    // token:moved; a move the server refuses is sent straight back to the mover (token:move).
    setTokenPositions(prev => {
      const next = { ...prev };
      Object.entries(saved).forEach(([id, pos]) => { if (!next[id]) next[id] = pos; });
      Object.entries(defaults).forEach(([id, pos]) => { if (!next[id]) next[id] = pos; });
      return next;
    });

    if (socket) {
      Object.entries(defaults).forEach(([tokenId, pos]) => socket.emit('token:move', { tokenId, ...pos }));
    }
  }, [dungeon]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arriving at a town on the world map: the town opens once the party's walk there has finished drawing,
  // not the moment the server says they're in (the march is replayed a step per MARCH_STEP_MS).
  const march = myTrack ? worldMap?.marches?.[myTrack] : undefined;
  const marchEnds = march?.walked.length ? march.startedAt + march.walked.length * MARCH_STEP_MS : 0;
  const [walking, setWalking] = useState(false);
  useEffect(() => {
    const wait = marchEnds - Date.now();
    setWalking(wait > 0);
    if (wait <= 0) return;
    const t = setTimeout(() => setWalking(false), wait);
    return () => clearTimeout(t);
  }, [marchEnds]);

  // No shortcuts while the cold-open cutscene or a generation loading screen holds the screen.
  useGameShortcuts({
    blocked: !!storyboardQueue || generationLocked,
    onDoubleSpace: () => { setPaletteOpen(true); setPaletteOpens(n => n + 1); },
    chords: {
      q: () => setQuestLogOpen(o => !o),
      j: () => { setJournalVariant('side'); setJournalOpen(o => !o); },
      n: () => setNotesOpen(o => !o),
      d: () => setCalendarOpen(o => !o),
      t: () => { if (canTradeNow) dispatch('vtt:trade:pick', {}); },
      f: () => dispatch('vtt:crafting:toggle', {}),
      // Same gate as the HUD button — splitting and rejoining only happens in play.
      g: () => { if (sessionActive && canSplitParty) setGroupsOpen(o => !o); },
      s: () => dispatch('vtt:sheet:opened', { characterId: character.id }),
      c: () => setCombatLogWidgetOpen(o => !o),
      i: () => setShortcutsOpen(o => !o),
      // Campaigns with continents only — a dungeon crawl has no world map.
      m: () => { if (hasWorldMap) setWorldOpen(o => !o); },
      b: () => dispatch('vtt:jukebox:toggle', {}),
    },
    plain: { D: debugMode ? () => setDevModalOpen(o => !o) : undefined },
  });

  const paletteItems: PaletteItem[] = [
    {
      label: 'Character Sheet',
      description: 'View your full character',
      onSelect: () => dispatch('vtt:sheet:opened', { characterId: character.id }),
    },
    {
      label: 'Adventure Log',
      description: 'Session log and party chat',
      onSelect: () => { setJournalVariant('full'); setJournalOpen(true); },
    },
    ...(!combatActive ? [{
      label: 'Rest',
      description: sessionActive ? 'Take a short or long rest' : 'Session hasn\'t started yet',
      disabled: !sessionActive,
      onSelect: () => dispatch('vtt:rest:request', {}), // not a raw emit: RestModal reopens a still-open rest off this event
    }] : []),
    {
      label: 'Party',
      description: 'Who is in the party, and who travels with it',
      onSelect: () => setPartyOpen(true),
    },
    ...(hasWorldMap ? [{
      label: 'World Map',
      description: 'Every continent, and passage to them',
      onSelect: () => setWorldOpen(true),
    }] : []),
    {
      label: 'Trade',
      description: tradeBlocked ?? 'Trade items and coin with someone in your group',
      disabled: !canTradeNow,
      onSelect: () => dispatch('vtt:trade:pick', {}),
    },
    { label: 'Crafting', description: 'Prepare items to craft and follow your projects', onSelect: () => dispatch('vtt:crafting:toggle', {}) },
    {
      label: 'Notes',
      description: 'Shared party notes',
      onSelect: () => setNotesOpen(true),
    },
    {
      label: 'Calendar',
      description: 'The date and time in the world',
      onSelect: () => setCalendarOpen(true),
    },
    {
      label: 'Jukebox',
      description: 'Turn your music on or off, or change its volume',
      onSelect: () => dispatch('vtt:jukebox:toggle', {}),
    },
    ...(coGm ? [{ label: 'Codex', description: 'The people, places and lore the GM has told you about', onSelect: () => setCodexOpen(true) }] : []),
    {
      label: 'Quest Log',
      description: 'Active quests and story progress',
      onSelect: () => setQuestLogOpen(true),
    },
    {
      label: 'Combat Log',
      description: 'Technical combat output',
      onSelect: () => setCombatLogOpen(true),
    },
    { label: 'Customize HUD', description: 'Pin on-screen buttons for the overlays you use most', pinnable: false, onSelect: () => setHudSettingsOpen(true) },
    {
      label: 'Shortcuts and Info',
      description: 'Keyboard shortcuts and how the game works',
      onSelect: () => setShortcutsOpen(true),
    },
    ...(!sessionOwner ? [] : [{ label: 'Discord Bot', description: 'Link the bot that writes down what is said on your Discord call', pinnable: false, onSelect: () => setDiscordOpen(true) }]),
    ...(!sessionOwner ? [] : [sessionActive
      ? {
          label: 'End Session',
          description: 'Save notes and close the session',
          pinnable: false,
          onSelect: () => void setSessionRunning(character.campaignId, false, platform),
        }
      : {
          label: 'Start Session',
          description: 'Begin session and get a recap from the Virtual DM',
          pinnable: false,
          onSelect: () => void setSessionRunning(character.campaignId, true, platform),
        }]),
    {
      label: 'Leave',
      description: 'Disconnect and return to the main menu',
      pinnable: false,
      onSelect: requestLeave,
    },
  ];

  const myDungeonPos = tokenPositions[character.name];
  const currentRoomName = dungeon && myDungeonPos
    ? findRoomAt(dungeon.rooms, myDungeonPos.gx, myDungeonPos.gy)?.name
    : undefined;

  // Ally tokens on the map should include every party member the lobby knows about, not just
  // who's actually connected right now — an offline AI-controlled party member is still a live
  // token on the board (it takes damage, it should be visible), same as a connected human's.
  const mapAllyNames = [...new Set([...connected, ...Object.keys(partyCharacterIds)])];

  // Creatures this player is holding in a grapple — the hotbar's Release buttons, and the drag cost of moving.
  const grappling = (encounter ?? []).filter(e => grapplerOf(e.conditions) === character.id && !deadCreatureIds.has(e.id));

  const liveCharacter: Character = {
    ...character,
    inventory: [...(inventoryOverride ?? character.inventory ?? []), ...(acquisitions ?? [])]
      .map(item => itemQtyOverrides[item.id] != null ? { ...item, quantity: itemQtyOverrides[item.id] } : item)
      .filter(item => item.quantity > 0),
    equipment,
    conditions: liveConditions,
    tactics,
    aiControlled,
    resourceUses: resourceOverrides ?? character.resourceUses,
    ...slotOverrides,
    // The player only ever hears whether Heroic Inspiration is ready, never the meter (rules/resolve.ts).
    resolve: inspirationOverride === null ? character.resolve : inspirationOverride ? RESOLVE_MAX : 0,
    pactWeapon,
    familiars,
  };

  const showBattleMap = combatActive || dungeon != null;
  // In a town whose map isn't laid out yet, the hex map shows — but travel still waits on the DM.
  const inTown = !!worldMap && !!myTrack && !!trackTown(worldMap, myTrack);
  const emitRoutePreview = (hexes: Hex[]) => socketRef.current?.emit('map:route:preview', { hexes });

  return (
    <>
      {isTestBattleRun(character.campaignId) && !combatActive && <TestBattleOverlay campaignId={character.campaignId} characterId={character.id} />}
      {!showBattleMap && townState.town && !walking && (
        <TownMapCanvas
          player={character.name}
          tone={devView.tone ?? tone}
          hour={(shownTime % 86400) / 3600}
          town={townState.town}
          hub={townState.hub}
          figures={townState.figures}
          onMove={cell => socketRef.current?.emit('town:move', cell)}
          canMove={sessionActive}
          selected={selectedPlace}
          detail={placeDetail}
          onSelect={setSelectedPlace}
          onAddNote={text => selectedPlace && dispatch('vtt:note:add', { text, authorName: character.name, locationSlug: selectedPlace })}
          onReadBoard={() => socketRef.current?.emit('board:read', { characterId: character.id })}
          myTrack={myTrack}
          party={[...new Set([character.name, ...mapAllyNames])].filter(n => !partyGroups || trackOf(partyGroups, n) === myTrack)}
          tokenUrls={tokenUrls}
          weather={skyVfx}
          panelHost={panelHost}
        />
      )}
      {!showBattleMap && (!townState.town || walking) && worldMap && worldMapInfo && (
        <WorldMapCanvas
          map={worldMap}
          info={worldMapInfo}
          tone={devView.tone ?? tone}
          hour={(shownTime % 86400) / 3600}
          player={character.name}
          myTrack={myTrack}
          occupiedTracks={occupiedTracks}
          previews={Object.values(routePreviews).filter(p => p.track === myTrack)}
          selected={selectedPlace}
          detail={placeDetail?.slug === selectedPlace ? placeDetail : null}
          mapNotes={mapNotes}
          travelBlocked={!sessionActive ? 'Start the session to travel' : inTown ? 'You\'re in town — tell the DM where you\'re heading' : undefined}
          weather={skyVfx}
          onSelect={setSelectedPlace}
          onPreview={emitRoutePreview}
          onTravel={hexes => socketRef.current?.emit('map:travel', { hexes, forceEvent: forceEvents })}
          onSearch={() => socketRef.current?.emit('map:search', { forceEvent: forceEvents })}
          onEnter={slug => socketRef.current?.emit('map:town:enter', { slug })}
          onAddNote={(text, hex) => dispatch('vtt:note:add', { text, authorName: character.name, ...(selectedPlace ? { locationSlug: selectedPlace } : hex ? { hex } : {}) })}
          onOpenWorld={hasWorldMap ? () => setWorldOpen(true) : undefined}
          panelHost={panelHost}
        />
      )}
      <PlaceTitleCard map={worldMap} myTrack={myTrack} intro={curtainUp} />
      {!showBattleMap && worldMap?.world && (
        <VoyageDock
          map={worldMap}
          character={liveCharacter}
          foodPerHead={houseRules.foodPerHead}
          myTrack={myTrack}
          sessionActive={sessionActive}
          onBook={(to, mode) => socketRef.current?.emit('voyage:book', { to, mode })}
          onContinue={() => socketRef.current?.emit('voyage:continue')}
          calendar={calendar}
          worldOpen={worldOpen}
          onWorldOpen={setWorldOpen}
          notes={mapNotes}
          onAddNote={(text, locationSlug) => dispatch('vtt:note:add', { text, authorName: character.name, locationSlug })}
          fetchPlace={slug => new Promise(resolve => socketRef.current ? socketRef.current.emit('map:place:get', { slug }, resolve) : resolve(null))}
          fetchTown={slug => new Promise(resolve => socketRef.current ? socketRef.current.emit('map:town:get', { slug }, resolve) : resolve(null))}
        />
      )}
      <Canvas
        player={character.name}
        characterId={character.id}
        character={character}
        connected={mapAllyNames}
        showBattleMap={showBattleMap}
        encounter={combatActive ? encounter : null}
        companions={combatActive ? companions : []}
        elevations={elevations}
        tokenUrls={tokenUrls}
        tokenPositions={tokenPositions}
        movementRemaining={movementRemaining}
        moveCostMultiplier={Math.max(liveCharacter.conditions?.some(c => c.name === 'Prone') ? 2 : 1, ...grappling.map(e => dragCostMultiplier(liveCharacter, e.size ?? 'Medium')))}
        deadCreatureIds={deadCreatureIds}
        downPlayerNames={downPlayerNames}
        deadPlayerNames={deadPlayerNames}
        dungeon={dungeon ?? undefined}
        weather={skyVfx}
        speed={speedFt(character)}
        sessionActive={sessionActive}
        vfx={houseRules.vfx}
        dice3d={houseRules.dice3d}
        playCombatCue={playCombatCue}
      />
      {currentRoomName && <div className="room-name-banner">{currentRoomName}</div>}
      <CombatLogWidget open={combatLogWidgetOpen} showText={combatLogText} />
      <TurnOrderBar campaignId={character.campaignId} encounter={encounter} deadCreatureIds={deadCreatureIds} selfId={character.id} />
      <PartyHud
        roster={Object.keys(partyCharacterIds)}
        connected={connected}
        aiControlled={{ ...partyAiControlled, [character.name]: !!aiControlled }}
        portraitUrls={portraitUrls}
        characterIds={partyCharacterIds}
        self={character.name}
        hp={partyHp}
        dead={deadPlayerNames}
        waiting={liveCharacter.pendingRestChoices ? new Set([...restWaiting, character.name]) : restWaiting}
        selfTempHp={playerHpState?.temp}
        onSelectMember={setViewingMemberId}
        selfTrack={partyGroups ? trackOf(partyGroups, character.name) : undefined}
        groups={canSplitParty ? { enabled: sessionActive, onOpen: () => setGroupsOpen(open => !open) } : undefined}
      />
      {groupsOpen && partyGroups && canSplitParty && (
        <PartyGroupsModal
          groups={partyGroups}
          roster={Object.keys(partyCharacterIds)}
          portraitUrls={portraitUrls}
          self={character.name}
          locked={combatActive || !sessionActive}
          lockReason={combatActive ? 'Groups are locked during combat.' : 'Start the session to split or rejoin the party.'}
          myLocation={partyGroups?.locations?.[trackOf(partyGroups, character.name)]}
          onMove={track => socketRef.current?.emit('groups:move', { track })}
          onAddTrack={() => socketRef.current?.emit('groups:track:add')}
          onRemoveTrack={track => socketRef.current?.emit('groups:track:remove', { track })}
          onClose={() => setGroupsOpen(false)}
        />
      )}
      {cinematic.active && <FatalityMeter {...cinematic} />}
      <CombatDock hidden={cinematic.active} grappling={grappling} character={liveCharacter} combatActive={combatActive} movementRemaining={movementRemaining} playerCurrentHp={playerHpState?.current} activeBuffs={activeBuffs} elevationFt={elevations[character.id] ?? 0} connectedAllies={connected} allyCharacterIds={partyCharacterIds} />
      <EncounterLoadingOverlay onActiveChange={setCombatLoading} />
      <DungeonLoadingOverlay visible={mapLoading} generating={dungeonGenerating} />
      <DungeonLoadingOverlay visible={climaxPending} message="The story builds to its peak…" />
      <StageTransition stage={mapLoading || climaxPending ? 'loading' : combatActive ? 'combat' : 'explore'} />
      {firstSession && !curtainUp && <IntroCurtain sessionActive={sessionActive} sessionOwner={sessionOwner} lifting={introDone && !storyboardQueue} onLifted={() => setCurtainUp(true)} worldMap={hasWorldMap} />}
      {storyboardQueue && <StoryboardOverlay queue={storyboardQueue} campaignId={character.campaignId} onDone={() => { setStoryboardQueue(null); setIntroDone(true); }} skippable={false} />}
      <PartyMemberOverlay characterId={viewingMemberId} campaignId={character.campaignId} onClose={() => setViewingMemberId(null)} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} header={<span className="palette-clock">{calendar ? `${formatCalendarDate(calendar, shownTime)}  •  ${formatClockTime(shownTime)}` : formatWorldTime(shownTime, '  •  ')}{credits && `  •  ${formatPrice(credits.total, 'usd')} AI balance`}</span>} />
      <OutOfCreditsModal owner={sessionOwner} />
      <CharacterSheetOverlay
        character={liveCharacter}
        acEffects={acEffects}
        currentHp={playerHpState?.current} maxHp={playerHpState?.max} tempHp={playerHpState?.temp}
        sessionActive={sessionActive}
        onBattleMap={showBattleMap}
        goals={goals}
        canTrade={tradePartners.length > 0}
      />
      <JournalOverlay open={journalOpen} variant={journalVariant} onClose={() => setJournalOpen(false)} character={character} sessionActive={sessionActive} dead={selfDead} down={(playerHpState?.current ?? character.currentHp ?? 1) <= 0} dmThinking={dmThinking} dmTurns={dmTurns} typers={typers} liveSplitId={partyGroups ? activeSplit(partyGroups)?.id : undefined} combatActive={combatActive} />
      <CodexOverlay open={codexOpen} onClose={() => setCodexOpen(false)} socketRef={socketRef} />
      <QuestLog open={questLogOpen} onClose={() => setQuestLogOpen(false)} quests={quests} questlines={questlines} act={act} onResolve={questId => socketRef.current?.emit('quest:resolve', { questId })} />
      <PartyOverlay open={partyOpen} onClose={() => setPartyOpen(false)} allies={allies} roster={Object.keys(partyCharacterIds)} portraitUrls={portraitUrls} dead={deadPlayerNames} self={character.name} tradePartners={tradePartners} tradeOff={tradeOff} />
      <CombatLogOverlay open={combatLogOpen} onClose={() => setCombatLogOpen(false)} showText={combatLogText} />
      <NotesOverlay open={notesOpen} onClose={() => setNotesOpen(false)} character={character} />
      <ShopOverlay character={character} />
      <MissiveBoardOverlay characterId={character.id} />
      <TradePicker partners={tradePartners} />
      <TradeModal character={liveCharacter} portraitUrls={portraitUrls} />
      <DevModal open={devModalOpen && debugMode} campaignId={character.campaignId} onClose={() => setDevModalOpen(false)} combatLogText={combatLogText} onCombatLogTextChange={setCombatLogText} forceEvents={forceEvents} onForceEventsChange={setForceEvents} view={devView} onViewChange={setDevView} liveTone={tone} sky={sky} />
      {!combatActive && paletteOpens < 3 && <p className="menu-hint">Double tap Space to open Menu</p>}
      {victory && <VictoryScreen data={victory} onDismiss={() => setVictory(null)} />}
      {/* A wiped crawl's failure screen (congrats.failed) waits behind the defeat screen; dismissing leads there, not the lobby. */}
      {(defeated || permadead) && <DefeatScreen onDismiss={permadead && !congrats ? leaveForLobby : () => { setDefeated(false); setPermadead(false); }} />}
      {congrats && !defeated && !permadead && (
        <CongratsScreen
          {...(congrats.failed ? { failed: true } : {})}
          dungeonName={congrats.dungeonName}
          {...(congrats.theme ? { theme: congrats.theme } : {})}
          questlines={congrats.questlines}
          epilogue={epilogue.text}
          epilogueDone={epilogue.done}
          roster={congrats.roster}
          onBackToLobby={() => { socketRef.current?.disconnect(); window.location.href = `/${character.campaignId}/lobby`; }}
        />
      )}
      <AlertSwapSidebar character={liveCharacter} portraitUrls={portraitUrls} />
      <StudySidebar character={liveCharacter} />
      <ReactionPrompt
        onRespond={(requestId, spellName) => socketRef.current?.emit('combat:reaction:respond', { requestId, spellName })}
        showDetailsByDefault={houseRules.reactionShowDetailsByDefault}
      />
      <ShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} worldMap={hasWorldMap} />
      <DiscordBotOverlay open={discordOpen} onClose={() => setDiscordOpen(false)} campaignId={character.campaignId} platform={platform} />
      {calendar && sky && <CalendarOverlay open={calendarOpen} onClose={() => setCalendarOpen(false)} calendar={calendar} worldTimeSecs={shownTime} sky={sky} unit={houseRules.temperatureUnit} theme={houseRules.calendarTheme} socketRef={socketRef} />}
      <CraftingOverlay character={liveCharacter} />
      <JukeboxOverlay campaignId={character.campaignId} characterId={character.id} combatActive={combatActive} boss={!!encounter?.some(e => e.isBoss)} inDungeon={dungeon != null} inTown={inTown} />
      <RestChoicesOverlay character={liveCharacter} />
      {/* Right-side HUD rail: slides left with the side journal (journal.css --journal-dock-w) so it stays on screen. */}
      <div className="hud-right">
        <div className="hud-right-top">
          <div className="hud-right-host" ref={setPanelHost} />
          <RestModal character={liveCharacter} inTown={inTown} />
          <DowntimeOverlay character={liveCharacter} />
        </div>
        <HudShortcuts items={paletteItems.filter(i => i.pinnable !== false)} settingsOpen={hudSettingsOpen} onSettingsClose={() => setHudSettingsOpen(false)} />
        <div className="hud-right-bottom">
          <PollModal characterId={liveCharacter.id} />
          <SceneOffer />
          {!journalOpen && <ChatWidget />}
          <ItemNotifications items={itemNotifications} currency={currencyNotifications} quests={questNotifications} allies={allyNotices} errors={errorNotifications} />
        </div>
      </div>
      {showLeaveConfirm && (
        <div className="modal-overlay" onClick={() => setShowLeaveConfirm(false)}>
          <dialog className="modal" open onClick={e => e.stopPropagation()}>
            <h2 className="modal-title">Adventure still ongoing</h2>
            <p className="modal-body-text">Your adventure is still ongoing. End the session and leave?</p>
            <div className="modal-actions">
              <Button variant="outline" color="secondary" onClick={() => setShowLeaveConfirm(false)}>Cancel</Button>
              <Button onClick={() => {
                void setSessionRunning(character.campaignId, false, platform).finally(() => {
                  socketRef.current?.disconnect(); window.location.href = '/';
                });
              }}>
                End Session &amp; Leave
              </Button>
            </div>
          </dialog>
        </div>
      )}
    </>
  );
}

// ── auth gate ─────────────────────────────────────────────────────────────────

export default function GamePage({ campaignId }: { campaignId: string }) {
  const [login] = useState(() => readLogin(campaignId));
  const [character, setCharacter] = useState<Character | null>(null);
  // A finished crawl (ending.json) is never played again: reached anyway (a bookmark, an old tab), it shows its
  // Congrats screen and the game never connects. undefined = still checking, null = not finished.
  const [finished, setFinished] = useState<{ ending: StoryEnding; heroes: Character[] } | null | undefined>(undefined);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}/hall-of-fame`)
      .then(r => r.json())
      .then((d: { ending: StoryEnding | null; heroes: Character[] }) => setFinished(d.ending ? { ending: d.ending, heroes: d.heroes } : null))
      .catch(() => setFinished(null));
  }, [campaignId]);

  useEffect(() => {
    if (finished !== null) return;
    if (!login) { signOutToLobby(campaignId); return; }
    fetch(`${API}/api/campaigns/${campaignId}/party/${login.characterId}`)
      .then(r => (r.ok ? r.json() : null))
      .then((c: Character | null) => (c?.stats ? setCharacter(c) : signOutToLobby(campaignId)))
      .catch(() => signOutToLobby(campaignId));
  }, [campaignId, login, finished]);

  if (finished) {
    const { ending, heroes } = finished;
    return (
      <CongratsScreen
        {...(ending.failed ? { failed: true } : {})}
        dungeonName={ending.dungeonName}
        {...(ending.theme ? { theme: ending.theme } : {})}
        questlines={ending.questlines}
        epilogue={ending.epilogue}
        epilogueDone
        roster={heroes}
        onBackToLobby={() => { window.location.href = `/${campaignId}/lobby`; }}
      />
    );
  }
  if (!login || !character) return null;
  return (
    <GameCanvas
      character={character}
      login={login}
      onCharacterUpdate={c => {
        // Every character refetch in GameCanvas lands here unchecked (no r.ok/shape guard at the
        // call site) — an error body (404/500 JSON) would otherwise fully replace a good character
        // with one missing `stats`, crashing every consumer that reads it (CharacterSheetOverlay,
        // the HP-derivation effect, ...). This is the one place all of those updates funnel through.
        if (!c?.stats) { console.error('[character] dropped update with no stats:', c); return; }
        setCharacter(c);
      }}
    />
  );
}
