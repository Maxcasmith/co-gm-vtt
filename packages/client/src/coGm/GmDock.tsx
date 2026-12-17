import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DockviewReact, themeAbyss, type DockviewApi, type DockviewGroupPanel, type IDockviewPanelProps } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { Button } from '../components/Button/Button.tsx';
import { GM_WINDOWS, GM_WINDOW_COMPONENT, NOT_FOLLOWED, loadLayout, openWindow, resetLayout, saveLayout, titleOf, type GmWindowId } from './gmWindows.ts';
import GmInfo from './GmInfo.tsx';
import '../styles/gm-dock.css';
import '../styles/gm-ai.css';

/** A window's content: its main area (a map, a grid, a designer) and its tools — what the seat's right sidebar held
 * for that tab. While the Context window is showing, a window's tools are there instead. */
export interface GmWindowBody { main?: ReactNode; mainClass?: string; tools?: ReactNode }
type Bodies = Partial<Record<GmWindowId, GmWindowBody>>;
/** A window whose tools the Context window can show: any with tools but the windows of their own (Folders, the logs…). */
const followable = (id: GmWindowId, b?: GmWindowBody) => !NOT_FOLLOWED.has(id) && !!b?.tools;

// dockview draws the windows itself, so the page's props can't reach them: the bodies, and whose tools the Context
// window shows, come through here.
const Dock = createContext<{ bodies: Bodies; context: GmWindowId | null }>({ bodies: {}, context: null });

/** One window. dockview keeps a hidden tab's React tree alive, so its body is drawn only while it's showing: a window
 * behind another runs no fetches and draws no map. */
function GmWindow({ api }: IDockviewPanelProps) {
  const { bodies, context } = useContext(Dock);
  const [visible, setVisible] = useState(api.isVisible);
  useEffect(() => {
    setVisible(api.isVisible);
    const sub = api.onDidVisibilityChange(e => setVisible(e.isVisible));
    return () => sub.dispose();
  }, [api]);
  const id = api.id as GmWindowId;
  let content: ReactNode;
  if (id === 'context') {
    const tools = context && bodies[context]?.tools;
    content = (
      <div className="gm-window-tools">
        <GmInfo id="context" />
        {context && <h2 className="gm-context-title">{titleOf(context)}</h2>}
        {tools || <p className="gm-hint">{context ? 'No tools for this one.' : 'Pick a tab and its tools show here.'}</p>}
      </div>
    );
  } else {
    const b = bodies[id] ?? {};
    // A tab's tools show only in the Context window (Max, 2026-12-11), never in the tab, Context closed or not.
    const own = NOT_FOLLOWED.has(id);
    // What the window is for, on top: in a window of its own over its tools, else over its main area.
    content = (
      <>
        {!own && <GmInfo id={id} />}
        {b.main && <div className={`gm-window-main ${b.mainClass ?? ''}`}>{b.main}</div>}
        {own && <div className="gm-window-tools"><GmInfo id={id} />{b.tools}</div>}
        {b.tools && !own && !b.main && <p className="gm-hint gm-window-note">Its tools are in the Context window.</p>}
      </>
    );
  }
  // The outer box is the container the narrow layout asks about; the inner one is laid out by it.
  return <div className="gm-window" data-window={id}><div className="gm-window-body">{visible && content}</div></div>;
}
const COMPONENTS = { [GM_WINDOW_COMPONENT]: GmWindow };

const letGoOfTab = () => {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest('.dv-tab')) focused.blur();
};

/** A stack taller than it's wide lists its tabs down its left side (gm-dock.css keeps their text level). A window on
 * its own keeps its tab on top: a list of one would only take width from it. */
const SIDE_TABS_MIN_WIDTH = 400;
/** Room the header's own buttons (the overflow chip, the close-all) take beside the tabs. */
const HEADER_ACTIONS = 60;
/** How wide each stack's tabs are laid in a row, measured while they're on top. */
const tabsWidth = new WeakMap<DockviewGroupPanel, number>();

/** Tabs go down the side when they'd overflow a row on top, in a stack taller than wide with room to spare for them. */
function fitTabs(group: DockviewGroupPanel) {
  const { width, height } = group.api;
  if (!width || !height) return;
  const row = group.element.querySelector<HTMLElement>('.dv-tabs-container');
  const top = group.api.getHeaderPosition() === 'top';
  // shortcut: down the side the row can't be measured, so tabs added or closed there use the last width seen on top.
  if (top && row) tabsWidth.set(group, row.scrollWidth);
  const overflows = top && row ? row.scrollWidth > row.clientWidth : (tabsWidth.get(group) ?? 0) > width - HEADER_ACTIONS;
  const want = overflows && height > width && width >= SIDE_TABS_MIN_WIDTH && group.panels.length > 1 ? 'left' : 'top';
  if (group.api.getHeaderPosition() !== want) group.api.setHeaderPosition(want);
}
function tabsFollowShape(group: DockviewGroupPanel) {
  fitTabs(group);
  return group.api.onDidDimensionsChange(() => fitTabs(group));
}

