import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { GM_SENDER, PERMANENT_GROUP_TRACKS, isWorldMapPoint, type GmTreeItem, type ChatPayload, type ClientToServerEvents, type Dungeon, type GmPaletteProp, type GmScenes, type GmState, type GroupColor, type TownMap, type WorldMapState } from 'shared';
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
import SettlementNotes from './SettlementNotes.tsx';
import GmNpcs from './GmNpcs.tsx';
import NpcSidebar from './NpcSidebar.tsx';
import { useWorldEditor } from './useWorldEditor.ts';
import { useEncounterDesign } from './useEncounterDesign.ts';
import GmStoryboards from './GmStoryboards.tsx';
import GmWorldCanvas from './GmWorldCanvas.tsx';
import WorldMapEditor from './WorldMapEditor.tsx';
import { useWorldMapEditor } from './useWorldMapEditor.ts';
import GmTownCanvas from './GmTownCanvas.tsx';
import GmTree from './GmTree.tsx';
import TownEditor from './TownEditor.tsx';
import { TOWN_START, type TownHand } from './townPress.ts';
import GmFightEnd from './GmFightEnd.tsx';
import EncounterDesign from './EncounterDesign.tsx';
import RunEncounter from './RunEncounter.tsx';
import GmCombatLog from './GmCombatLog.tsx';
import AwardXp, { type PartyMember } from './AwardXp.tsx';
import RequestCheck from './RequestCheck.tsx';
import GiveItem from './GiveItem.tsx';
import { useGmFight } from './useGmFight.ts';
import { useArenaEditor } from './useArenaEditor.ts';
import { loadRuntimeTilesets } from '../dungeonThemes.ts';
import ScenePicker from './ScenePicker.tsx';
import ArenaEditor from './ArenaEditor.tsx';
import ArenaPreview from './ArenaPreview.tsx';
import ArenaLibrary, { type LibraryArena } from './ArenaLibrary.tsx';
import { gmFetch } from './gmFetch.ts';
import { clearGmLogin, readGmToken } from './gmLogin.ts';
import type { GmCamera } from '../canvasPress.ts';
import '../styles/co-gm.css';

const API = `http://${window.location.hostname}:3001`;

type GmView = 'table' | 'scenes' | 'combat' | 'world' | 'town' | 'npcs' | 'storyboards' | 'catalog' | 'items';
/** The header's tabs, most used first: what runs the session (the table, its fights, who the party meets, where they
 * are), then prep (scenes, the story, loot). Encounter Design builds fights; while one runs it is the table's map with
 * the fight controls beside it. */
