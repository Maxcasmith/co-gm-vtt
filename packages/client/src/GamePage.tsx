import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { ChatPayload, Character, Player, EnemyStatBlock, TokenPosition, Dungeon, Quest, TurnOrderEntry, StoryboardQueuePayload, HouseRules, Goal, PartyGroups, CurrencyDenomination, Hex, LocationDetail, NotePayload, PlayerWorldMap, RoutePreview, TownState, StoryEnding, AttackPreview, CalendarStart } from 'shared';
import { HIT_DICE, DEFAULT_HOUSE_RULES, trackOf, activeSplit, stripDmTags, dragCostMultiplier, grapplerOf, formatWorldTime, formatCalendarDate, formatClockTime, skyAt, speedFt, trackTown } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { clearLogin, readLogin } from './login.ts';
import type { Login } from './login.ts';
import Canvas from './Canvas.tsx';
import EncounterLoadingOverlay from './EncounterLoadingOverlay.tsx';
import DungeonLoadingOverlay from './DungeonLoadingOverlay.tsx';
import StoryboardOverlay from './StoryboardOverlay.tsx';
import PartyMemberOverlay from './PartyMemberOverlay.tsx';
import CommandPalette from './CommandPalette.tsx';
import CharacterSheetOverlay from './CharacterSheetOverlay.tsx';
import JournalOverlay from './JournalOverlay.tsx';
import PartyOverlay from './PartyOverlay.tsx';
import QuestLog from './QuestLog.tsx';
import CombatLogOverlay from './CombatLogOverlay.tsx';
import CombatLogWidget from './CombatLogWidget.tsx';
import NotesOverlay from './NotesOverlay.tsx';
import ChatWidget from './ChatWidget.tsx';
import ShortcutsOverlay from './ShortcutsOverlay.tsx';
import CalendarOverlay from './CalendarOverlay.tsx';
import DevModal from './DevModal.tsx';
import RestModal from './RestModal.tsx';
import CombatDock from './CombatDock.tsx';
import FatalityMeter from './FatalityMeter.tsx';
import type { CombatCinematicPayload } from './events.ts';
import PartyHud from './PartyHud.tsx';
import PartyGroupsModal from './PartyGroupsModal.tsx';
import TurnOrderBar from './TurnOrderBar.tsx';
import VictoryScreen from './VictoryScreen.tsx';
import TestBattleOverlay from './TestBattleOverlay.tsx';
import { isTestBattleRun, leaveTestBattle } from './testBattle.ts';
import DefeatScreen from './DefeatScreen.tsx';
import CongratsScreen from './CongratsScreen.tsx';
import ReactionPrompt from './ReactionPrompt.tsx';
import AlertSwapSidebar from './AlertSwapSidebar.tsx';
import WorldMapCanvas from './worldMap/WorldMapCanvas.tsx';
import TownMapCanvas from './townMap/TownMapCanvas.tsx';
import { createHexInfo } from './worldMap/drawWorldMap.ts';
import { dispatch, on } from './events.ts';
import { initNarration, narrate } from './narration.ts';
import { loadRuntimeTilesets } from './dungeonThemes.ts';
import './app.css';
import { genId } from './genId.ts';

const API = `http://${window.location.hostname}:3001`;

/** No login, or the server refused it (token replaced by a newer login, character gone) — back to the lobby to log in. */
function signOutToLobby(campaignId: string): void {
  clearLogin(campaignId);
  window.location.href = `/${campaignId}/lobby`;
}

// ── game canvas once authenticated ───────────────────────────────────────────