/** A screen this narrow opens the AI window over all of it: docked, it would be a sliver. */
const PHONE_WIDTH = 640;
/** Shown as a modal dialog: the browser keeps the focus in it, closes it on Escape and gives the focus back after. */
const asModal = (el: HTMLDialogElement | null) => {
  if (!el || el.open) return;
  if (el.showModal) el.showModal(); else el.setAttribute('open', ''); // jsdom has no showModal
};

interface Props {
  campaignId: string;
  bodies: Bodies;
  /** The dock, once it's up, and how to pick a window for the Context window: the page opens windows with them. */
  onApi: (api: DockviewApi, pick: (id: GmWindowId) => void) => void;
  /** The windows showing now (the front tab of each stack). */
  onShowing: (ids: GmWindowId[]) => void;
}

/** The GM seat's windows (docs/CO-GM.md, Windows): split by dragging a tab to a window's edge, stacked by dropping it on
 * the middle, laid out as last left in this browser for this game. */
export default function GmDock({ campaignId, bodies, onApi, onShowing }: Props) {
  const apiRef = useRef<DockviewApi | null>(null);
  const showingRef = useRef(onShowing);
  showingRef.current = onShowing;
  const [showing, setShowing] = useState<GmWindowId[]>([]);
  const [overAll, setOverAll] = useState(false);
  // The window whose tools the Context window shows: the tab picked last that has any, as the old right sidebar did.
  const [followed, setFollowed] = useState<GmWindowId | null>(null);
  const bodiesRef = useRef(bodies);
  bodiesRef.current = bodies;
  // Any tab picked but the windows of their own: one with no tools shows none, as the old sidebar did.
  const follow = (id: string) => { if (!NOT_FOLLOWED.has(id as GmWindowId)) setFollowed(id as GmWindowId); };
  // The picked tab while it's open (picked is showing); closed, any showing one with tools.
  const context = followed && apiRef.current?.getPanel(followed) ? followed : showing.find(id => followable(id, bodies[id])) ?? null;

  const ready = (api: DockviewApi) => {
    apiRef.current = api;
    const shapes = new Map<string, { dispose: () => void }>();
    // A stack's front tab changing (clicked, or the page opening a window behind another) is a pick.
    const watch = (g: DockviewGroupPanel) => {
      const shape = tabsFollowShape(g);
      const pick = g.api.onDidActivePanelChange(e => { if (e.panel) follow(e.panel.id); });
      return { dispose: () => { shape.dispose(); pick.dispose(); } };
    };
    api.onDidAddGroup(g => shapes.set(g.id, watch(g)));
    api.onDidRemoveGroup(g => { shapes.get(g.id)?.dispose(); shapes.delete(g.id); });
    let last = '';
    const report = () => {
      const ids = api.groups.flatMap(g => (g.activePanel ? [g.activePanel.id as GmWindowId] : [])).sort();
      if (ids.join() !== last) { last = ids.join(); showingRef.current(ids); setShowing(ids); }
    };
    loadLayout(api, campaignId);
    if (api.activePanel) follow(api.activePanel.id);
    for (const g of api.groups) if (!shapes.has(g.id)) shapes.set(g.id, watch(g));
    api.onDidLayoutChange(() => { saveLayout(api, campaignId); report(); api.groups.forEach(fitTabs); });
    // Not followed here: a window gets active on any click in it (a press on its map), which isn't picking its tab.
    api.onDidActivePanelChange(report);
    report();
    onApi(api, follow);
  };

  const pickWindow = (id: GmWindowId) => {
    if (id === 'ai' && window.innerWidth <= PHONE_WIDTH) setOverAll(true);
    else if (apiRef.current) openWindow(apiRef.current, id);
  };

  return (
    <Dock.Provider value={{ bodies, context }}>
      <div className="gm-dock-bar">
        <select className="gm-windows-menu" aria-label="Open a window" value=""
          onChange={e => pickWindow(e.target.value as GmWindowId)}>
          <option value="">Windows…</option>
          {GM_WINDOWS.map(w => <option key={w.id} value={w.id}>{w.title}</option>)}
        </select>
        <Button size="sm" variant="ghost" onClick={() => apiRef.current && resetLayout(apiRef.current, campaignId)}>Reset Layout</Button>
      </div>
      {/* A tab clicked lets go of the focus: a focused tab closes on Delete, which the editors use (the scene's picked
          item, the world map's), and a click on a map doesn't take the focus from it. */}
      {/* A tab clicked is picked, even a window's only one (no change of tab for dockview to report). */}
      <div className="gm-dock"
        onPointerDownCapture={e => { const id = (e.target as HTMLElement).closest('.dv-tab')?.getAttribute('data-tab-panel-id'); if (id) follow(id); }}
        onPointerUpCapture={e => { if ((e.target as HTMLElement).closest('.dv-tab')) setTimeout(letGoOfTab); }}>
        <DockviewReact theme={themeAbyss} components={COMPONENTS} onReady={e => ready(e.api)} />
      </div>
      {overAll && (
        <dialog ref={asModal} className="gm-full" aria-label={titleOf('ai')} onClose={() => setOverAll(false)}>
          <header className="gm-full-head">
            <h2>{titleOf('ai')}</h2>
            <Button variant="outline" onClick={() => setOverAll(false)}>Close</Button>
          </header>
          <div className="gm-full-body">{bodies.ai?.tools}</div>
        </dialog>
      )}
    </Dock.Provider>
  );
}
