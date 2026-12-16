import { useEffect, useRef, useState } from 'react';
import type { DockviewApi } from 'dockview-react';
import { io, type Socket } from 'socket.io-client';
import { GM_SENDER, PERMANENT_GROUP_TRACKS, isWorldMapPoint, type ChroniclePage, type GmTreeItem, type GmTreeKind, type ChatPayload, type ClientToServerEvents, type Dungeon, type GmPaletteProp, type GmScenes, type GmState, type GroupColor, type TownMap, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { useAppMeta } from '../AppMetaContext.tsx';
import { setSessionRunning } from '../sessionControl.ts';
import GmBar from './GmBar.tsx';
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
import Chronicle, { ChronicleIndex } from './Chronicle.tsx';
import { useChronicle } from './useChronicle.ts';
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
  const [townHand, setTownHand] = useState<TownHand>(TOWN_START);
  const cameraRef = useRef<GmCamera | null>(null);
  const shown = libraryArena ?? fight.dungeon;
  const editor = useArenaEditor(shown, ops => shown && send('gm:arena:edit', { mapId: shown.id, ops }));
  const pickProp = editor.set;
  const aiOn = (group: 'dungeons' | 'images' | 'world') => !!state && (state.vdmTagged || state.ai[group]);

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
    socket.on('session:state', (on: boolean) => setRunning(on));
    socket.on('gm:arena', (arena: Dungeon | null) => { setLibraryArena(arena); setHeldScene(arena?.id ?? null); });
    socket.on('gm:arenas', (list: LibraryArena[]) => setArenas(list));
    socket.on('gm:scenes', (board: GmScenes) => setScenes(board));
    socket.on('gm:world', (m: WorldMapState | null) => setWorldMap(m));
    socket.on('gm:town', (t: { slug: string; town: TownMap }) => { setTown(t); setHeldTown(t.slug); });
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
  // A person placed in a settlement's building (gm:town back): the NPC grid and form read their Found at again.
  const refreshNpcs = npcs.refresh;
  useEffect(() => { if (town) void refreshNpcs('npc'); }, [town, refreshNpcs]);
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
  // The Chronicle's state, held here: its window and its list in Context both use it, and Folders opens pages in it.
  const chronicle = useChronicle(campaignId, platform);
  const tracks = [...new Set<GroupColor>([...PERMANENT_GROUP_TRACKS, ...Object.keys(worldMap?.groupHexes ?? {}) as GroupColor[]])];
  // The world map is asked for whenever its window or the Settlements' comes up.
  const mapShowing = showing.includes('world') || showing.includes('town');
  useEffect(() => { if (mapShowing) send('gm:world:get'); }, [mapShowing]); // eslint-disable-line react-hooks/exhaustive-deps
  // A town asked for by the GM (or the folder tree): the Settlements tab then doesn't open on the party's own.
  const townAsked = useRef(false);
  const pickTown = (slug: string) => { townAsked.current = !!slug; setTownHand(h => ({ ...h, selected: null, draft: [] })); if (slug) send('gm:town:get', { slug }); };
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
  useEffect(bumpTree, [arenas, encountersSaved, npcs.lists.npc, factions]);
  const [npcFolder, setNpcFolder] = useState<{ path: string; keys: string[] } | null>(null);
  /** An item clicked in the tree: its window up front, and it open there. */
  /** The folder tree made, renamed or deleted one: the lists that show that kind read again. A scene's come back over
   * the socket (gm:arenas), which bumps the tree itself. */
  const treeChanged = (kind: GmTreeKind) => {
    if (kind === 'npc') void npcs.refresh('npc');
    if (kind === 'faction') void factionEd.refresh('faction');
    if (kind === 'poi' || kind === 'settlement') void npcs.refresh('location');
    if (kind === 'encounter') setEncountersSaved(n => n + 1);
    if (kind !== 'scene') bumpTree();
  };
  const openItem = (item: GmTreeItem) => {
    switch (item.kind) {
      case 'scene': show('scenes'); library.onOpen(item.id); return;
      case 'npc': show('npcs'); void npcs.open(item.id); return;
      case 'faction': show('npcs'); void factionEd.open(item.id); return;
      case 'settlement': show('town'); pickTown(item.id); return;
      case 'poi':
        show('world');
        // On the map: picked with Select. Not yet: in hand to pin.
        worldEditor.set(worldMap && isWorldMapPoint(worldMap, item.id) ? { layer: 'world', tool: 'select', selected: item.id, group: '' } : { layer: 'world', tool: 'poi', poi: item.id });
        return;
      case 'encounter': show('combat'); void encounterDesign.load(item.id); return;
    }
  };
  // Folders' "Open in Chronicle": a settlement or point of interest is a place page there.
  const openInChronicle = (item: GmTreeItem) => {
    show('chronicle');
    const kind = item.kind === 'settlement' || item.kind === 'poi' ? 'location' : item.kind;
    chronicle.open(`${kind}/${item.id}`);
  };
  // A Chronicle page's Edit: where it's edited — a folder-tree item, or a quest in the catalog.
  const editFromChronicle = (edit: NonNullable<ChroniclePage['edit']>) => {
    if (edit.kind === 'quest') show('catalog');
    else openItem(edit);
  };
  const turn = fight.inFight ? fight.turn : null;
  const block = turn ? fight.encounter?.find(e => e.id === turn.id) : undefined;

  // The scene editor draws on the Game's map while the Scenes window is up: a library scene there, else the table's.
  const editing = showing.includes('scenes');
  // The map the scene editor works on: drawn in the Game window when it's showing, else in the Scenes window itself
  // (stacked behind the Scenes tab, the Game can't show it). Only one is drawn: they share the camera.
  const editMap = shown ? (
    <>
      <GmMap campaignId={campaignId} fight={fight} map={shown} offTable={!!libraryArena} onPick={pick} edit={editor.onPress} pen={editor.state.tool !== 'select'} cameraRef={cameraRef} />
      <ArenaPreview cameraRef={cameraRef} preview={editor.preview} selected={editor.selected} />
    </>
  ) : <div className="gm-map" />;
  const players = party.map(p => p.name);
  const bodies: Partial<Record<GmWindowId, GmWindowBody>> = {
    game: {
      main: editing ? editMap : <GmMap campaignId={campaignId} fight={fight} map={fight.dungeon} offTable={false} onPick={pick} cameraRef={cameraRef} />,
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
        actions={{ campaignId, platform, send }} onChanged={treeChanged} onChronicle={openInChronicle} />,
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
      main: <EncounterDesign campaignId={campaignId} platform={platform} d={encounterDesign} ai={{ dungeons: aiOn('dungeons'), images: aiOn('images') }} onSaved={() => setEncountersSaved(n => n + 1)} />,
      tools: (
        <>
          <RunEncounter key={encountersSaved} campaignId={campaignId} platform={platform} arenas={arenas}
            onStart={(encounterId, arenaId) => send('gm:fight:start', { picks: [{ encounterId, count: 1 }], ...(arenaId ? { arenaId } : {}) })} />
        </>
      ),
    },
    npcs: {
      // The grids and the open one's form in the window itself; its AI tools in Context (Max, 2026-12-11).
      main: <GmNpcs npcs={npcs} factions={factionEd} people={npcFolder ? npcs.lists.npc.filter(p => npcFolder.keys.includes(`npc/${p.slug}`)) : npcs.lists.npc}
        folder={npcFolder?.path ?? null} onAll={() => setNpcFolder(null)} players={players} />,
      tools: <GmNpcsAi npcs={npcs} factions={factionEd} worldOn={aiOn('world')} imagesOn={aiOn('images')} />,
    },
    town: {
      // None open: make one or pick one, as Scenes (Max, 2026-12-12).
      ...(town ? {} : { mainClass: 'gm-pane' }),
      main: town ? <GmTownCanvas town={town.town} map={worldMap} hand={townHand} setHand={setHand} onOps={editTown} />
        : <PickStart campaignId={campaignId} platform={platform} version={treeBump} kind="settlement" noun="Settlement" onOpen={pickTown}
          onNew={name => createItem({ campaignId, platform, send }, 'settlement', name).then(slug => { bumpTree(); if (slug) pickTown(slug); })} />,
      tools: (
        <>
          <TownEditor campaignId={campaignId} platform={platform} map={worldMap} town={town} hand={townHand} setHand={setHand} aiOn={aiOn('world')}
            send={send} onPick={pickTown} onSaved={bumpTree} />
          {town && <SettlementNotes campaignId={campaignId} platform={platform} slug={town.slug} />}
        </>
      ),
    },
    world: {
      main: <GmWorldCanvas map={worldMap} onHex={worldEditor.onHex} onUndo={worldEditor.undo} onRelease={worldEditor.onRelease} picked={worldEditor.picked} selecting={worldEditor.hand.tool === 'select'} layer={worldEditor.hand.layer} onLayer={worldEditor.setLayer} factions={factions} />,
      tools: (
        <>
          <WorldMapEditor campaignId={campaignId} platform={platform} map={worldMap} editor={worldEditor} aiOn={aiOn('world')} tracks={tracks}
            scenes={scenes?.scenes ?? arenas} factions={factions} onPlacesSaved={bumpTree} send={send} />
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
            dungeonsOn: aiOn('dungeons'), imagesOn: aiOn('images'),
            onBuild: (brief, width, height) => send('gm:arena:ai:build', { brief, width, height }),
            onDress: brief => send('gm:arena:ai:dress', { mapId: shown.id, brief }),
            onDrawProp: prop => send('gm:arena:ai:prop', prop),
          }}
        />
      ) : undefined,
    },
    catalog: { mainClass: 'gm-pane', main: <GmCatalog campaignId={campaignId} platform={platform} aiOn={aiOn('world')} /> },
    // The graph or a page; its list of pages is its tools, so it shows in Context.
    chronicle: { mainClass: 'gm-pane', main: <Chronicle c={chronicle} onEdit={editFromChronicle} />, tools: <ChronicleIndex c={chronicle} /> },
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
        onSwitch={(group, on) => send('gm:ai', { group, on })}
        onSay={text => send('gm:say', { text })}
        onSession={running => void setSessionRunning(campaignId, running, platform)}
        check={<RequestCheck party={party} onRequest={req => send('gm:check', req)} />}
        discord={<DiscordBotPanel campaignId={campaignId} platform={platform} />}
      />
    </div>
  );
}