const VIEWS: { view: GmView; label: string }[] = [
  { view: 'table', label: 'Table' }, { view: 'combat', label: 'Encounter Design' }, { view: 'npcs', label: 'NPCs and Factions' },
  { view: 'town', label: 'Settlements' }, { view: 'world', label: 'World Map' }, { view: 'scenes', label: 'Scenes' },
  { view: 'catalog', label: 'Plot Hooks, Quests & Puzzles' }, { view: 'storyboards', label: 'Storyboards' }, { view: 'items', label: 'Magic Items' },
];
/** Tabs whose sidebar starts with the folder tree: the ones that work on what's in it. */
const TREE_VIEWS: GmView[] = ['scenes', 'npcs', 'town', 'world', 'combat'];
/** Tabs whose main area is the whole job: no sidebar beside it. */
const NO_SIDEBAR: GmView[] = ['storyboards', 'catalog', 'items'];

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
  // The tileset manifest, for a library scene's tiles too: no table map may ever load (useGmFight loads it with one).
  useEffect(() => { void loadRuntimeTilesets(); }, []);
  const [arenas, setArenas] = useState<LibraryArena[]>([]);
  // Scenes (chunk 4c): every one, and where each group is.
  const [scenes, setScenes] = useState<GmScenes | null>(null);
  // Bumped when an encounter is saved or deleted: the sidebar's Run an Encounter fetches the list again.
  const [encountersSaved, setEncountersSaved] = useState(0);
  // The magic item builder (chunk 3b): open or not.
  // The world map (chunk 4a) or a town (chunk 4b): shown in place of the table while its editor is open, and the map
  // and the open town as last sent.
  const [view, setView] = useState<GmView>('table');
  const [worldMap, setWorldMap] = useState<WorldMapState | null>(null);
  const [town, setTown] = useState<{ slug: string; town: TownMap } | null>(null);
  const [townHand, setTownHand] = useState<TownHand>(TOWN_START);
  const cameraRef = useRef<GmCamera | null>(null);
  const shown = libraryArena ?? fight.dungeon;
  const editor = useArenaEditor(shown, ops => shown && send('gm:arena:edit', { mapId: shown.id, ops }));
  const pickProp = editor.set;
  const aiOn = (group: 'dungeons' | 'images' | 'world') => !!state && (state.vdmTagged || state.ai[group]);

  useEffect(() => {
    void gmFetch<LibraryArena[]>(campaignId, 'arenas', platform).then(setArenas, () => {});
  }, [campaignId, platform]);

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
    socket.on('gm:arena', (arena: Dungeon | null) => setLibraryArena(arena));
    socket.on('gm:arenas', (list: LibraryArena[]) => setArenas(list));
    socket.on('gm:scenes', (board: GmScenes) => setScenes(board));
    socket.on('gm:world', (m: WorldMapState | null) => setWorldMap(m));
    socket.on('gm:town', (t: { slug: string; town: TownMap }) => setTown(t));
    // A prop the AI just drew: in hand, ready to place.
    socket.on('gm:prop', (prop: GmPaletteProp) => pickProp({ tool: 'prop', prop }));
    const detach = attach(socket);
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
  }, [campaignId, platform, attach, pickProp]);

  const send = (event: keyof ClientToServerEvents, payload?: unknown) => {
    fight.clearRefusal();
    socketRef.current?.emit(event, payload as never);
  };
  const worldEditor = useWorldMapEditor(send, worldMap);
  // The NPCs tab: its grid and the sidebar's form share one editor, on people.
  const reveal = (key: string, players: string[]) => send('gm:codex:reveal', { key, players });
  const npcs = useWorldEditor(campaignId, platform, reveal, 'npc');
  // The factions (NPCs and Factions) and the lore (World Map) editors, held here so the folder tree can open a faction,
  // and the world map's Factions layer reads the factions as last saved.
  const factionEd = useWorldEditor(campaignId, platform, reveal, 'faction');
  const loreEd = useWorldEditor(campaignId, platform, reveal, 'lore');
  const factions = factionEd.lists.faction;
  // Encounter Design's state, held here so the folder tree can open an encounter in it.
  const encounterDesign = useEncounterDesign(campaignId, platform);
  const tracks = [...new Set<GroupColor>([...PERMANENT_GROUP_TRACKS, ...Object.keys(worldMap?.groupHexes ?? {}) as GroupColor[]])];
  const openWorld = () => { setView('world'); send('gm:world:get'); };
  const openTown = () => { setView('town'); send('gm:world:get'); };
  // A town asked for by the GM (or the folder tree): the Settlements tab then doesn't open on the party's own.
  const townAsked = useRef(false);
  const pickTown = (slug: string) => { townAsked.current = !!slug; setTownHand(h => ({ ...h, selected: null, draft: [] })); if (slug) send('gm:town:get', { slug }); };
  const setHand = (patch: Partial<TownHand>) => setTownHand(h => ({ ...h, ...patch }));
  const editTown = (ops: unknown[]) => town && send('gm:town:edit', { slug: town.slug, ops });
  // The Town view opens on the town a group is in, once the map says which.
  const partyTown = Object.values(worldMap?.towns ?? {})[0];
  useEffect(() => {
    if (view === 'town' && !town && partyTown && !townAsked.current) pickTown(partyTown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, partyTown]);
  /** A token clicked on the map is the target: a player's token is keyed by name there, their fighter by id. */
  const pick = (key: string) => {
    const entry = fight.order.find(e => e.id === key || (e.isPlayer && e.name === key));
    if (entry) setTarget({ id: entry.id, name: entry.name });
  };
  // A fight starting (the GM's, or one the story opened) brings up its controls.
  useEffect(() => { if (fight.inFight) setView('combat'); }, [fight.inFight]);
  const library = {
    onNew: (name: string) => send('gm:arena:new', { name }),
    onOpen: (arenaId: string) => send('gm:arena:open', { arenaId }),
    onDelete: (arenaId: string) => { send('gm:arena:delete', { arenaId }); if (libraryArena?.id === arenaId) setLibraryArena(null); },
    onSave: (mapId: string, name: string) => send('gm:arena:save', { mapId, name }),
    onBack: () => setLibraryArena(null),
  };
  // The folder tree (docs/CO-GM.md, Folders): fetched again whenever a list it shows changes here; the folder last
  // clicked in it filters the NPC grid.
  const [treeBump, setTreeBump] = useState(0);
  const bumpTree = () => setTreeBump(n => n + 1);
  useEffect(bumpTree, [arenas, encountersSaved, npcs.lists.npc, factions]);
  const [npcFolder, setNpcFolder] = useState<{ path: string; keys: string[] } | null>(null);
  /** An item clicked in the tree: its tab, and it open there. */
  const openItem = (item: GmTreeItem) => {
    switch (item.kind) {
      case 'scene': setView('scenes'); library.onOpen(item.id); return;
      case 'npc': setView('npcs'); void npcs.open(item.id); return;
      case 'faction': setView('npcs'); void factionEd.open(item.id); return;
      case 'settlement': openTown(); pickTown(item.id); return;
      case 'poi':
        openWorld();
        // On the map: picked with Select. Not yet: in hand to pin.
        worldEditor.set(worldMap && isWorldMapPoint(worldMap, item.id) ? { layer: 'world', tool: 'select', selected: item.id, group: '' } : { layer: 'world', tool: 'poi', poi: item.id });
        return;
      case 'encounter': setView('combat'); void encounterDesign.load(item.id); return;
    }
  };
  const turn = fight.inFight ? fight.turn : null;
  const block = turn ? fight.encounter?.find(e => e.id === turn.id) : undefined;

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
        <div className="gm-tabs" role="tablist" aria-label="Map shown">
          {VIEWS.map(v => (
            <button key={v.view} type="button" role="tab" className="gm-tab" aria-selected={view === v.view}
              onClick={() => (v.view === 'world' ? openWorld() : v.view === 'town' ? openTown() : setView(v.view))}>{v.label}</button>
          ))}
        </div>
      </header>
      <div className="gm-body">
        {view === 'world' ? (
          <GmWorldCanvas map={worldMap} onHex={worldEditor.onHex} onUndo={worldEditor.undo} onRelease={worldEditor.onRelease} picked={worldEditor.picked} selecting={worldEditor.hand.tool === 'select'} layer={worldEditor.hand.layer} onLayer={worldEditor.setLayer} factions={factions} />
        )
          : view === 'town' ? (town ? <GmTownCanvas town={town.town} map={worldMap} hand={townHand} setHand={setHand} onOps={editTown} /> : <div className="gm-map gm-town-canvas" />)
          : view === 'storyboards' ? <div className="gm-map"><GmStoryboards campaignId={campaignId} platform={platform} /></div>
          : view === 'npcs' ? (
            <div className="gm-map gm-pane">
              <GmNpcs people={npcFolder ? npcs.lists.npc.filter(p => npcFolder.keys.includes(`npc/${p.slug}`)) : npcs.lists.npc} folder={npcFolder?.path ?? null} onAll={() => setNpcFolder(null)} open={npcs.entry?.slug || null} onOpen={npcs.open} onDelete={slug => npcs.remove('npc', slug)} />
            </div>
          ) : view === 'catalog' ? <div className="gm-map gm-pane"><GmCatalog campaignId={campaignId} platform={platform} aiOn={aiOn('world')} /></div>
          : view === 'items' ? <div className="gm-map gm-pane"><GmItemBuilder campaignId={campaignId} platform={platform} partyLevel={Math.max(1, ...party.map(p => p.level ?? 1))} /></div>
          : view === 'combat' && !fight.inFight ? (
            // Out of a fight the tab's main area is the encounter designer.
            <div className="gm-map gm-pane gm-encounter">
              <EncounterDesign campaignId={campaignId} platform={platform} d={encounterDesign} ai={{ dungeons: aiOn('dungeons'), images: aiOn('images') }} onSaved={() => setEncountersSaved(n => n + 1)} />
            </div>
          ) : view === 'scenes' ? (
            // The scene in the editor: one from the library, else the table's own map.
            shown ? (
              <>
                <GmMap campaignId={campaignId} fight={fight} map={shown} offTable={!!libraryArena} onPick={pick} edit={editor.onPress} pen={editor.state.tool !== 'select'} cameraRef={cameraRef} />
                <ArenaPreview cameraRef={cameraRef} preview={editor.preview} selected={editor.selected} />
              </>
            ) : <div className="gm-map" />
          ) : <GmMap campaignId={campaignId} fight={fight} map={fight.dungeon} offTable={false} onPick={pick} cameraRef={cameraRef} />}
        {/* Each tab has its own sidebar: what that tab's work needs, nothing else. Storyboards and Magic Items need
            none: their whole job is the main area. */}
        {!NO_SIDEBAR.includes(view) && <aside className="gm-side">
          {fight.refusal && <p className="gm-refusal" role="alert">{fight.refusal}</p>}
          {TREE_VIEWS.includes(view) && !(view === 'combat' && fight.inFight) && (
            <GmTree campaignId={campaignId} platform={platform} version={treeBump} onOpen={openItem} onFolder={setNpcFolder} />
          )}
          {view === 'town' && (
            <TownEditor campaignId={campaignId} platform={platform} map={worldMap} town={town} hand={townHand} setHand={setHand} aiOn={aiOn('world')}
              send={send} onPick={pickTown} onSaved={bumpTree} />
          )}
          {view === 'town' && town && <SettlementNotes campaignId={campaignId} platform={platform} slug={town.slug} />}
          {view === 'npcs' && (
            <>
              <NpcSidebar w={npcs} aiOn={aiOn('world')} players={party.map(p => p.name)} />
              <WorldEditor w={factionEd} aiOn={aiOn('world')} players={party.map(p => p.name)} />
            </>
          )}
          {view === 'world' && (
            <>
              <WorldMapEditor campaignId={campaignId} platform={platform} map={worldMap} editor={worldEditor} aiOn={aiOn('world')} tracks={tracks}
                scenes={scenes?.scenes ?? arenas} factions={factions} onPlacesSaved={bumpTree} send={send} />
              <WorldEditor w={loreEd} aiOn={aiOn('world')} players={party.map(p => p.name)} />
            </>
          )}
          {view === 'scenes' && (shown ? (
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
              ) : <ArenaLibrary offTable={false} {...library} />)}
          {view === 'table' && scenes && <ScenePicker board={scenes} send={send} />}
          {view === 'combat' && (fight.inFight ? (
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
          ) : (
            <RunEncounter key={encountersSaved} campaignId={campaignId} platform={platform} arenas={arenas}
              onStart={(encounterId, arenaId) => send('gm:fight:start', { picks: [{ encounterId, count: 1 }], ...(arenaId ? { arenaId } : {}) })} />
          ))}
          {/* The fight's rolls; the table's chat stays on the Table tab. */}
          {view === 'combat' && <GmCombatLog />}
          {view === 'table' && (
            <div className="gm-feed" aria-live="polite">
              {lines.length === 0 && <p className="gm-empty">Nothing said yet.</p>}
              {lines.map((l, i) => (
                <div key={`${l.timestamp}-${i}`} className={`gm-line ${l.senderName === GM_SENDER ? 'gm-line--gm' : ''}`}>
                  <span className="gm-line-sender">{l.senderName}</span>
                  <span className="gm-line-text">{l.text}</span>
                </div>
              ))}
            </div>
          )}
          {view === 'table' && (
            <>
              <RequestCheck party={party} onRequest={req => send('gm:check', req)} />
              <GiveItem campaignId={campaignId} platform={platform} party={party} onGive={gift => send('gm:give', gift)} />
              <AwardXp party={party} onAward={(characterIds, amount) => send('gm:xp', { characterIds, amount })} />
            </>
          )}
        </aside>}
      </div>
      <GmBar
        state={state}
        sessionRunning={sessionRunning}
        onTag={vdmTagged => send('gm:tag', { vdmTagged })}
        onSwitch={(group, on) => send('gm:ai', { group, on })}
        onSay={text => send('gm:say', { text })}
        onSession={running => void setSessionRunning(campaignId, running, platform)}
      />
    </div>
  );
}
