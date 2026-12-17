import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { DockviewReact, type DockviewApi } from 'dockview-react';
import { GM_WINDOWS, GM_WINDOW_COMPONENT, loadLayout, openWindow, resetLayout, saveLayout } from './gmWindows.ts';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

function dock(): DockviewApi {
  let api: DockviewApi | null = null;
  render(<DockviewReact components={{ [GM_WINDOW_COMPONENT]: () => null }} onReady={e => { api = e.api; }} />);
  return api!;
}
const groupOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group.id;

describe('the GM seat windows', () => {
  it('start with the Game and editors stacked, Folders over Context and Rewards, and the logs beside them', () => {
    const api = dock();
    loadLayout(api, 'vale');
    expect(api.panels.map(p => p.id).sort()).toEqual(GM_WINDOWS.map(w => w.id).sort());
    expect(api.groups).toHaveLength(4);
    expect(groupOf(api, 'game')).toBe(groupOf(api, 'combat'));
    expect(groupOf(api, 'rewards')).toBe(groupOf(api, 'context'));
    expect(groupOf(api, 'ai')).toBe(groupOf(api, 'context'));
    expect(groupOf(api, 'combatlog')).toBe(groupOf(api, 'adventure'));
    expect(groupOf(api, 'adventure')).not.toBe(groupOf(api, 'folders'));
    expect(api.getPanel('game')!.api.isActive).toBe(true);
    expect(groupOf(api, 'world')).toBe(groupOf(api, 'combat'));
    expect(groupOf(api, 'context')).not.toBe(groupOf(api, 'combat'));
  });

  it('come back as saved, per game; a broken save or an unknown window is the default', () => {
    const api = dock();
    loadLayout(api, 'vale');
    api.getPanel('world')!.api.close();
    saveLayout(api, 'vale');
    const again = dock();
    loadLayout(again, 'vale');
    expect(again.getPanel('world')).toBeUndefined();
    const other = dock();
    loadLayout(other, 'elsewhere');
    expect(other.getPanel('world')).toBeDefined();
    store.set('gm-layout:vale', '{nope');
    const broken = dock();
    loadLayout(broken, 'vale');
    expect(broken.panels).toHaveLength(GM_WINDOWS.length);
    const saved = JSON.parse(JSON.stringify(api.toJSON()));
    saved.panels.ghost = saved.panels.game;
    store.set('gm-layout:vale', JSON.stringify(saved));
    const ghost = dock();
    loadLayout(ghost, 'vale');
    expect(ghost.getPanel('world')).toBeDefined();
  });

  it('add the Context window once to a layout saved before it; closed after, it stays closed', () => {
    const api = dock();
    loadLayout(api, 'vale');
    api.getPanel('context')!.api.close();
    const old = JSON.parse(JSON.stringify(api.toJSON()));
    store.set('gm-layout:vale', JSON.stringify(old)); // as saved before Context: no mark
    const again = dock();
    loadLayout(again, 'vale');
    expect(again.getPanel('context')).toBeDefined();
    again.getPanel('context')!.api.close();
    saveLayout(again, 'vale');
    const third = dock();
    loadLayout(third, 'vale');
    expect(third.getPanel('context')).toBeUndefined();
  });

  it('add a window the seat gained since the save once; closed after, it stays closed', () => {
    const api = dock();
    loadLayout(api, 'vale');
    api.getPanel('rewards')!.api.close();
    // As saved before the Rewards window was: `known` doesn't list it.
    store.set('gm-layout:vale', JSON.stringify({ ...api.toJSON(), known: GM_WINDOWS.map(w => w.id).filter(id => id !== 'rewards') }));
    const again = dock();
    loadLayout(again, 'vale');
    expect(again.getPanel('rewards')).toBeDefined();
    again.getPanel('rewards')!.api.close();
    saveLayout(again, 'vale');
    const third = dock();
    loadLayout(third, 'vale');
    expect(third.getPanel('rewards')).toBeUndefined();
  });

  it('add the AI window to an older save behind Context, taking no focus', () => {
    const api = dock();
    loadLayout(api, 'vale');
    api.getPanel('ai')!.api.close();
    api.getPanel('game')!.api.setActive();
    store.set('gm-layout:vale', JSON.stringify({ ...api.toJSON(), known: GM_WINDOWS.map(w => w.id).filter(id => id !== 'ai') }));
    const again = dock();
    loadLayout(again, 'vale');
    expect(groupOf(again, 'ai')).toBe(groupOf(again, 'context'));
    expect(again.getPanel('context')!.api.isVisible).toBe(true);
    expect(again.getPanel('game')!.api.isActive).toBe(true);
  });

  it('open a closed one beside the Table, focus an open one, and reset', () => {
    const api = dock();
    loadLayout(api, 'vale');
    api.getPanel('items')!.api.close();
    openWindow(api, 'items');
    expect(groupOf(api, 'items')).toBe(groupOf(api, 'combat'));
    expect(api.getPanel('items')!.api.isActive).toBe(true);
    openWindow(api, 'folders');
    expect(api.getPanel('folders')!.api.isActive).toBe(true);
    saveLayout(api, 'vale');
    resetLayout(api, 'vale');
    expect(store.has('gm-layout:vale')).toBe(false);
    expect(api.panels).toHaveLength(GM_WINDOWS.length);
  });
});