const DOUBLE_TAP_MS = 350;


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
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [devModalOpen, setDevModalOpen] = useState(false);
  // DEBUG_MODE (server env) gates the dev tools; it's also the default for the combat log's plain-text lines.
  const [debugMode, setDebugMode] = useState(false);
  const [combatLogText, setCombatLogText] = useState(false);
  const [forceEvents, setForceEvents] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [storyboardQueue, setStoryboardQueue] = useState<StoryboardQueuePayload | null>(null);
  const [combatActive, setCombatActive] = useState(false);
  const [encounter, setEncounter] = useState<EnemyStatBlock[] | null>(null);
  const [tokenPositions, setTokenPositions] = useState<Record<string, { gx: number; gy: number; teleport?: boolean }>>({});
  const [movementRemaining, setMovementRemaining] = useState(0);
  const movementRef = useRef(0);
  const [dmThinking, setDmThinking] = useState(false);
  const [typers, setTypers] = useState<string[]>([]);
  const [isMyTurn, setIsMyTurn] = useState(false);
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
  /** My group's town (null out in the world, or before its map is laid out). */
  const [townState, setTownState] = useState<TownState>({ town: null, hub: null });
  const worldMapInfo = useMemo(() => worldMap && createHexInfo(worldMap), [worldMap]);
  // Latest route each player has proposed — only my own group's ever arrive.
  const [routePreviews, setRoutePreviews] = useState<Record<string, RoutePreview>>({});
  const [selectedPlace, setSelectedPlace] = useState<string | null>(null);
  const [placeDetail, setPlaceDetail] = useState<LocationDetail | null>(null);
  /** Party notes written about empty world-map hexes (place notes come with the place's detail). */
  const [hexNotes, setHexNotes] = useState<NotePayload[]>([]);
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
  // Either loading screen blocks this player's input entirely. The overlay itself covers every
  // pointer surface (z-index), but a focused text input still takes keystrokes through it, so chat
  // is disabled explicitly rather than merely covered.
  const generationLocked = mapLoading || combatLoading;
  const generationLockedRef = useRef(generationLocked);
  generationLockedRef.current = generationLocked;
  const [questLogOpen, setQuestLogOpen] = useState(false);
  const [quests, setQuests] = useState<Quest[]>([]);
  // Set when a dungeon crawl's story ends (game:complete) — the full page Congrats -> Scores screens.
  // Cleared by navigating away (Back to Lobby). The epilogue streams in after it (game:epilogue).
  const [congrats, setCongrats] = useState<{ dungeonName: string; theme?: string; threads: { name: string; outcome: string }[]; roster: Character[] } | null>(null);
  const [epilogue, setEpilogue] = useState({ text: '', done: false });
  const [act, setAct] = useState(1);
  const [worldTimeSecs, setWorldTimeSecs] = useState(43200);
  const [calendar, setCalendar] = useState<CalendarStart | null>(null);
  // The campaign's sky (shared climate.ts) — worked out here from the clock, the same as the server does.
  const sky = useMemo(() => calendar && skyAt(character.campaignId, calendar, worldTimeSecs), [character.campaignId, calendar, worldTimeSecs]);
  const skyVfx = useMemo(() => sky?.vfx ?? [], [sky]);
  // Reaction-sidebar display prefs — set on GameSettingsPage, fetched once here since they never
  // change mid-session (a settings change means leaving this page and coming back).
  const [houseRules, setHouseRules] = useState<HouseRules>(DEFAULT_HOUSE_RULES);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const lastSpaceRef = useRef<number>(0);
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
  shouldConfirmRef.current = sessionActive && connected.length <= 1;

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
        initNarration(c.workflows);
      })
      .catch(() => {});
  }, []);

  useEffect(() => { loadRuntimeTilesets(); }, []);

  // The single exit from the map loading screen: Canvas has drawn the scene with every texture,
  // token, portrait and prop sprite in place.
  useEffect(() => on('vtt:scene:ready', ({ ready }) => { if (ready) setMapLoading(false); }), []);

  useEffect(() => {
    const derivedMax = (HIT_DICE[character.class] ?? 8) + Math.floor((character.stats.con - 10) / 2);
    const max = character.maxHp ?? derivedMax;
    const current = character.currentHp ?? max;
    setPartyHp(prev => ({ ...prev, [character.name]: { current, max } }));
  }, [character.id, character.maxHp, character.currentHp]);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${character.campaignId}`)
      .then(r => r.json())
      .then((c: { houseRules?: HouseRules }) => setHouseRules({ ...DEFAULT_HOUSE_RULES, ...c.houseRules }))
      .catch(() => {});
  }, [character.campaignId]);

  useEffect(() => {
    fetch(`${API}/api/debug/mode`)
      .then(r => r.json())
      .then((d: { debugMode?: boolean }) => { setDebugMode(!!d.debugMode); setCombatLogText(!!d.debugMode); })
      .catch(() => {});
  }, []);

  useEffect(() => on('vtt:chat:message-received', ({ text, senderName, voiceAs }) => {
    // In-character replies arrive as "<NPC> (Virtual DM)" — still the DM, still narrated.
    const dm = senderName === 'Virtual DM' || senderName.endsWith('(Virtual DM)');
    const feature = voiceAs ?? (dm ? 'dmNarration' : undefined);
    if (feature) narrate(text, feature);
  }), []);

  useEffect(() => {
    // The login token is the only way in (api socketHandlers/index.ts) — a refused one means it's
    // stale (a newer login replaced it) or the character is gone.
    const socket = io(API, { auth: { campaignId: login.campaignId, characterId: login.characterId, token: login.token } });
    socketRef.current = socket;
    socket.on('connect_error', err => { if (err.message === 'unauthorized') signOutToLobby(character.campaignId); });
    fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
      .then(r => r.json())
      .then((c: Character) => {
        onCharacterUpdateRef.current(c);
        setEquipment(c.equipment);
        setTactics(c.tactics);
        setAiControlled(c.aiControlled);
      })
      .catch(() => {});
    socket.on('players:update', setConnected);
    socket.on('players:characters', map => {
      setPartyCharacterIds(map);
      setTokenUrls(Object.fromEntries(
        Object.entries(map).map(([name, charId]) => [name, `${API}/api/campaigns/${character.campaignId}/party/${charId}/token`])
      ));
      setPortraitUrls(Object.fromEntries(
        Object.entries(map).map(([name, charId]) => [name, `${API}/api/campaigns/${character.campaignId}/party/${charId}/portrait`])
      ));
      Object.entries(map).forEach(([name, charId]) => {
        if (name === character.name) return;
        fetch(`${API}/api/campaigns/${character.campaignId}/party/${charId}`)
          .then(r => r.json())
          .then((c: Character) => {
            if (!c?.stats) return;
            const derivedMax = (HIT_DICE[c.class] ?? 8) + Math.floor((c.stats.con - 10) / 2);
            const max = c.maxHp ?? derivedMax;
            const current = c.currentHp ?? max;
            setPartyHp(prev => ({ ...prev, [name]: { current, max } }));
            setPartyAiControlled(prev => ({ ...prev, [name]: !!c.aiControlled }));
          })
          .catch(() => {});
      });
    });
    socket.on('character:aiControlled:update', ({ characterId, aiControlled }) => {
      const name = Object.entries(partyCharacterIdsRef.current).find(([, id]) => id === characterId)?.[0];
      if (name) setPartyAiControlled(prev => ({ ...prev, [name]: aiControlled }));
    });
    const toastItems = (names: string[]) => {
      const notifs = names.map(name => ({ id: genId(), name }));
      setItemNotifications(prev => [...prev, ...notifs]);
      notifs.forEach(n => setTimeout(() => setItemNotifications(prev => prev.filter(x => x.id !== n.id)), 8500));
    };
    socket.on('character:inventory:add', items => {
      const acquired = items as NonNullable<Character['inventory']>;
      setAcquisitions(prev => [...(prev ?? []), ...acquired]);
      toastItems(acquired.map(item => item.name));
    });
    socket.on('character:equipment:update', ({ characterId, slot, itemId }) => {
      if (characterId !== character.id) return;
      setEquipment(prev => ({ ...prev, [slot]: itemId ?? undefined }));
    });
    socket.on('character:tactics:update', ({ characterId, tactics, aiControlled }) => {
      if (characterId !== character.id) return;
      setTactics(tactics);
      setAiControlled(aiControlled);
    });
    socket.on('goals:update', ({ characterId, goals: g }) => {
      if (characterId !== character.id) return;
      setGoals(g);
    });
    socket.on('character:inventory:remove', ({ itemId, quantity }) => {
      setItemQtyOverrides(prev => ({ ...prev, [itemId]: quantity }));
    });
    socket.on('character:inventory:set', ({ characterId, inventory, received }) => {
      if (characterId !== character.id) return;
      // A pickup that stacked onto something already held comes as a whole-inventory set.
      if (received?.length) toastItems(received);
      setInventoryOverride(inventory);
      setAcquisitions([]);
      setItemQtyOverrides({});
    });
    // Generic resource-pool pushes (Rage, Second Wind, Luck Points, ...) — keeps CombatDock's
    // resourceCurrent()-driven pips (and Lucky's point count) live without a full character
    // refetch. Kept as a separate override (see itemQtyOverrides above) rather than merged into
    // `character` directly — this effect only runs once per character.name, so `character` here
    // would otherwise be a stale closure by the time this fires.
    socket.on('combat:player:featureResources', ({ characterId, resourceUses }) => {
      if (characterId !== character.id) return;
      setResourceOverrides(resourceUses);
    });
    // Heroic Inspiration granted (Musician) or spent (roll toggles) — same stale-closure reasoning
    // as featureResources above, kept as its own override for the same fix.
    socket.on('character:familiars:update', ({ characterId, familiars: next }) => {
      if (characterId === character.id) setFamiliars(next);
    });
    socket.on('character:pactWeapon:update', ({ characterId, pactWeapon: next }) => {
      if (characterId === character.id) setPactWeapon(next);
    });
    socket.on('character:inspiration:update', ({ heroicInspiration }) => {
      setInspirationOverride(heroicInspiration);
    });
    socket.on('character:currency:update', ({ characterId, denom, amount }) => {
      if (characterId !== character.id) return;
      fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
        .then(r => r.json())
        .then((c: Character) => onCharacterUpdateRef.current(c))
        .catch(() => {});
      const id = genId();
      setCurrencyNotifications(prev => [...prev, { id, denom, amount }]);
      setTimeout(() => setCurrencyNotifications(prev => prev.filter(x => x.id !== id)), 8500);
    });
    socket.on('character:condition:update', ({ targetId, conditions }) => {
      // Creatures' conditions ride along too — the hotbar and map read who's Grappled by whom.
      setEncounter(prev => prev?.some(e => e.id === targetId) ? prev.map(e => (e.id === targetId ? { ...e, conditions } : e)) : prev);
      if (targetId !== character.id) return;
      setLiveConditions(conditions);
    });
    socket.on('combat:elevation:update', ({ targetId, elevationFt }) => {
      setElevations(prev => (elevationFt === 0
        ? Object.fromEntries(Object.entries(prev).filter(([id]) => id !== targetId))
        : { ...prev, [targetId]: elevationFt }));
    });
    socket.on('movement:granted', ({ ft }) => applyMovement(n => n + ft));
    socket.on('combat:cast:prompt', data => dispatch('vtt:combat:cast:prompt', data));
    socket.on('combat:attack:blocked', ({ reason }) => {
      const id = genId();
      setErrorNotifications(prev => [...prev, { id, reason }]);
      setTimeout(() => setErrorNotifications(prev => prev.filter(x => x.id !== id)), 4000);
    });

    // Bridge roll events from the UI → socket
    const unsubCheck = on('vtt:roll:check', payload => socket.emit('roll:check', payload));
    const unsubSave  = on('vtt:roll:save',  payload => socket.emit('roll:save',  payload));
    const unsubCastExploration = on('vtt:spell:cast:exploration', payload => socket.emit('spell:cast:exploration', payload));

    // DM text arrives with its [[TAG:...]] effect tags intact (kept for the DM's own prompt context) —
    // strip them here, the one place every chat display (log, narration, pinned notes) reads from.
    // Persisted history, as one replacement — on join, and again whenever Party Groups changes what this player may see.
    socket.on('chat:history', messages => dispatch('vtt:chat:history', messages.map((m: ChatPayload) => ({ ...m, text: stripDmTags(m.text) }))));

    // Bridge roll results → chat + typed event
    socket.on('roll:result', result => {
      dispatch('vtt:chat:message-received', {
        text: result.description,
        senderName: 'System',
        timestamp: Date.now(),
        breakdown: result.breakdown,
        splitId: result.splitId,
        trackIds: result.trackIds,
      });
      dispatch('vtt:roll:result', result);
    });

    // Bridge outgoing chat → socket, incoming → chat event
    const unsubChat = on('vtt:chat:message-sent', ({ text, senderName }) => {
      socket.emit('chat:message', { text, senderName });
    });
    socket.on('chat:message', payload => {
      dispatch('vtt:chat:message-received', { ...payload, text: stripDmTags(payload.text) });
      stopTyping(payload.senderName);
    });

    // Typing indicator — the typer heartbeats while typing, so a name expires on its own if the
    // "stopped" signal never arrives (disconnect, or a group move mid-sentence changed the audience).
    const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
    function stopTyping(name: string) {
      clearTimeout(typingTimers.get(name));
      typingTimers.delete(name);
      setTypers(prev => prev.filter(n => n !== name));
    }
    const unsubTyping = on('vtt:chat:typing', ({ typing }) => socket.emit('chat:typing', typing));
    const unsubCursor = on('vtt:cursor:send', ({ cursor }) => socket.emit('cursor:move', cursor));
    socket.on('cursor:move', payload => dispatch('vtt:cursor:received', payload));
    const unsubPing = on('vtt:ping:send', ({ ping }) => socket.emit('cursor:ping', ping));
    socket.on('cursor:ping', payload => dispatch('vtt:ping:received', payload));
    socket.on('chat:typing', ({ name, typing }) => {
      if (!typing) { stopTyping(name); return; }
      clearTimeout(typingTimers.get(name));
      typingTimers.set(name, setTimeout(() => stopTyping(name), 4000));
      setTypers(prev => prev.includes(name) ? prev : [...prev, name]);
    });

    // Replay persisted notes on join, bridge outgoing/incoming like chat
    socket.on('note:history', notes => {
      notes.forEach(note => dispatch('vtt:note:received', note));
      setHexNotes(notes.filter((n: NotePayload) => n.hex));
    });
    const unsubNoteAdd = on('vtt:note:add', payload => socket.emit('note:add', payload));
    socket.on('note:added', payload => {
      dispatch('vtt:note:received', payload);
      if (payload.hex) setHexNotes(prev => [...prev, payload]);
    });

    socket.on('session:state', setSessionActive);
    socket.on('storyboard:queue', setStoryboardQueue);
    socket.on('dm:thinking', setDmThinking);
    socket.on('combat:state', active => {
      setCombatActive(active);
      dispatch('vtt:combat:state', { active });
      if (!active) {
        setEncounter(null);
        fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
          .then(r => r.json())
          .then((c: Character) => onCharacterUpdateRef.current(c))
          .catch(() => {});
      }
    });
    socket.on('combat:turn', data => dispatch('vtt:combat:turn', data));
    socket.on('combat:cinematic', data => dispatch('vtt:combat:cinematic', data));
    socket.on('combat:initiative', entry => dispatch('vtt:combat:initiative', { entry }));
    socket.on('combat:turn:order', entries => dispatch('vtt:combat:turn:order', { entries }));
    socket.on('combat:attack:result', result => dispatch('vtt:combat:attack:result', result));
    socket.on('combat:spell:attack:result', result => dispatch('vtt:combat:spell:attack:result', result));
    socket.on('combat:spell:save:result', result => dispatch('vtt:combat:spell:save:result', result));
    socket.on('combat:effect:aura:start', data => dispatch('vtt:combat:effect:aura:start', data));
    socket.on('combat:effect:aura:end', data => dispatch('vtt:combat:effect:aura:end', data));
    socket.on('combat:effect:impact', data => dispatch('vtt:combat:effect:impact', data));
    socket.on('combat:damage:dealt', data => dispatch('vtt:combat:damage:dealt', data));
    socket.on('combat:spell:vfx', data => dispatch('vtt:combat:spell:vfx', data));
    socket.on('combat:concentration', data => dispatch('vtt:combat:concentration', data));
    socket.on('combat:mark', data => dispatch('vtt:combat:mark', data));
    socket.on('combat:raging', data => dispatch('vtt:combat:raging', data));
    socket.on('combat:invisible', data => dispatch('vtt:combat:invisible', data));
    socket.on('combat:player:damage', data => {
      dispatch('vtt:combat:player:damage', data);
      if (data.characterId === character.id) setPlayerHpState({ current: data.currentHp, max: data.maxHp, temp: data.tempHp });
      setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp, max: data.maxHp } }));
      if (data.currentHp <= 0) setDownPlayerNames(prev => new Set([...prev, data.characterName]));
      else setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    socket.on('combat:player:tempHp', data => {
      dispatch('vtt:combat:player:tempHp', data);
      if (data.characterId === character.id) setPlayerHpState(prev => prev ? { ...prev, temp: data.tempHp } : { current: character.currentHp ?? 0, max: character.maxHp ?? 0, temp: data.tempHp });
    });
    socket.on('combat:player:heal', data => {
      dispatch('vtt:combat:player:heal', data);
      if (data.characterId === character.id) setPlayerHpState(prev => ({ current: data.currentHp, max: data.maxHp, temp: prev?.temp }));
      setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp, max: data.maxHp } }));
      if (data.currentHp > 0) setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    socket.on('combat:player:slots', data => {
      dispatch('vtt:combat:player:slots', data);
      if (data.characterId === character.id) setSlotOverrides({ spellSlotsUsed: data.spellSlotsUsed, pactSlotsUsed: data.pactSlotsUsed });
    });
    socket.on('combat:downed:sync', ({ downNames, deadNames, deadCreatureIds: ids, players }) => {
      for (const p of players) {
        setPartyHp(prev => ({ ...prev, [p.name]: { current: p.currentHp, max: p.maxHp } }));
        if (p.id === character.id) setPlayerHpState({ current: p.currentHp, max: p.maxHp, temp: p.tempHp });
      }
      setDownPlayerNames(new Set(downNames));
      setDeadPlayerNames(prev => new Set([...prev, ...deadNames]));
      setDeadCreatureIds(new Set(ids));
    });
    socket.on('combat:death:save', data => dispatch('vtt:combat:death:save', data));
    socket.on('combat:defeat', () => { dispatch('vtt:combat:defeat', {}); setDefeated(true); });
    socket.on('party:dead', names => setDeadPlayerNames(new Set(names)));
    socket.on('party:revived', ({ characterName }) => {
      setDeadPlayerNames(prev => { const s = new Set(prev); s.delete(characterName); return s; });
      setDownPlayerNames(prev => { const s = new Set(prev); s.delete(characterName); return s; });
    });
    socket.on('session:kicked', () => leaveForLobby());
    socket.on('combat:player:dead', data => {
      dispatch('vtt:combat:player:dead', data);
      if (data.permanent && data.characterId === character.id) setPermadead(true);
      setDeadPlayerNames(prev => new Set([...prev, data.characterName]));
      setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    const unsubConsumableUsed = on('vtt:consumable:used', ({ item, characterId, targetName }) => {
      socket.emit('consumable:used', { characterId, itemId: item.id, ...(targetName ? { targetName } : {}) });
    });
    socket.on('consumable:heal:result', data => {
      dispatch('vtt:consumable:heal:result', data);
      if (data.characterId === character.id) setPlayerHpState(prev => ({ current: data.currentHp, max: data.maxHp, temp: prev?.temp }));
      setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp, max: data.maxHp } }));
      if (data.currentHp > 0) setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    socket.on('rest:result', data => {
      if (data.resting && data.currentHp != null && data.maxHp != null) {
        setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp!, max: data.maxHp! } }));
      }
      if (data.characterId !== character.id) return;
      if (data.resting && data.currentHp != null && data.maxHp != null) {
        setPlayerHpState(prev => ({ current: data.currentHp!, max: data.maxHp!, temp: prev?.temp }));
        if (data.spellSlotsUsed) setSlotOverrides({ spellSlotsUsed: data.spellSlotsUsed, pactSlotsUsed: data.pactSlotsUsed });
        if (data.resourceUses) setResourceOverrides(data.resourceUses);
        fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
          .then(r => r.json())
          .then((c: Character) => onCharacterUpdateRef.current(c))
          .catch(() => {});
      }
      dispatch('vtt:rest:result', data);
    });
    socket.on('creature:update', data => {
      dispatch('vtt:creature:update', data);
      if (data.effects.includes('Dead')) setDeadCreatureIds(prev => new Set([...prev, data.id]));
    });
    socket.on('combat:victory', data => {
      dispatch('vtt:combat:victory', data);
      setVictory(data);
    });
    // xp lands on kill, scores land on endCombat (~7s later) — both fire this once their write
    // actually completes, so the sheet's xp bar and Scores tab don't wait on an unrelated event.
    const unsubRefetch = on('vtt:character:refetch', () => {
      fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
        .then(r => r.json())
        .then((c: Character) => onCharacterUpdateRef.current(c))
        .catch(() => {});
    });
    socket.on('character:reward:update', ({ characterId }: { characterId: string }) => {
      if (characterId !== character.id) return;
      fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
        .then(r => r.json())
        .then((c: Character) => onCharacterUpdateRef.current(c))
        .catch(() => {});
    });
    socket.on('token:moved', (pos: TokenPosition) => {
      setTokenPositions(prev => ({ ...prev, [pos.tokenId]: { gx: pos.gx, gy: pos.gy, ...(pos.teleport && { teleport: true }) } }));
    });
    socket.on('encounter:generating', () => dispatch('vtt:encounter:generating', {}));
    socket.on('encounter:ready', enemies => { setEncounter(enemies); dispatch('vtt:encounter:ready', { enemies }); });
    socket.on('encounter:failed', () => dispatch('vtt:encounter:failed', {}));
    socket.on('session:recap', ({ text, senderName, checkRequests, splitId, trackIds, voiceAs }) => {
      dispatch('vtt:chat:message-received', { text: stripDmTags(text), senderName, timestamp: Date.now(), variant: 'recap', checkRequests, splitId, trackIds, voiceAs });
    });
    socket.on('combat:player:resources', data => dispatch('vtt:combat:player:resources', data));
    socket.on('rest:open', () => dispatch('vtt:rest:open', {}));
    socket.on('rest:progress', data => dispatch('vtt:rest:progress', data));
    socket.on('combat:reaction:offer', data => dispatch('vtt:combat:reaction:offer', data));
    socket.on('combat:reaction:close', data => dispatch('vtt:combat:reaction:close', data));
    socket.on('combat:alert:pause', data => dispatch('vtt:combat:alert:pause', data));
    socket.on('combat:alert:preview', data => dispatch('vtt:combat:alert:preview', data));
    socket.on('combat:alert:resolved', data => dispatch('vtt:combat:alert:resolved', data));
    socket.on('combat:alert:pause:end', () => dispatch('vtt:combat:alert:pause:end', {}));
    socket.on('combat:log', data => dispatch('vtt:combat:log', { kind: 'text', ...data }));
    socket.on('combat:roll', data => dispatch('vtt:combat:log', { kind: 'roll', timestamp: Date.now(), ...data }));
    socket.on('dungeon:generating', () => { setDungeonGenerating(true); setMapLoading(true); });
    // Generation threw server-side — dungeon:loaded is never coming, so drop the loading screen
    // (and the input lockout with it) instead of leaving the party stuck behind it.
    socket.on('dungeon:failed', () => { setDungeonGenerating(false); setMapLoading(false); });
    socket.on('dungeon:loaded', dungeon => {
      setDungeonGenerating(false);
      // Only a different map raises the screen — dungeon:loaded is also the rebroadcast channel for
      // a door opening or a room being marked visited, and those must not flash a loading screen
      // over a map that's been on the table for an hour.
      if (dungeonRef.current?.id !== dungeon.id) setMapLoading(true);
      // A different map entirely (this group walked into a dungeon or a combat arena, or out of
      // one) — drop the old map's tokens instead of merging, or its party lingers as ghosts on the
      // new floor. Compared against the ref, never inside the setDungeon updater: React runs
      // updaters during render, where a nested setState is dropped (which left the old map on
      // screen until the next interaction forced a re-render).
      if (dungeonRef.current && dungeonRef.current.id !== dungeon.id) setTokenPositions(dungeon.positions ?? {});
      dungeonRef.current = dungeon;
      setDungeon(dungeon);
      dispatch('vtt:dungeon:loaded', dungeon);
      loadRuntimeTilesets();
    });
    socket.on('dungeon:cleared', () => { dungeonRef.current = null; setDungeon(null); setTokenPositions({}); setMapLoading(false); });
    socket.on('quest:update', ({ quests: q, act: a, newQuests }: { quests: Quest[]; act: number; newQuests?: { id: string; name: string }[] }) => {
      setQuests(q);
      setAct(a);
      // Every quest change toasts: new ones (the server names them), and — diffed against the last
      // list this socket saw — ones completed or given a new log entry. The join-time list only seeds.
      const before = lastQuestsRef.current;
      lastQuestsRef.current = q;
      const notifs = [
        ...(newQuests ?? []).map(nq => ({ id: genId(), name: nq.name, label: 'New quest' })),
        ...(before ? q.flatMap(nq => {
          const old = before.find(o => o.id === nq.id);
          if (!old) return [];
          if (nq.status === 'resolved' && old.status !== 'resolved') return [{ id: genId(), name: nq.name, label: 'Quest complete' }];
          if (nq.log.length > old.log.length) return [{ id: genId(), name: nq.name, label: 'Quest updated' }];
          return [];
        }) : []),
      ];
      setQuestNotifications(prev => [...prev, ...notifs]);
      notifs.forEach(n => setTimeout(() => setQuestNotifications(prev => prev.filter(x => x.id !== n.id)), 8500));
    });
    socket.on('game:complete', ({ dungeonName, theme, threads }) => {
      const show = (roster: Character[]) => setCongrats({ dungeonName, ...(theme ? { theme } : {}), threads, roster });
      fetch(`${API}/api/campaigns/${character.campaignId}/party`)
        .then(r => r.json())
        .then(show)
        .catch(() => show([]));
    });
    socket.on('game:epilogue', ({ token, done }) => setEpilogue(prev => ({ text: prev.text + (token ?? ''), done: prev.done || !!done })));
    socket.on('game:left', requestLeave);
    socket.on('clock:update', ({ worldTimeSecs: t, calendar: c }) => { setWorldTimeSecs(t); if (c) setCalendar(c); });
    socket.on('groups:update', setPartyGroups);
    socket.on('map:state', setWorldMap);
    socket.on('town:state', setTownState);
    socket.on('map:route:preview', preview => setRoutePreviews(prev => ({ ...prev, [preview.player]: preview })));
    socket.on('map:location', setPlaceDetail);
    // A note written about the open place — refresh its panel so the note shows there too.
    socket.on('note:added', note => {
      if (note.locationSlug && selectedPlaceRef.current) socket.emit('map:location:get', { slug: selectedPlaceRef.current });
    });

    const unsubTokenMove = on('vtt:token:move', pos => {
      // The loading screen blocks new input, but a drag already in hand when it came up still
      // drops here — the server refuses it (fight still setting up), so don't move it locally either.
      if (generationLockedRef.current) return;
      socket.emit('token:move', pos);
      setTokenPositions(prev => ({ ...prev, [pos.tokenId]: { gx: pos.gx, gy: pos.gy } }));
    });
    const unsubTurnEnd      = on('vtt:combat:turn:end', () => socket.emit('combat:turn:end'));
    const unsubRestChoice   = on('vtt:rest:choice', payload => socket.emit('rest:choice', { ...payload, campaignId: character.campaignId, characterId: character.id }));
    const unsubRestCancel   = on('vtt:rest:cancel', () => socket.emit('rest:cancel', { campaignId: character.campaignId, characterId: character.id }));
    const unsubRestRequest  = on('vtt:rest:request', () => socket.emit('rest:open'));
    const unsubEscape       = on('vtt:condition:escape:attempt', payload => socket.emit('combat:condition:escape', payload));
    const unsubStand        = on('vtt:combat:stand', payload => socket.emit('combat:stand', payload));
    const unsubStudy        = on('vtt:combat:illusion:investigate', payload => socket.emit('combat:illusion:investigate', payload));
    const unsubMoveImage    = on('vtt:combat:illusion:move', payload => socket.emit('combat:illusion:move', payload));
    const unsubRelease      = on('vtt:combat:grapple:release', payload => socket.emit('combat:grapple:release', payload));
    const unsubLevelUp      = on('vtt:character:levelUp', payload => socket.emit('character:levelUp', payload));
    socket.on('character:levelUp:result', result => dispatch('vtt:character:levelUp:result', result));
    const unsubElevation    = on('vtt:combat:elevation:set', payload => socket.emit('combat:elevation:set', payload));
    const unsubDisengage    = on('vtt:combat:disengage', payload => socket.emit('combat:disengage', payload));
    const unsubStdAction    = on('vtt:combat:standardAction:used', payload => socket.emit('combat:standardAction:used', payload));
    const unsubUnlock       = on('vtt:combat:unlock:use', payload => socket.emit('combat:unlock:use', payload));
    const unsubAlertSelect  = on('vtt:combat:alert:select', payload => socket.emit('combat:alert:select', { ...payload, campaignId: character.campaignId }));
    const unsubAlertResolve = on('vtt:combat:alert:resolve', payload => socket.emit('combat:alert:resolve', { ...payload, campaignId: character.campaignId }));
    const unsubHealerKit    = on('vtt:combat:healerKit:use', payload => socket.emit('combat:healerKit:use', payload));
    const unsubDoorToggle   = on('vtt:door:toggle', ({ doorId }) => socket.emit('door:toggle', { campaignId: character.campaignId, doorId, characterName: character.name }));
    const unsubStairsUse    = on('vtt:stairs:use', ({ stairsId }) => socket.emit('stairs:use', { campaignId: character.campaignId, stairsId, characterName: character.name }));

    return () => {
      socketRef.current = null;
      socket.disconnect();
      unsubCheck();
      unsubSave();
      unsubCastExploration();
      unsubChat();
      unsubTyping();
      unsubCursor();
      unsubPing();
      typingTimers.forEach(clearTimeout);
      unsubNoteAdd();
      unsubTokenMove();
      unsubTurnEnd();
      unsubRestChoice();
      unsubRestCancel();
      unsubRestRequest();
      unsubEscape();
      unsubStand();
      unsubStudy();
      unsubMoveImage();
      unsubRelease();
      unsubLevelUp();
      unsubRefetch();
      unsubElevation();
      unsubDisengage();
      unsubStdAction();
      unsubUnlock();
      unsubAlertSelect();
      unsubAlertResolve();
      unsubHealerKit();
      unsubConsumableUsed();
      unsubDoorToggle();
      unsubStairsUse();
    };
  }, [character.name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => on('vtt:rest:open', () => {
    setJournalOpen(o => o && journalVariant === 'side' ? false : o);
  }), [journalVariant]);

  useEffect(() => on('vtt:combat:state', ({ active }) => {
    setCombatActive(active);
    if (active) setJournalOpen(false);
    if (!active) { setIsMyTurn(false); setVictory(null); setDefeated(false); setDeadCreatureIds(new Set()); setDownPlayerNames(new Set()); setPlayerHpState(null); setCompanions([]); setActiveBuffs([]); setElevations({}); }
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
  useEffect(() => on('vtt:combat:turn', ({ actorName }) => setIsMyTurn(actorName === character.name)), [character.name]);
  useEffect(() => on('vtt:combat:attack', ({ attackerId, attackerName, targetId, weapon, bonusSpell, bonusSpellDamageType, bonusSpellSlotLevel, isOffhand, actionType, useInspiration, unarmedMode, targetPart, cleave }) => {
    socketRef.current?.emit('combat:attack', { attackerId, attackerName, targetId, weapon, ...(bonusSpell ? { bonusSpell } : {}), ...(bonusSpellDamageType ? { bonusSpellDamageType } : {}), ...(bonusSpellSlotLevel ? { bonusSpellSlotLevel } : {}), ...(isOffhand ? { isOffhand } : {}), ...(actionType ? { actionType } : {}), ...(useInspiration ? { useInspiration } : {}), ...(unarmedMode ? { unarmedMode } : {}), ...(targetPart ? { targetPart } : {}), ...(cleave ? { cleave } : {}) });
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
  useEffect(() => on('vtt:combat:spell:attack', ({ casterId, casterName, targetIds, spell, slotLevel, chosenDamageType, targetPart }) => {
    socketRef.current?.emit('combat:spell:attack', { casterId, casterName, targetIds, spell, slotLevel, chosenDamageType, ...(targetPart ? { targetPart } : {}) });
  }), []);
  useEffect(() => on('vtt:combat:spell:cast', ({ casterId, casterName, spell, slotLevel, targetIds, chosenDamageType, chosenCommand, chosenSkill, chosenAbility, chosenMode, chosenFamiliar, originGx, originGy, aimGx, aimGy }) => {
    socketRef.current?.emit('combat:spell:cast', { casterId, casterName, spell, slotLevel, targetIds, chosenDamageType, chosenCommand, chosenSkill, chosenAbility, chosenMode, ...(chosenFamiliar ? { chosenFamiliar } : {}), ...(originGx !== undefined ? { originGx, originGy } : {}), ...(aimGx !== undefined ? { aimGx, aimGy } : {}) });
  }), []);
  useEffect(() => on('vtt:equipment:update', payload => {
    socketRef.current?.emit('character:equipment:update', payload);
  }), []);
  useEffect(() => on('vtt:inventory:move', payload => {
    socketRef.current?.emit('character:inventory:move', payload);
  }), []);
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
  useEffect(() => on('vtt:combat:turn', ({ actorName, speedMultiplier, speedBonusFt, buffs, resync, movementRemainingFt }) => {
    if (actorName !== character.name) return;
    setActiveBuffs(buffs ?? []);
    // A rejoin replay of the current turn must not refill movement already spent before the refresh.
    if (resync && movementRemainingFt !== undefined) {
      movementRef.current = movementRemainingFt;
      setMovementRemaining(movementRemainingFt);
      return;
    }
    applyMovement(() => Math.floor((speedFt(character) + (speedBonusFt ?? 0)) * (speedMultiplier ?? 1)));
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
    const inRoom = (x: number, y: number) => x >= room.x && x < room.x + room.width && y >= room.y && y < room.y + room.height && isFloor(x, y);
    const findFree = (targetX: number, targetY: number): { gx: number; gy: number } => {
      if (inRoom(targetX, targetY) && !used.has(key(targetX, targetY))) return { gx: targetX, gy: targetY };
      const maxRadius = Math.max(room.width, room.height);
      for (let r = 1; r <= maxRadius; r++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const x = targetX + dx, y = targetY + dy;
            if (x < room.x || x >= room.x + room.width || y < room.y || y >= room.y + room.height) continue;
            if (!isFloor(x, y)) continue;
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

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.repeat) return;
      if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) return;
      if (storyboardQueue) return; // cold-open cutscene playing — no shortcuts while it holds the screen
      if (generationLocked) return; // dungeon/encounter generating — same rule, the loading screen holds it
      const now = Date.now();
      if (e.code === 'Space') {
        if (now - lastSpaceRef.current < DOUBLE_TAP_MS) {
          setPaletteOpen(true);
          setPaletteOpens(n => n + 1);
          lastSpaceRef.current = 0;
        } else {
          lastSpaceRef.current = now;
        }
      } else if (e.key === 'q' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        setQuestLogOpen(o => !o);
      } else if (e.key === 'j' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        setJournalVariant('side');
        setJournalOpen(o => !o);
      } else if (e.key === 'n' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        setNotesOpen(o => !o);
      } else if (e.key === 't' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        setCalendarOpen(o => !o);
      } else if (e.key === 'g' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        // Same gate as the HUD button — splitting and rejoining only happens in play.
        if (sessionActive && canSplitParty) setGroupsOpen(o => !o);
      } else if (e.key === 's' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        dispatch('vtt:sheet:opened', { characterId: character.id });
      } else if (e.key === 'c' && now - lastSpaceRef.current < DOUBLE_TAP_MS) {
        lastSpaceRef.current = 0;
        setCombatLogWidgetOpen(o => !o);
      } else if (e.key === 'D' && e.shiftKey && debugMode) {
        setDevModalOpen(o => !o);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [journalOpen, storyboardQueue, sessionActive, canSplitParty, generationLocked, debugMode]);

  const paletteItems = [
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
      onSelect: () => socketRef.current?.emit('rest:open'),
    }] : []),
    {
      label: 'Party',
      description: 'Who is in the party, and who travels with it',
      onSelect: () => setPartyOpen(true),
    },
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
      label: 'Quest Log',
      description: 'Active quests and story progress',
      onSelect: () => setQuestLogOpen(true),
    },
    {
      label: 'Combat Log',
      description: 'Technical combat output',
      onSelect: () => setCombatLogOpen(true),
    },
    {
      label: 'Shortcuts',
      description: 'View keyboard shortcuts',
      onSelect: () => setShortcutsOpen(true),
    },
    sessionActive
      ? {
          label: 'End Session',
          description: 'Save notes and close the session',
          onSelect: () => socketRef.current?.emit('session:end', { campaignId: character.campaignId }),
        }
      : {
          label: 'Start Session',
          description: 'Begin session and get a recap from the Virtual DM',
          onSelect: () => socketRef.current?.emit('session:start', { campaignId: character.campaignId }),
        },
    {
      label: 'Leave',
      description: 'Disconnect and return to the main menu',
      onSelect: requestLeave,
    },
  ];

  const myDungeonPos = tokenPositions[character.name];
  const currentRoomName = dungeon && myDungeonPos
    ? dungeon.rooms.find(r => myDungeonPos.gx >= r.x && myDungeonPos.gx < r.x + r.width && myDungeonPos.gy >= r.y && myDungeonPos.gy < r.y + r.height)?.name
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
    heroicInspiration: inspirationOverride ?? character.heroicInspiration,
    pactWeapon,
    familiars,
  };

  const showBattleMap = combatActive || dungeon != null;
  const myTrack = partyGroups ? trackOf(partyGroups, character.name) : undefined;
  // In a town whose map isn't laid out yet, the hex map shows — but travel still waits on the DM.
  const inTown = !!worldMap && !!myTrack && !!trackTown(worldMap, myTrack);
  const emitRoutePreview = (hexes: Hex[]) => socketRef.current?.emit('map:route:preview', { hexes });

  return (
    <>
      {isTestBattleRun(character.campaignId) && !combatActive && <TestBattleOverlay campaignId={character.campaignId} />}
      {!showBattleMap && townState.town && (
        <TownMapCanvas
          player={character.name}
          town={townState.town}
          hub={townState.hub}
          myTrack={myTrack}
          party={[...new Set([character.name, ...mapAllyNames])].filter(n => !partyGroups || trackOf(partyGroups, n) === myTrack)}
          tokenUrls={tokenUrls}
          weather={skyVfx}
        />
      )}
      {!showBattleMap && !townState.town && worldMap && worldMapInfo && (
        <WorldMapCanvas
          map={worldMap}
          info={worldMapInfo}
          player={character.name}
          myTrack={myTrack}
          previews={Object.values(routePreviews).filter(p => p.track === myTrack)}
          selected={selectedPlace}
          detail={placeDetail?.slug === selectedPlace ? placeDetail : null}
          hexNotes={hexNotes}
          travelBlocked={!sessionActive ? 'Start the session to travel' : inTown ? 'You\'re in town — tell the DM where you\'re heading' : undefined}
          weather={skyVfx}
          onSelect={setSelectedPlace}
          onPreview={emitRoutePreview}
          onTravel={hexes => socketRef.current?.emit('map:travel', { hexes, forceEvent: forceEvents })}
          onSearch={() => socketRef.current?.emit('map:search', { forceEvent: forceEvents })}
          onAddNote={(text, hex) => dispatch('vtt:note:add', { text, authorName: character.name, ...(selectedPlace ? { locationSlug: selectedPlace } : hex ? { hex } : {}) })}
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
      {storyboardQueue && <StoryboardOverlay queue={storyboardQueue} onDone={() => setStoryboardQueue(null)} skippable={false} />}
      <PartyMemberOverlay characterId={viewingMemberId} campaignId={character.campaignId} onClose={() => setViewingMemberId(null)} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} header={<span className="palette-clock">{calendar ? `${formatCalendarDate(calendar, worldTimeSecs)}  •  ${formatClockTime(worldTimeSecs)}` : formatWorldTime(worldTimeSecs, '  •  ')}</span>} />
      <CharacterSheetOverlay
        character={liveCharacter}
        currentHp={playerHpState?.current} maxHp={playerHpState?.max} tempHp={playerHpState?.temp}
        sessionActive={sessionActive}
        onBattleMap={showBattleMap}
        goals={goals}
      />
      <JournalOverlay open={journalOpen} variant={journalVariant} onClose={() => setJournalOpen(false)} character={character} sessionActive={sessionActive} dead={selfDead} down={(playerHpState?.current ?? character.currentHp ?? 1) <= 0} dmThinking={dmThinking} typers={typers} liveSplitId={partyGroups ? activeSplit(partyGroups)?.id : undefined} />
      <QuestLog open={questLogOpen} onClose={() => setQuestLogOpen(false)} quests={quests} act={act} />
      <PartyOverlay open={partyOpen} onClose={() => setPartyOpen(false)} campaignId={character.campaignId} roster={Object.keys(partyCharacterIds)} portraitUrls={portraitUrls} dead={deadPlayerNames} />
      <CombatLogOverlay open={combatLogOpen} onClose={() => setCombatLogOpen(false)} showText={combatLogText} />
      <NotesOverlay open={notesOpen} onClose={() => setNotesOpen(false)} character={character} />
      <DevModal open={devModalOpen && debugMode} campaignId={character.campaignId} onClose={() => setDevModalOpen(false)} combatLogText={combatLogText} onCombatLogTextChange={setCombatLogText} forceEvents={forceEvents} onForceEventsChange={setForceEvents} />
      {!journalOpen && <ChatWidget />}
      {!combatActive && paletteOpens < 3 && <p className="menu-hint">Double tap Space to open Menu</p>}
      {victory && <VictoryScreen data={victory} onDismiss={() => setVictory(null)} />}
      {(defeated || permadead) && <DefeatScreen onDismiss={permadead ? leaveForLobby : () => setDefeated(false)} />}
      {congrats && (
        <CongratsScreen
          dungeonName={congrats.dungeonName}
          {...(congrats.theme ? { theme: congrats.theme } : {})}
          threads={congrats.threads}
          epilogue={epilogue.text}
          epilogueDone={epilogue.done}
          roster={congrats.roster}
          onBackToLobby={() => { socketRef.current?.disconnect(); window.location.href = `/${character.campaignId}/lobby`; }}
        />
      )}
      <AlertSwapSidebar character={liveCharacter} portraitUrls={portraitUrls} />
      <ReactionPrompt
        onRespond={(requestId, spellName) => socketRef.current?.emit('combat:reaction:respond', { requestId, spellName })}
        showDetailsByDefault={houseRules.reactionShowDetailsByDefault}
      />
      <ShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {calendar && sky && <CalendarOverlay open={calendarOpen} onClose={() => setCalendarOpen(false)} calendar={calendar} worldTimeSecs={worldTimeSecs} sky={sky} unit={houseRules.temperatureUnit} />}
      <RestModal character={liveCharacter} />
      <div className="item-notifications">
        {itemNotifications.map(n => (
          <div key={n.id} className="item-notification">
            <span className="item-notification-label">Item received</span>
            <span className="item-notification-name">{n.name}</span>
          </div>
        ))}
        {currencyNotifications.map(n => (
          <div key={n.id} className={`item-notification ${n.amount < 0 ? 'item-notification--currency-loss' : 'item-notification--currency'}`}>
            <span className="item-notification-label">{n.amount < 0 ? 'Currency spent' : 'Currency received'}</span>
            <span className="item-notification-name">{n.amount > 0 ? '+' : ''}{n.amount} {n.denom}</span>
          </div>
        ))}
        {questNotifications.map(n => (
          <div key={n.id} className="item-notification item-notification--quest">
            <span className="item-notification-label">{n.label}</span>
            <span className="item-notification-name">{n.name}</span>
          </div>
        ))}
        {errorNotifications.map(n => (
          <div key={n.id} className="item-notification item-notification--error">
            <span className="item-notification-name">{n.reason}</span>
          </div>
        ))}
      </div>
      {showLeaveConfirm && (
        <div className="modal-overlay" onClick={() => setShowLeaveConfirm(false)}>
          <dialog className="modal" open onClick={e => e.stopPropagation()}>
            <h2 className="modal-title">Adventure still ongoing</h2>
            <p className="modal-hint">Your adventure is still ongoing, would you like to end the session and leave?</p>
            <div className="modal-actions">
              <Button variant="outline" color="secondary" onClick={() => setShowLeaveConfirm(false)}>Cancel</Button>
              <Button onClick={() => {
                socketRef.current?.emit('session:end', { campaignId: character.campaignId });
                setTimeout(() => { socketRef.current?.disconnect(); window.location.href = '/'; }, 400);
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
        dungeonName={ending.dungeonName}
        {...(ending.theme ? { theme: ending.theme } : {})}
        threads={ending.threads}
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
