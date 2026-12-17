import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { DockviewApi } from 'dockview-react';
import { io, type Socket } from 'socket.io-client';
import { GM_SENDER, PERMANENT_GROUP_TRACKS, areaOn, chronicleKey, isWorldMapPoint, type AiArea, type ChronicleRef, type GmTreeItem, type GmTreeKind, type ChatPayload, type ClientToServerEvents, type Dungeon, type GmPaletteProp, type GmScenes, type GmState, type GroupColor, type SpellAcEffect, type TownMap, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { useAppMeta } from '../AppMetaContext.tsx';
import { setSessionRunning } from '../sessionControl.ts';
import GmBar from './GmBar.tsx';
import AiSections from './AiSections.tsx';
import GmMap from './GmMap.tsx';
import GmCreatureSheet from './GmCreatureSheet.tsx';
import GmBossControls from './GmBossControls.tsx';
import WorldEditor from './WorldEditor.tsx';
import GmItemBuilder from './GmItemBuilder.tsx';
import GmCatalog from './GmCatalog.tsx';
import DiscordBotPanel from '../DiscordBotPanel.tsx';
import SettlementNotes from './SettlementNotes.tsx';
import GmNpcs from './GmNpcs.tsx';
import GmNpcsAi from './GmNpcsAi.tsx';
import { useWorldEditor } from './useWorldEditor.ts';
import { useEncounterDesign } from './useEncounterDesign.ts';
import { useGmStoryboards } from './GmStoryboards.tsx';
import GmWorldCanvas from './GmWorldCanvas.tsx';
import WorldMapEditor from './WorldMapEditor.tsx';
import { useWorldMapEditor } from './useWorldMapEditor.ts';
import GmTownCanvas from './GmTownCanvas.tsx';
import GmTree from './GmTree.tsx';
import Chronicle from './Chronicle.tsx';
import { GRAPH_START, type GraphLook } from './ChronicleGraph.tsx';
import EntityRecord from './EntityRecord.tsx';
import GmParty from './GmParty.tsx';
import { useRecordTrail } from './useRecordTrail.ts';
import GmDock, { type GmWindowBody } from './GmDock.tsx';
import { openWindow, type GmWindowId } from './gmWindows.ts';
import TownEditor from './TownEditor.tsx';
import { TOWN_START, type TownHand } from './townPress.ts';
import GmFightEnd from './GmFightEnd.tsx';
import EncounterDesign from './EncounterDesign.tsx';
import RunEncounter from './RunEncounter.tsx';
import GmCombatLog from './GmCombatLog.tsx';
import { useCombatLogEntries } from '../combatLogEntries.tsx';
import Rewards, { type PartyMember } from './Rewards.tsx';
import RequestCheck from './RequestCheck.tsx';
import { useGmFight } from './useGmFight.ts';
import { useArenaEditor } from './useArenaEditor.ts';
import { loadRuntimeTilesets } from '../dungeonThemes.ts';
import ScenePicker from './ScenePicker.tsx';
import PickStart from './PickStart.tsx';
import { useHeld } from './useHeld.ts';
import { createItem } from './gmTreeActions.ts';
import ArenaEditor from './ArenaEditor.tsx';
import ArenaPreview from './ArenaPreview.tsx';
import type { LibraryArena } from './ArenaLibrary.tsx';
import { gmFetch } from './gmFetch.ts';
import { clearGmLogin, readGmToken } from './gmLogin.ts';
import type { GmCamera } from '../canvasPress.ts';
import '../styles/co-gm.css';

const API = `http://${window.location.hostname}:3001`;

type Line = Pick<ChatPayload, 'text' | 'senderName' | 'timestamp'>;

/** What each form already shows of its record: left out of the record beside it. */
const NPC_FORM = { facts: ['Role', 'Race', 'Gender', 'Occupation', 'Found at', 'Personality', 'Motivation', 'Secret', 'Faction', 'Cross-faction tie'], sections: ['Profile'] };
const FACTION_FORM = { facts: ['Region', 'Seat', 'Goals', 'Methods'], sections: ['Profile'] };
const HERO_SHEET = { facts: ['Species', 'Class', 'Level'] };
const QUEST_FORM = { facts: ['Status'], sections: ['The job'] };

/** /:campaignId/gm — the GM's seat in a co-GM game (docs/CO-GM.md). No character: the socket is the GM's, proven by
 * the login cookie (web) or by being the host machine (desktop), and hears everything the table says. */
export default function GmGamePage({ campaignId }: { campaignId: string }) {
  const { platform } = useAppMeta();
  const socketRef = useRef<Socket | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [state, setState] = useState<GmState | null>(null);
  const [sessionRunning, setRunning] = useState(false);
  const [refused, setRefused] = useState(false);
  const [party, setParty] = useState<PartyMember[]>([]);
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const { attach, ...fight } = useGmFight();
  // The scene editor (chunk 2b, the Scenes tab): the library scene open in it (off the table), and the saved scenes.
  const [libraryArena, setLibraryArena] = useState<Dungeon | null>(null);
  // Held on this device (useHeld): the library scene open, and the settlement, opened again on a reload.
  const [heldScene, setHeldScene] = useHeld<string | null>(campaignId, 'scenes:open', null);
  const heldSceneRef = useRef(heldScene);
  const [heldTown, setHeldTown] = useHeld<string | null>(campaignId, 'town:open', null);
  const openLibrary = (arena: Dungeon | null) => { setLibraryArena(arena); setHeldScene(arena?.id ?? null); };
  // The tileset manifest, for a library scene's tiles too: no table map may ever load (useGmFight loads it with one).
  useEffect(() => { void loadRuntimeTilesets(); }, []);
  const [arenas, setArenas] = useState<LibraryArena[]>([]);
  // Scenes (chunk 4c): every one, and where each group is.
  const [scenes, setScenes] = useState<GmScenes | null>(null);
  // Bumped when an encounter is saved or deleted: the sidebar's Run an Encounter fetches the list again.
  const [encountersSaved, setEncountersSaved] = useState(0);
  // The windows (docs/CO-GM.md, Windows): the dock, and which are showing (the front tab of each stack).
  const dockRef = useRef<DockviewApi | null>(null);
  const [showing, setShowing] = useState<GmWindowId[]>([]);
  const pickRef = useRef<(id: GmWindowId) => void>(() => {});
  // Up front, and picked: the Context window shows its tools even if it was already showing.
  const show = (id: GmWindowId) => { if (dockRef.current) openWindow(dockRef.current, id); pickRef.current(id); };
  // The world map (chunk 4a) and the open town (chunk 4b), as last sent.
  const [worldMap, setWorldMap] = useState<WorldMapState | null>(null);
  const [town, setTown] = useState<{ slug: string; town: TownMap } | null>(null);
  const [peopleMoved, setPeopleMoved] = useState(0);
  const [townHand, setTownHand] = useState<TownHand>(TOWN_START);
  const cameraRef = useRef<GmCamera | null>(null);
  const shown = libraryArena ?? fight.dungeon;
  const editor = useArenaEditor(campaignId, shown, ops => shown && send('gm:arena:edit', { mapId: shown.id, ops }));
  const pickProp = editor.set;
  const aiOn = (area: AiArea) => !!state && areaOn(state, area);

  useEffect(() => {
    void gmFetch<LibraryArena[]>(campaignId, 'arenas', platform).then(list => {
      setArenas(list);
      // A held scene since deleted: not opened again.
      setHeldScene(h => (h && !list.some(a => a.id === h) ? null : h));
    }, () => {});
  }, [campaignId, platform, setHeldScene]);

  useEffect(() => {
    void fetch(`${API}/api/campaigns/${campaignId}/party`).then(r => r.json()).then((chars: PartyMember[]) => setParty(chars.map(c => ({ id: c.id, name: c.name, level: c.level }))), () => {});
  }, [campaignId]);

  useEffect(() => {
    const gmToken = readGmToken(campaignId);
    const socket = io(API, { auth: { campaignId, gm: true, ...(gmToken ? { gmToken } : {}) }, withCredentials: platform === 'web' }); // desktop's socket CORS is cookie-less (sessionControl.ts)
    socketRef.current = socket;
    const add = (line: Line) => setLines(l => [...l, line]);
    let retried = false;
    socket.on('chat:history', (history: Line[]) => setLines(history));
    socket.on('chat:message', (m: Line) => add(m));
    socket.on('session:recap', (m: { text: string; senderName: string }) => add({ ...m, timestamp: Date.now() }));
    // A player's check or save comes as its own event, not a chat line: the GM reads it here and says how it went.
    socket.on('roll:result', (r: { description: string }) => add({ text: r.description, senderName: 'Roll', timestamp: Date.now() }));
    socket.on('gm:state', (s: GmState) => setState(s));
    // A spell holding a hero's AC up (Mage Armor, Shield): on their sheet in the Party window.
    socket.on('character:acEffects', ({ characterId, effects }: { characterId: string; effects: SpellAcEffect[] }) => setAcEffects(m => ({ ...m, [characterId]: effects })));
    socket.on('session:state', (on: boolean) => setRunning(on));
    socket.on('gm:arena', (arena: Dungeon | null) => { setLibraryArena(arena); setHeldScene(arena?.id ?? null); });
    socket.on('gm:arenas', (list: LibraryArena[]) => setArenas(list));
    socket.on('gm:scenes', (board: GmScenes) => setScenes(board));
    socket.on('gm:world', (m: WorldMapState | null) => setWorldMap(m));
    socket.on('gm:town', (t: { slug: string; town: TownMap }) => { setTown(t); setHeldTown(t.slug); });
    // Someone's Found at changed, or their token did on a library scene or town, by something done elsewhere.
    socket.on('gm:npcs:changed', (c: { arena?: Dungeon; town?: { slug: string; town: TownMap } }) => {
      if (c.arena) setLibraryArena(a => (a?.id === c.arena!.id ? c.arena! : a));
      // A new object either way: the open town's People here is read again.
      setTown(t => t && (t.slug === c.town?.slug ? c.town : { ...t }));
      setPeopleMoved(n => n + 1);
    });
    // A prop the AI just drew: in hand, ready to place.
    socket.on('gm:prop', (prop: GmPaletteProp) => pickProp({ tool: 'prop', prop }));
    const detach = attach(socket);
    if (heldSceneRef.current) socket.emit('gm:arena:open', { arenaId: heldSceneRef.current });
    socket.on('connect_error', (err: Error) => {
      // A lapsed 15-minute login: refresh it once and sit down again.
      if (err.message === 'TOKEN_EXPIRED' && !retried) {
        retried = true;
        void fetch(`${API}/api/auth/refresh`, { method: 'POST', credentials: 'include' }).then(() => socket.connect(), () => setRefused(true));
        return;
      }
      // Only the server's own refusals (socketHandlers/index.ts) mean "not the GM"; a dropped connection (the API
      // restarting) is retried by socket.io on its own.
      if (err.message !== 'unauthorized' && err.message !== 'TOKEN_EXPIRED') return;
      // A lobby login another GM login replaced: drop it, so the lobby asks for the password again.
      if (err.message === 'unauthorized') clearGmLogin(campaignId);
      setRefused(true);
    });
    return () => { detach(); socket.close(); };
  }, [campaignId, platform, attach, pickProp, setHeldScene, setHeldTown]);

  const send = (event: keyof ClientToServerEvents, payload?: unknown) => {
    fight.clearRefusal();
    socketRef.current?.emit(event, payload as never);
  };
  const worldEditor = useWorldMapEditor(send, worldMap);
  // The NPCs tab: its grid and the sidebar's form share one editor, on people.
  const reveal = (key: string, players: string[]) => send('gm:codex:reveal', { key, players });
  const npcs = useWorldEditor(campaignId, platform, reveal, 'npc');
  // A person put somewhere (gm:town back, or gm:npcs:changed): the NPC grid and form read their Found at again, and the
  // places, as one may have been made for them.
  const refreshNpcs = npcs.refresh;
  useEffect(() => { if (town || peopleMoved) { void refreshNpcs('npc'); void refreshNpcs('location'); } }, [town, peopleMoved, refreshNpcs]);
  // The factions (NPCs and Factions) and the lore (World Map) editors, held here so the folder tree can open a faction,
  // and the world map's Factions layer reads the factions as last saved.
  const factionEd = useWorldEditor(campaignId, platform, reveal, 'faction');
  const loreEd = useWorldEditor(campaignId, platform, reveal, 'lore');
  const factions = factionEd.lists.faction;
  // Encounter Design's state, held here so the folder tree can open an encounter in it.
  const encounterDesign = useEncounterDesign(campaignId, platform);
  // The fight's log, kept here: the Combat Log window is drawn only while it's showing.
  const combatLog = useCombatLogEntries(true);
  const storyboards = useGmStoryboards({ campaignId, platform });
  // Records (docs/CO-GM.md): the one opened last (lit on the graph), the one shown beside the graph (it has no window of
  // its own), the hero open in the Party window, a quest for the quest editor to open, and how the graph was left.
  const [lit, setLit] = useState<string | null>(null);
  const [besideGraph, setBesideGraph] = useState<string | null>(null);
  const [acEffects, setAcEffects] = useState<Record<string, SpellAcEffect[]>>({});
  const [partyHero, setPartyHero] = useState<string | null>(null);
  const [wantedQuest, setWantedQuest] = useState<string | null>(null);
  const [graphLook, setGraphLook] = useState<GraphLook>(GRAPH_START);
  const tracks = [...new Set<GroupColor>([...PERMANENT_GROUP_TRACKS, ...Object.keys(worldMap?.groupHexes ?? {}) as GroupColor[]])];
  // The world map is asked for whenever its window or the Settlements' comes up.
  const mapShowing = showing.includes('world') || showing.includes('town');
  useEffect(() => { if (mapShowing) send('gm:world:get'); }, [mapShowing]); // eslint-disable-line react-hooks/exhaustive-deps
  // A town asked for by the GM (or the folder tree): the Settlements tab then doesn't open on the party's own.
  const townAsked = useRef(false);
  const pickTown = (slug: string) => { townAsked.current = !!slug; setTownHand(h => ({ ...h, selected: null, npc: null, draft: [] })); if (slug) send('gm:town:get', { slug }); };
  const setHand = (patch: Partial<TownHand>) => setTownHand(h => ({ ...h, ...patch }));
  // The settlement held from last time, opened again (ahead of the party's own).
  useEffect(() => { if (heldTown) pickTown(heldTown); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const editTown = (ops: unknown[]) => town && send('gm:town:edit', { slug: town.slug, ops });
  // The Settlements window opens on the town a group is in, once the map says which.
  const partyTown = Object.values(worldMap?.towns ?? {})[0];
  const townShowing = showing.includes('town');
  useEffect(() => {
    if (townShowing && !town && partyTown && !townAsked.current) pickTown(partyTown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [townShowing, partyTown]);
  /** A token clicked on the map is the target: a player's token is keyed by name there, their fighter by id. */
  const pick = (key: string) => {
    const entry = fight.order.find(e => e.id === key || (e.isPlayer && e.name === key));
    if (entry) setTarget({ id: entry.id, name: entry.name });
  };
  // A fight starting (the GM's, or one the story opened) brings up its controls in the Context window, with the Game's
  // map up front (stacked with Encounter Design, the map would be hidden behind it).
  useEffect(() => {
    if (!fight.inFight) return;
    show('combat');
    show('game');
    pickRef.current('combat');
  }, [fight.inFight]); // eslint-disable-line react-hooks/exhaustive-deps
  const library = {
    onNew: (name: string) => send('gm:arena:new', { name }),
    onOpen: (arenaId: string) => send('gm:arena:open', { arenaId }),
    onDelete: (arenaId: string) => { send('gm:arena:delete', { arenaId }); if (libraryArena?.id === arenaId) openLibrary(null); },
    onSave: (mapId: string, name: string) => send('gm:arena:save', { mapId, name }),
    onBack: () => openLibrary(null),
  };
  // The folder tree (docs/CO-GM.md, Folders): fetched again whenever a list it shows changes here; the folder last
  // clicked in it filters the NPC grid.
  const [treeBump, setTreeBump] = useState(0);
  const bumpTree = () => setTreeBump(n => n + 1);
  // A session starting or ending too: an ended one is a new record.
  useEffect(bumpTree, [arenas, encountersSaved, npcs.lists.npc, factions, sessionRunning]);
  const [npcFolder, setNpcFolder] = useState<{ path: string; keys: string[] } | null>(null);
  /** The folder tree made, renamed or deleted one: the lists that show that kind read again. A scene's come back over
   * the socket (gm:arenas), which bumps the tree itself. */
  const treeChanged = (kind: GmTreeKind) => {
    if (kind === 'npc') void npcs.refresh('npc');
    if (kind === 'faction') void factionEd.refresh('faction');
    if (kind === 'poi' || kind === 'settlement') void npcs.refresh('location');
    if (kind === 'encounter') setEncountersSaved(n => n + 1);
    if (kind !== 'scene') bumpTree();
  };
  /** Anything on file, opened in its own window, its record with it: from Folders, a dot on the graph or a record's link.
   * One with no window (a nemesis, a session, a building inside a town) shows its record beside the graph. */
  const openRef = (ref: ChronicleRef) => {
    setLit(chronicleKey(ref));
    if (ref.kind === 'npc') { show('npcs'); void npcs.open(ref.id); return; }
    if (ref.kind === 'faction') { show('npcs'); void factionEd.open(ref.id); return; }
    if (ref.kind === 'hero') { show('party'); setPartyHero(ref.id); return; }
    if (ref.kind === 'quest') { show('catalog'); setWantedQuest(ref.id); return; }
    if (ref.opens === 'settlement') { show('town'); pickTown(ref.id); return; }
    if (ref.opens === 'poi') {
      show('world');
      // On the map: picked with Select. Not yet: in hand to pin.
      worldEditor.set(worldMap && isWorldMapPoint(worldMap, ref.id) ? { layer: 'world', tool: 'select', selected: ref.id, group: '' } : { layer: 'world', tool: 'poi', poi: ref.id });
      return;
    }
    setBesideGraph(chronicleKey(ref));
    // Its record is all there is to see, and it's in Context: brought up too.
    if (dockRef.current) openWindow(dockRef.current, 'context');
    show('chronicle');
  };
  /** A folder-tree item as the thing on file it is (a settlement or point of interest is a place); null: no record. */
  const refOf = ({ kind, id, name }: GmTreeItem): ChronicleRef | null => {
    if (kind === 'scene' || kind === 'encounter') return null;
    return kind === 'settlement' || kind === 'poi' ? { kind: 'location', id, name, opens: kind } : { kind, id, name };
  };
  const openItem = (item: GmTreeItem) => {
    const ref = refOf(item);
    if (ref) openRef(ref);
    else if (item.kind === 'scene') { show('scenes'); library.onOpen(item.id); }
    else { show('combat'); void encounterDesign.load(item.id); }
  };
  const trail = useRecordTrail(openRef);
  const record = (of: string, hide?: ComponentProps<typeof EntityRecord>['hide']) => (
    <EntityRecord campaignId={campaignId} platform={platform} of={of} version={treeBump} trail={trail} {...(hide ? { hide } : {})} />
  );
  // The place the World Map's tool is on: picked on the map, or in hand to pin.
  const { tool: worldTool, selected: worldPicked, poi: worldPoi } = worldEditor.hand;
  const worldPlace = worldTool === 'select' ? worldPicked : worldTool === 'poi' ? worldPoi : '';
  const showOnGraph = (item: GmTreeItem) => { const ref = refOf(item); if (ref) { setLit(chronicleKey(ref)); show('chronicle'); } };
  const turn = fight.inFight ? fight.turn : null;
  const block = turn ? fight.encounter?.find(e => e.id === turn.id) : undefined;

  // The scene editor draws on the Game's map while the Scenes window is up: a library scene there, else the table's.
  const editing = showing.includes('scenes');
  /** A person dropped on a scene from Folders stands there, picked if the scene editor is up (it hides and moves them). */
  const standNpc = (map: Dungeon | null, inEditor: boolean) => (npc: string, { gx, gy }: { gx: number; gy: number }) => {
    if (!map) return;
    const id = crypto.randomUUID();
    // Their name and face are the server's to fill in.
    send('gm:arena:edit', { mapId: map.id, ops: [{ op: 'place', entity: { id, type: 'npc', npc, name: npc, x: gx, y: gy, discovered: true, ...(inEditor ? { layerId: editor.state.layerId } : {}) } }] });
    if (inEditor) editor.set({ tool: 'select', selectedId: id });
  };
  // The map the scene editor works on: drawn in the Game window when it's showing, else in the Scenes window itself
  // (stacked behind the Scenes tab, the Game can't show it). Only one is drawn: they share the camera.
  const editMap = shown ? (
    <>
      <GmMap campaignId={campaignId} fight={fight} map={shown} offTable={!!libraryArena} onPick={pick} edit={editor.onPress} pen={editor.state.tool !== 'select'} cameraRef={cameraRef} onNpc={standNpc(shown, true)} />
      <ArenaPreview cameraRef={cameraRef} preview={editor.preview} selected={editor.selected} />
    </>
  ) : <div className="gm-map" />;
  const players = party.map(p => p.name);
  const heroOpen = partyHero ?? party[0]?.id;
  const bodies: Partial<Record<GmWindowId, GmWindowBody>> = {
    game: {
      main: editing ? editMap : <GmMap campaignId={campaignId} fight={fight} map={fight.dungeon} offTable={false} onPick={pick} cameraRef={cameraRef} onNpc={standNpc(fight.dungeon, false)} />,
      // Its tools: the scene picker (the chat, rewards and logs have windows; checks are asked from the bar).
      tools: scenes ? <ScenePicker board={scenes} send={send} /> : undefined,
    },
    adventure: {
      tools: (
        <section className="gm-panel gm-adventure-log" aria-label="Adventure log">
          <div className="gm-feed" aria-live="polite">
            {lines.length === 0 && <p className="gm-empty">Nothing said yet.</p>}
            {lines.map((l, i) => (
              <div key={`${l.timestamp}-${i}`} className={`gm-line ${l.senderName === GM_SENDER ? 'gm-line--gm' : ''}`}>
                <span className="gm-line-sender">{l.senderName}</span>
                <span className="gm-line-text">{l.text}</span>
              </div>
            ))}
          </div>
        </section>
      ),
    },
    rewards: {
      tools: <Rewards campaignId={campaignId} platform={platform} party={party} onGive={gift => send('gm:give', gift)}
        onAward={(characterIds, amount) => send('gm:xp', { characterIds, amount })} />,
    },
    combatlog: { tools: <GmCombatLog entries={combatLog} /> },
    folders: {
      tools: <GmTree campaignId={campaignId} platform={platform} version={treeBump} onOpen={openItem} onFolder={setNpcFolder}
        actions={{ campaignId, platform, send }} onChanged={treeChanged} onGraph={showOnGraph} />,
    },
    combat: fight.inFight ? {
      tools: (
        <>
          {turn && (
            <GmCreatureSheet
              turn={turn} block={block} target={target}
              onAttack={attack => target && send('gm:creature:attack', { id: turn.id, attack, targetId: target.id })}
              onAction={actionId => target && send('gm:creature:action', { id: turn.id, actionId, targetId: target.id })}
              onReady={name => send('gm:creature:setpiece', { id: turn.id, name })}
              onAuto={() => send('gm:creature:auto', { id: turn.id })}
              onEnd={() => send('gm:turn:end')}
            />
          )}
          {fight.encounter?.filter(e => e.isBoss && (e.setbacks?.length || e.legendaryActions)).map(boss => (
            <GmBossControls
              key={boss.id} boss={boss} target={target}
              onSetback={() => send('gm:boss:setback', { id: boss.id })}
              onLegendary={(option, targetId) => send('gm:creature:legendary', { id: boss.id, option, targetId })}
            />
          ))}
          <GmFightEnd onEnd={how => send('gm:fight:end', { how })} />
        </>
      ),
    } : {
      mainClass: 'gm-pane gm-encounter',
      main: <EncounterDesign campaignId={campaignId} platform={platform} d={encounterDesign} ai={{ encounters: aiOn('encounters'), portraits: aiOn('creaturePortraits') }} onSaved={() => setEncountersSaved(n => n + 1)} />,
      tools: (
        <>
          <RunEncounter key={encountersSaved} campaignId={campaignId} platform={platform} arenas={arenas}
            onStart={(encounterId, arenaId) => send('gm:fight:start', { picks: [{ encounterId, count: 1 }], ...(arenaId ? { arenaId } : {}) })} />
        </>
      ),
    },
    party: {
      // Read again on whatever the table says or rolls: that's when a hero's hit points, coin and things change.
      main: <GmParty campaignId={campaignId} version={`${treeBump}/${lines.length}/${combatLog.length}`} acEffects={acEffects} open={partyHero} onOpen={setPartyHero} />,
      // What play wrote about the open one, and its links.
      tools: heroOpen ? record(`hero/${heroOpen}`, HERO_SHEET) : undefined,
    },
    npcs: {
      // The grids and the open one's form in the window itself; its AI tools in Context (Max, 2026-12-11).
      main: <GmNpcs npcs={npcs} factions={factionEd} people={npcFolder ? npcs.lists.npc.filter(p => npcFolder.keys.includes(`npc/${p.slug}`)) : npcs.lists.npc}
        folder={npcFolder?.path ?? null} onAll={() => setNpcFolder(null)} players={players}
        record={of => record(of, of.startsWith('npc/') ? NPC_FORM : FACTION_FORM)} />,
      tools: <GmNpcsAi npcs={npcs} factions={factionEd} npcsOn={aiOn('npcs')} factionsOn={aiOn('factions')} portraitsOn={aiOn('creaturePortraits')} />,
    },
    town: {
      // None open: make one or pick one, as Scenes (Max, 2026-12-12).
      ...(town ? {} : { mainClass: 'gm-pane' }),
      main: town ? <GmTownCanvas town={town.town} map={worldMap} hand={townHand} setHand={setHand} onOps={editTown} people={npcs.lists.npc}
          onResident={(at, npc) => send('gm:town:resident', { slug: town.slug, at, npc, here: true })} />
        : <PickStart campaignId={campaignId} platform={platform} version={treeBump} kind="settlement" noun="Settlement" onOpen={pickTown}
          onNew={name => createItem({ campaignId, platform, send }, 'settlement', name).then(slug => { bumpTree(); if (slug) pickTown(slug); })} />,
      tools: (
        <>
          <TownEditor campaignId={campaignId} platform={platform} map={worldMap} town={town} hand={townHand} setHand={setHand} aiOn={aiOn('places')}
            send={send} onPick={pickTown} onSaved={bumpTree} />
          {town && <SettlementNotes campaignId={campaignId} platform={platform} slug={town.slug} />}
          {town && record(`location/${town.slug}`)}
        </>
      ),
    },
    world: {
      main: <GmWorldCanvas map={worldMap} onHex={worldEditor.onHex} onUndo={worldEditor.undo} onRelease={worldEditor.onRelease} picked={worldEditor.picked} selecting={worldEditor.hand.tool === 'select'} layer={worldEditor.hand.layer} onLayer={worldEditor.setLayer} factions={factions} />,
      tools: (
        <>
          <WorldMapEditor campaignId={campaignId} platform={platform} map={worldMap} editor={worldEditor} aiOn={aiOn('places')} tracks={tracks}
            scenes={scenes?.scenes ?? arenas} factions={factions} onPlacesSaved={bumpTree} send={send} />
          {worldPlace && record(`location/${worldPlace}`)}
          <WorldEditor w={loreEd} players={players} />
        </>
      ),
    },
    scenes: {
      // No scene open: make one or pick one (Max, 2026-12-12). Else the map, when the Game window can't show it.
      ...(shown ? {} : { mainClass: 'gm-pane' }),
      main: !shown ? <PickStart campaignId={campaignId} platform={platform} version={treeBump} kind="scene" noun="Scene" onNew={library.onNew} onOpen={library.onOpen} />
        : showing.includes('game') ? undefined : editMap,
      tools: shown ? (
        <ArenaEditor
          campaignId={campaignId} platform={platform} map={shown} editor={editor} arenas={arenas} offTable={!!libraryArena}
          send={ops => send('gm:arena:edit', { mapId: shown.id, ops })}
          onUndo={() => send('gm:arena:undo', { mapId: shown.id })}
          library={library}
          ai={{
            scenesOn: aiOn('scenes'), propsOn: aiOn('propArt'),
            onBuild: (brief, width, height) => send('gm:arena:ai:build', { brief, width, height }),
            onDress: brief => send('gm:arena:ai:dress', { mapId: shown.id, brief }),
            onDrawProp: prop => send('gm:arena:ai:prop', prop),
          }}
        />
      ) : undefined,
    },
    catalog: { mainClass: 'gm-pane', main: <GmCatalog campaignId={campaignId} platform={platform} aiOn={aiOn('quests')} wanted={wantedQuest} onWantedOpen={() => setWantedQuest(null)}
      onSaved={bumpTree} record={id => record(`quest/${id}`, QUEST_FORM)} /> },
    // The graph; beside it, in Context, the record of one with no window of its own, and the Discord bot's link, whose
    // recordings become the sessions here.
    chronicle: {
      main: <Chronicle campaignId={campaignId} platform={platform} version={treeBump} current={lit} look={graphLook} onLook={setGraphLook} onOpen={openRef} onRefresh={bumpTree} />,
      tools: (
        <>
          {besideGraph ? record(besideGraph) : <p className="gm-hint">Pick a nemesis or session and its record shows here. Anything else opens in its own window.</p>}
          <section className="gm-panel gm-record">
            <h2 className="gm-panel-title">Discord Bot</h2>
            <DiscordBotPanel campaignId={campaignId} platform={platform} />
          </section>
        </>
      ),
    },
    ai: { tools: state ? <AiSections gm={state} onSection={(group, on) => send('gm:ai', { group, on })} onArea={(area, on) => send('gm:ai:area', { area, on })} /> : undefined },
    storyboards: { main: storyboards.builder, tools: storyboards.list },
    items: { mainClass: 'gm-pane', main: <GmItemBuilder campaignId={campaignId} platform={platform} partyLevel={Math.max(1, ...party.map(p => p.level ?? 1))} /> },
  };

  if (refused) {
    return (
      <div className="gm-page">
        <p className="gm-refused">Only this game&apos;s GM can sit here: the account that made it, or the machine running it.</p>
        <Button variant="outline" navigate={`/${campaignId}/lobby`}>Back to the Lobby</Button>
      </div>
    );
  }

  return (
    <div className="gm-page">
      <header className="gm-header">
        <div className="gm-header-row">
          <h1 className="gm-title">GM Seat</h1>
          <Button variant="outline" color="secondary" navigate={`/${campaignId}/lobby`}>&larr; Lobby</Button>
        </div>
        {fight.refusal && <p className="gm-refusal" role="alert">{fight.refusal}</p>}
      </header>
      <GmDock campaignId={campaignId} bodies={bodies} onApi={(api, pick) => { dockRef.current = api; pickRef.current = pick; }} onShowing={setShowing} />
      <GmBar
        state={state}
        sessionRunning={sessionRunning}
        onTag={vdmTagged => send('gm:tag', { vdmTagged })}
        onSay={text => send('gm:say', { text })}
        onSession={running => void setSessionRunning(campaignId, running, platform)}
        check={<RequestCheck party={party} onRequest={req => send('gm:check', req)} />}
      />
    </div>
  );
}
