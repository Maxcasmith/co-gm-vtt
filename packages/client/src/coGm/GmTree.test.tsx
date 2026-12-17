// The GM's folder tree (docs/CO-GM.md, Folders): folders are labels — the tree opens items, files them and the folders.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GmTree as Tree } from 'shared';
import GmTree from './GmTree.tsx';
import { createItem, deleteItem, renameItem } from './gmTreeActions.ts';

// Each kind's own requests are gmTreeActions' (tested through the seat): here, only that the tree calls them.
vi.mock('./gmTreeActions.ts', () => ({ createItem: vi.fn(async () => 'ash-court'), renameItem: vi.fn(async () => {}), deleteItem: vi.fn(async () => {}) }));
const actions = { campaignId: 'vale', platform: 'web' as const, send: vi.fn() };

let tree: Tree;
let posts: Record<string, unknown>[] = [];
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), clear: () => store.clear() });
  posts = [];
  tree = {
    folders: ['Act 1', 'Act 1/Ashford'],
    items: [
      { key: 'npc/odile', kind: 'npc', id: 'odile', name: 'Odile Varn', folder: 'Act 1/Ashford' },
      { key: 'scene/crypt', kind: 'scene', id: 'crypt', name: 'Crypt', folder: 'Act 1' },
      { key: 'encounter/ambush', kind: 'encounter', id: 'ambush', name: 'Ambush', folder: '' },
    ],
  };
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const op = JSON.parse(String(init.body)) as Record<string, string>;
      posts.push(op);
      if (op.op === 'mkdir') tree = { ...tree, folders: [...tree.folders, op.path!] };
      if (op.op === 'move') tree = { ...tree, items: tree.items.map(i => (i.key === op.key ? { ...i, folder: op.to! } : i)) };
      if (op.op === 'rename') tree = { folders: tree.folders.map(f => (f === op.from ? op.to! : f.startsWith(`${op.from}/`) ? op.to + f.slice(op.from!.length) : f)), items: tree.items.map(i => (i.folder === op.from ? { ...i, folder: op.to! } : i)) };
      if (op.op === 'rmdir') tree = { folders: tree.folders.filter(f => f !== op.path), items: tree.items.map(i => (i.folder === op.path ? { ...i, folder: '' } : i)) };
    }
    expect(url).toContain('/gm/tree');
    return Promise.resolve(new Response(JSON.stringify(tree), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const show = (onOpen = vi.fn(), onFolder = vi.fn(), version = 0, onChanged = vi.fn()) =>
  render(<GmTree campaignId="vale" platform="web" version={version} onOpen={onOpen} onFolder={onFolder} actions={actions} onChanged={onChanged} />);
const row = (name: RegExp | string) => screen.getByRole('treeitem', { name });

describe('the folder tree', () => {
  it('opens folders and items with a click, and remembers what is open', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn(), onFolder = vi.fn();
    show(onOpen, onFolder);
    await user.click(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    expect(onFolder).toHaveBeenLastCalledWith({ path: 'Act 1', keys: ['npc/odile', 'scene/crypt'] });
    expect(row('Act 1')).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(row('Crypt, Scene')).getByText('Crypt'));
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'scene/crypt' }));
    expect(JSON.parse(localStorage.getItem('gm-tree-open:vale')!)).toEqual(['Act 1']);
  });

  it('moves with the arrow keys, opens with Right and Enter', async () => {
    const onOpen = vi.fn();
    show(onOpen);
    const tree = await screen.findByRole('tree');
    await screen.findByRole('treeitem', { name: 'Act 1' });
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    expect(row('Act 1')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tree, { key: 'ArrowRight' });
    fireEvent.keyDown(tree, { key: 'ArrowRight' });
    expect(row('Ashford')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tree, { key: 'End' });
    fireEvent.keyDown(tree, { key: 'Enter' });
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'encounter/ambush' }));
  });

  it('makes a folder inside the one picked and names it', async () => {
    const user = userEvent.setup();
    show();
    await user.click(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    await user.click(screen.getByRole('button', { name: 'Create Folder' }));
    const name = await screen.findByRole('textbox', { name: 'Rename New Folder' });
    await user.clear(name);
    await user.type(name, 'Bestiary{Enter}');
    expect(posts).toEqual([{ op: 'mkdir', path: 'Act 1/New Folder' }, { op: 'rename', from: 'Act 1/New Folder', to: 'Act 1/Bestiary' }]);
    expect(await screen.findByRole('treeitem', { name: 'Bestiary' })).toHaveAttribute('aria-selected', 'true');
  });

  it('renames with F2, deletes a folder with Delete', async () => {
    show();
    const tree = await screen.findByRole('tree');
    await screen.findByRole('treeitem', { name: 'Act 1' });
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    fireEvent.keyDown(tree, { key: 'F2' });
    const name = screen.getByRole('textbox', { name: 'Rename Act 1' });
    fireEvent.change(name, { target: { value: 'Prologue' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(posts).toEqual([{ op: 'rename', from: 'Act 1', to: 'Prologue' }]));
    await screen.findByRole('treeitem', { name: 'Prologue' });
    fireEvent.keyDown(tree, { key: 'Delete' });
    expect(posts).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete Prologue' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(posts[1]).toEqual({ op: 'rmdir', path: 'Prologue' }));
  });

  it('files an item and a folder by dragging, onto a folder or the top', async () => {
    show();
    await screen.findByRole('treeitem', { name: 'Act 1' });
    const drag = (id: string) => ({ dataTransfer: { getData: () => id, setData: () => {}, effectAllowed: '' } });
    fireEvent.drop(within(row('Act 1')).getByText('Act 1'), drag('encounter/ambush'));
    await waitFor(() => expect(posts).toEqual([{ op: 'move', key: 'encounter/ambush', to: 'Act 1' }]));
    fireEvent.drop(screen.getByRole('tree'), drag('f:Act 1/Ashford'));
    await waitFor(() => expect(posts[1]).toEqual({ op: 'rename', from: 'Act 1/Ashford', to: 'Ashford' }));
    // Into itself: nothing sent.
    fireEvent.drop(within(row('Act 1')).getByText('Act 1'), drag('f:Act 1'));
    expect(posts).toHaveLength(2);
  });

  it('searches by name, and files what is made into the folder picked', async () => {
    const user = userEvent.setup();
    const { rerender } = show();
    await user.type(await screen.findByRole('searchbox', { name: 'Search the folders' }), 'odile');
    expect(screen.getAllByRole('treeitem').map(r => r.getAttribute('aria-label'))).toEqual(['Act 1', 'Ashford', 'Odile Varn, NPC']);
    await user.clear(screen.getByRole('searchbox'));
    await user.click(within(row('Act 1')).getByText('Act 1'));
    tree = { ...tree, items: [...tree.items, { key: 'npc/hale', kind: 'npc', id: 'hale', name: 'Hale', folder: 'NPCs' }] };
    rerender(<GmTree campaignId="vale" platform="web" version={1} onOpen={vi.fn()} onFolder={vi.fn()} actions={actions} onChanged={vi.fn()} />);
    await waitFor(() => expect(posts).toEqual([{ op: 'move', key: 'npc/hale', to: 'Act 1' }]));
  });

  it('right-click a folder: create in it, new folder, rename, delete', async () => {
    const user = userEvent.setup();
    show();
    fireEvent.contextMenu(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    const menu = screen.getByRole('menu', { name: 'Act 1' });
    expect(within(menu).getAllByRole('button').map(b => b.textContent)).toEqual(['Create…', 'New Folder', 'Rename', 'Delete Folder']);
    await user.click(within(menu).getByRole('button', { name: 'Rename' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Rename Act 1' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    fireEvent.contextMenu(within(row('Act 1')).getByText('Act 1'));
    await user.click(within(screen.getByRole('menu')).getByRole('button', { name: 'Delete Folder' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Delete Act 1' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts).toEqual([]);
    fireEvent.contextMenu(within(row('Act 1')).getByText('Act 1'));
    await user.click(within(screen.getByRole('menu')).getByRole('button', { name: 'Delete Folder' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Delete Act 1' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(posts).toEqual([{ op: 'rmdir', path: 'Act 1' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Create makes any kind by name, files it in the folder right-clicked and opens it', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn(), onChanged = vi.fn();
    show(onOpen, vi.fn(), 0, onChanged);
    fireEvent.contextMenu(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    await user.click(within(screen.getByRole('menu')).getByRole('button', { name: 'Create…' }));
    const dialog = screen.getByRole('dialog', { name: 'Create' });
    expect(within(dialog).getAllByRole('option').map(o => o.textContent)).toEqual(['Scene', 'NPC', 'Faction', 'Settlement', 'Point of Interest', 'Encounter']);
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Type' }), 'Faction');
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'The Ash Court{Enter}');
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ key: 'faction/ash-court', kind: 'faction', id: 'ash-court', name: 'The Ash Court' }));
    expect(createItem).toHaveBeenCalledWith(actions, 'faction', 'The Ash Court');
    expect(posts).toEqual([{ op: 'move', key: 'faction/ash-court', to: 'Act 1' }]);
    expect(onChanged).toHaveBeenCalledWith('faction');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("Create starts on the type of the folder right-clicked", async () => {
    const user = userEvent.setup();
    tree = { ...tree, folders: [...tree.folders, 'Cast'], defaults: { npc: 'Cast' } };
    show();
    fireEvent.contextMenu(within(await screen.findByRole('treeitem', { name: 'Cast' })).getByText('Cast'));
    await user.click(within(screen.getByRole('menu')).getByRole('button', { name: 'Create…' }));
    expect(screen.getByRole('combobox', { name: 'Type' })).toHaveValue('npc');
  });

  it('the Create Entity button opens Create for the folder picked', async () => {
    const user = userEvent.setup();
    tree = { ...tree, folders: [...tree.folders, 'Cast'], defaults: { npc: 'Cast' } };
    show();
    await user.click(within(await screen.findByRole('treeitem', { name: 'Cast' })).getByText('Cast'));
    await user.click(screen.getByRole('button', { name: 'Create Entity' }));
    const dialog = screen.getByRole('dialog', { name: 'Create' });
    expect(within(dialog).getByRole('combobox', { name: 'Type' })).toHaveValue('npc');
    expect(within(dialog).getByText(/Goes in Cast\./)).toBeInTheDocument();
  });

  it('right-click an item: open, rename it in place, delete it once asked', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn(), onChanged = vi.fn();
    show(onOpen, vi.fn(), 0, onChanged);
    fireEvent.contextMenu(within(await screen.findByRole('treeitem', { name: 'Ambush, Encounter' })).getByText('Ambush'));
    const menu = screen.getByRole('menu', { name: 'Ambush' });
    expect(within(menu).getAllByRole('button').map(b => b.textContent)).toEqual(['Open', 'Create…', 'New Folder', 'Rename', 'Delete']);
    await user.click(within(menu).getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Rename Ambush' });
    await user.clear(input);
    await user.type(input, 'Ambush at Dusk{Enter}');
    await waitFor(() => expect(renameItem).toHaveBeenCalledWith(actions, expect.objectContaining({ key: 'encounter/ambush' }), 'Ambush at Dusk'));
    expect(onChanged).toHaveBeenCalledWith('encounter');
    fireEvent.contextMenu(within(row('Ambush, Encounter')).getByText('Ambush'));
    await user.click(within(screen.getByRole('menu')).getByRole('button', { name: 'Delete' }));
    expect(deleteItem).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog', { name: 'Delete Ambush' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteItem).toHaveBeenCalledWith(actions, expect.objectContaining({ key: 'encounter/ambush' })));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("opens, files and shows a record on the graph, but never renames or deletes it", async () => {
    const user = userEvent.setup();
    tree = { ...tree, items: [...tree.items, { key: 'nemesis/vask', kind: 'nemesis', id: 'vask', name: 'Vask', folder: '' }] };
    const onGraph = vi.fn();
    vi.mocked(deleteItem).mockClear();
    render(<GmTree campaignId="vale" platform="web" version={0} onOpen={vi.fn()} onFolder={vi.fn()} actions={actions} onChanged={vi.fn()} onGraph={onGraph} />);
    fireEvent.contextMenu(within(await screen.findByRole('treeitem', { name: 'Vask, Nemesis' })).getByText('Vask'));
    const labels = within(screen.getByRole('menu', { name: 'Vask' })).getAllByRole('button').map(b => b.textContent);
    expect(labels.slice(0, 2)).toEqual(['Open', 'Show on Graph']);
    expect(labels).not.toContain('Rename');
    expect(labels).not.toContain('Delete');
    await user.click(screen.getByRole('button', { name: 'Show on Graph' }));
    expect(onGraph).toHaveBeenCalledWith(expect.objectContaining({ key: 'nemesis/vask' }));
    // Nor by the keys.
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'Delete' });
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'F2' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Rename Vask' })).toBeNull();
    // A scene has no record: not on the graph.
    await user.click(within(row('Act 1')).getByText('Act 1'));
    fireEvent.contextMenu(within(row('Crypt, Scene')).getByText('Crypt'));
    expect(screen.queryByRole('button', { name: 'Show on Graph' })).toBeNull();
  });

  it('right-click the empty space: create at the top, or a new folder', async () => {
    show();
    fireEvent.contextMenu(await screen.findByRole('tree'));
    expect(within(screen.getByRole('menu', { name: 'Folders' })).getAllByRole('button').map(b => b.textContent)).toEqual(['Create…', 'New Folder']);
  });
});

describe('a person dragged out of the tree', () => {
  it('carries their slug for a map to take; anything else only files', async () => {
    const user = userEvent.setup();
    show();
    await user.click(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    await user.click(within(row('Ashford')).getByText('Ashford'));
    const setData = vi.fn();
    fireEvent.dragStart(within(row('Odile Varn, NPC')).getByText('Odile Varn'), { dataTransfer: { setData, effectAllowed: '' } });
    expect(setData.mock.calls).toEqual([['text/plain', 'npc/odile'], ['application/x-gm-npc', 'odile']]);
    setData.mockClear();
    fireEvent.dragStart(within(row('Crypt, Scene')).getByText('Crypt'), { dataTransfer: { setData, effectAllowed: '' } });
    expect(setData.mock.calls).toEqual([['text/plain', 'scene/crypt']]);
  });
});
