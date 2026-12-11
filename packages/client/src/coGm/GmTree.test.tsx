// The GM's folder tree (docs/CO-GM.md, Folders): folders are labels — the tree opens items, files them and the folders.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GmTree as Tree } from 'shared';
import GmTree from './GmTree.tsx';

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

const show = (onOpen = vi.fn(), onFolder = vi.fn(), version = 0) => render(<GmTree campaignId="vale" platform="web" version={version} onOpen={onOpen} onFolder={onFolder} />);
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
    await user.click(screen.getByRole('button', { name: 'New Folder' }));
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
    rerender(<GmTree campaignId="vale" platform="web" version={1} onOpen={vi.fn()} onFolder={vi.fn()} />);
    await waitFor(() => expect(posts).toEqual([{ op: 'move', key: 'npc/hale', to: 'Act 1' }]));
  });
});
