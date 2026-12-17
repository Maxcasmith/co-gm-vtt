import type { DockviewApi, SerializedDockview } from 'dockview-react';

/** The GM seat's windows (docs/CO-GM.md, Windows), in the Windows menu's order. Each is one dockview panel whose id is
 * its window id; the panel's body is the page's (GmWindowBodies). */
export const GM_WINDOWS = [
  { id: 'game', title: 'Game' },
  { id: 'folders', title: 'Folders' },
  { id: 'context', title: 'Context' },
  { id: 'adventure', title: 'Adventure Log' },
  { id: 'rewards', title: 'Rewards' },
  { id: 'combatlog', title: 'Combat Log' },
  { id: 'combat', title: 'Encounter Design' },
  { id: 'party', title: 'Party' },
  { id: 'npcs', title: 'NPCs and Factions' },
  { id: 'town', title: 'Settlements' },
  { id: 'world', title: 'World Map' },
  { id: 'scenes', title: 'Scenes' },
  { id: 'catalog', title: 'Plot Hooks, Quests & Puzzles' },
  { id: 'storyboards', title: 'Storyboards' },
  { id: 'items', title: 'Magic Items' },
  { id: 'chronicle', title: 'Chronicle' },
  { id: 'ai', title: 'AI' },
] as const;
export type GmWindowId = (typeof GM_WINDOWS)[number]['id'];
const IDS = new Set<string>(GM_WINDOWS.map(w => w.id));
export const titleOf = (id: GmWindowId) => GM_WINDOWS.find(w => w.id === id)!.title;

/** The dockview component every window uses: the body is picked by the panel's id. */
export const GM_WINDOW_COMPONENT = 'gm';

/** Windows of their own, not a tab's sidebar: the Context window doesn't follow them, and they keep their tools. */
export const NOT_FOLLOWED = new Set<GmWindowId>(['folders', 'context', 'adventure', 'rewards', 'combatlog', 'ai']);
/** The windows that aren't an editor: the rest stack together. */
const OWN_PLACE = new Set<GmWindowId>(['game', ...NOT_FOLLOWED]);

/** Opens a window: focused if it's open, else added — into the editors' stack when one's open (Context: to its right; AI:
 * behind Context when that's open), else on the right. `quiet`: added behind what's showing, taking no focus. */
export function openWindow(api: DockviewApi, id: GmWindowId, quiet = false): void {
  const open = api.getPanel(id);
  if (open) { open.api.setActive(); return; }
  const editor = api.panels.find(p => !OWN_PLACE.has(p.id as GmWindowId));
  const context = id === 'ai' && api.getPanel('context');
  const position = context ? { referencePanel: context, direction: 'within' as const }
    : !editor ? { direction: 'right' as const }
    : id === 'context' ? { referenceGroup: editor.group, direction: 'right' as const }
      : { referencePanel: editor, direction: 'within' as const };
  api.addPanel({ id, component: GM_WINDOW_COMPONENT, title: titleOf(id), position, inactive: quiet });
}

/** Max's layout (2026-12-11): the Game and every editor stacked on the left, taking most of the width; Folders over
 * Context (with Rewards and AI behind it) in the middle; the Adventure Log (Combat Log behind it) on the right. */
export function defaultLayout(api: DockviewApi): void {
  api.clear();
  const add = (id: GmWindowId, position?: Parameters<DockviewApi['addPanel']>[0]['position']) =>
    api.addPanel({ id, component: GM_WINDOW_COMPONENT, title: titleOf(id), ...(position ? { position } : {}) });
  add('game');
  for (const w of GM_WINDOWS) if (!NOT_FOLLOWED.has(w.id) && !api.getPanel(w.id)) add(w.id, { referencePanel: 'game', direction: 'within' });
  add('folders', { referencePanel: 'game', direction: 'right' });
  // The right column first, so splitting Folders after leaves the Adventure Log the full height.
  add('adventure', { referencePanel: 'folders', direction: 'right' });
  add('combatlog', { referencePanel: 'adventure', direction: 'within' });
  add('context', { referencePanel: 'folders', direction: 'below' });
  add('rewards', { referencePanel: 'context', direction: 'within' });
  add('ai', { referencePanel: 'context', direction: 'within' });
  // Each resize takes from a neighbour, so the right column first, then the middle, then the Game's gets the rest.
  api.getPanel('adventure')!.group.api.setSize({ width: 440 });
  api.getPanel('folders')!.group.api.setSize({ width: 340, height: 380 });
  api.getPanel('game')!.group.api.setSize({ width: Math.max(api.width - 780, 400) });
  for (const id of ['context', 'adventure', 'game'] as const) api.getPanel(id)!.api.setActive();
}

const key = (campaignId: string) => `gm-layout:${campaignId}`;

/** The layout last saved in this browser for this game, else the default: one that won't parse, or names a window
 * this seat no longer has, is dropped. */
export function loadLayout(api: DockviewApi, campaignId: string): void {
  try {
    const saved = JSON.parse(localStorage.getItem(key(campaignId)) ?? 'null') as (SerializedDockview & { known?: string[]; context?: true }) | null;
    if (saved && Object.keys(saved.panels ?? {}).every(id => IDS.has(id))) {
      const { known, context, ...layout } = saved;
      api.fromJSON(layout);
      if (!api.panels.length) throw new Error('empty');
      // A window the seat didn't have when this was saved is added once (closing it after is the GM's choice). Saves
      // from before `known` list their panels, and Context if marked.
      const had = new Set(known ?? [...Object.keys(layout.panels), ...(context ? ['context'] : [])]);
      for (const w of GM_WINDOWS) if (!had.has(w.id)) openWindow(api, w.id, true);
      return;
    }
  } catch { /* a broken save: the default below */ }
  defaultLayout(api);
}

export function saveLayout(api: DockviewApi, campaignId: string): void {
  localStorage.setItem(key(campaignId), JSON.stringify({ ...api.toJSON(), known: GM_WINDOWS.map(w => w.id) }));
}

/** Back to the default, the save dropped with it. */
export function resetLayout(api: DockviewApi, campaignId: string): void {
  localStorage.removeItem(key(campaignId));
  defaultLayout(api);
}
