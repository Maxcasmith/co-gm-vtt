import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { isRecordKind, type GmFolderOp, type GmTree as Tree, type GmTreeItem, type GmTreeKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import { buildTree, folderId, kindForFolder, parentOf, visibleRows, type TreeNode } from './gmTreeModel.ts';
import { createItem, deleteItem, renameItem, type TreeActionsEnv } from './gmTreeActions.ts';
import { NPC_DRAG } from './npcDrag.ts';
import { TreeIcon } from './GmTreeIcons.tsx';
import { ConfirmDelete, CreateItemModal, TreeMenu, type TreeMenuEntry } from './GmTreeMenu.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** Bumped whenever the page hears of an item made or deleted: the tree fetches again. */
  version: number;
  /** An item clicked (or Enter on it): the page takes it to its tab and opens it there. */
  onOpen: (item: GmTreeItem) => void;
  /** The folder last clicked, and the keys of every item in it or a folder inside it — sent again as the tree changes
   * (the NPC grid shows those people); null once that folder's gone. */
  onFolder?: (folder: { path: string; keys: string[] } | null) => void;
  /** How things are made, renamed and deleted (the right-click menu, Create). */
  actions: TreeActionsEnv;
  /** Something of this kind was made, renamed or deleted here: the page reads its lists again (and bumps `version`). */
  onChanged: (kind: GmTreeKind) => void;
  /** The right-click menu's "Show on Graph", for anything the Chronicle's graph draws. */
  onGraph?: (item: GmTreeItem) => void;
}

/** The kinds the Chronicle's graph doesn't draw: scenes and encounters have no record. */
const OFF_GRAPH = new Set<GmTreeKind>(['scene', 'encounter']);

/** An item as the tree lists it: with the folder it shows in. */
type Filed = Tree['items'][number];
type MenuTarget = { on: 'folder'; path: string; name: string } | { on: 'item'; item: Filed } | { on: 'top' };
type MenuAt = { x: number; y: number } & MenuTarget;

const KIND: Record<GmTreeKind, { icon: string; label: string }> = {
  scene: { icon: '▦', label: 'Scene' }, npc: { icon: '☺', label: 'NPC' }, faction: { icon: '⚑', label: 'Faction' },
  settlement: { icon: '⌂', label: 'Settlement' }, poi: { icon: '◉', label: 'Point of Interest' }, encounter: { icon: '⚔', label: 'Encounter' },
  nemesis: { icon: '☠', label: 'Nemesis' }, quest: { icon: '✦', label: 'Quest' }, session: { icon: '🕮', label: 'Session' },
};
const CREATABLE = (Object.keys(KIND) as GmTreeKind[]).filter(kind => !isRecordKind(kind)).map(kind => ({ kind, label: KIND[kind].label }));
const join = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
const under = (p: string, folder: string) => p === folder || p.startsWith(`${folder}/`);
const openKey = (campaignId: string) => `gm-tree-open:${campaignId}`;

function readOpen(campaignId: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(openKey(campaignId)) ?? '[]') as string[]); } catch { return new Set(); }
}

/**
 * The GM's folder tree (docs/CO-GM.md, Folders): every scene, NPC, faction, settlement, point of interest and encounter
 * in the game, in folders the GM makes — labels only, nothing moves on disk. Click (or Enter) opens an item in its tab;
 * arrows move, Right/Left open and close, F2 or a double-click renames a folder, Delete drops it (what's in it goes up a
 * level); drag items and folders onto a folder, or onto the empty space for the top — and a person onto the open scene or
 * settlement, to stand there (npcDrag.ts). Right-click a folder, an item or the
 * empty space for a menu: Create (any kind, by name, into that folder), New Folder, Rename, Delete — an item's delete
 * is the thing itself; either is asked first. Which folders are open is kept in this browser.
 */
export default function GmTree({ campaignId, platform, version, onOpen, onFolder, actions, onChanged, onGraph }: Props) {
  const [tree, setTree] = useState<Tree | null>(null);
  const [selected, setSelected] = useState('');
  const [open, setOpen] = useState(() => readOpen(campaignId));
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Filed | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<{ path: string; name: string } | null>(null);
  const [renamingItem, setRenamingItem] = useState<{ item: Filed; name: string } | null>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const seen = useRef<Set<string> | null>(null);

  const [shownFolder, setShownFolder] = useState<string | null>(null);
  useEffect(() => {
    if (!tree) return;
    onFolder?.(shownFolder === null ? null : { path: shownFolder, keys: tree.items.filter(i => under(i.folder, shownFolder)).map(i => i.key) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownFolder, tree]);
  const nodes = useMemo(() => (tree ? buildTree(tree, query) : []), [tree, query]);
  const shown = useMemo(() => visibleRows(nodes, open, !!query.trim()), [nodes, open, query]);
  const items = useMemo(() => new Map((tree?.items ?? []).map(i => [i.key, i])), [tree]);
  /** The folder new things go in: the one picked, or the picked item's. */
  const here = selected.startsWith('f:') ? selected.slice(2) : items.get(selected)?.folder ?? '';
  const hereRef = useRef(here);
  hereRef.current = here;

  const change = (op: GmFolderOp) => gmPost<Tree>(campaignId, 'tree', op, platform).then(t => { setTree(t); setError(null); return t; }, (err: Error) => { setError(err.message); return null; });

  useEffect(() => {
    void gmFetch<Tree>(campaignId, 'tree', platform).then(async t => {
      // Made since the last look, with a folder picked: filed there (a new item otherwise shows in its kind's folder).
      const fresh = seen.current && hereRef.current ? t.items.filter(i => !seen.current!.has(i.key) && i.folder !== hereRef.current) : [];
      seen.current = new Set(t.items.map(i => i.key));
      let latest: Tree | null = t;
      for (const i of fresh) latest = await gmPost<Tree>(campaignId, 'tree', { op: 'move', key: i.key, to: hereRef.current }, platform).catch(() => latest);
      setTree(latest);
    }, (err: Error) => setError(err.message));
  }, [campaignId, platform, version]);

  const setOpenSaved = (next: Set<string>) => {
    setOpen(next);
    try { localStorage.setItem(openKey(campaignId), JSON.stringify([...next])); } catch { /* storage blocked: open for this visit only */ }
  };
  const toggle = (path: string, to = !open.has(path)) => {
    const next = new Set(open);
    if (to) next.add(path); else next.delete(path);
    setOpenSaved(next);
  };
  const pick = (id: string, focus = false) => {
    setSelected(id);
    if (focus) rows.current.get(id)?.focus();
  };

  const activate = (node: TreeNode) => {
    pick(node.id);
    if (node.type === 'item') onOpen(node.item);
    else { toggle(node.path); setShownFolder(node.path); }
  };

  const newFolder = async (parent = here) => {
    const taken = new Set(tree?.folders ?? []);
    let name = 'New Folder';
    for (let n = 2; taken.has(join(parent, name)); n++) name = `New Folder ${n}`;
    const made = await change({ op: 'mkdir', path: join(parent, name) });
    if (!made) return;
    if (parent) toggle(parent, true);
    pick(folderId(join(parent, name)));
    setRenaming({ path: join(parent, name), name });
  };
  const rename = async () => {
    if (!renaming) return;
    const { path, name } = renaming;
    setRenaming(null);
    const to = join(parentOf(path), name.trim());
    if (!name.trim() || to === path) return;
    if (await change({ op: 'rename', from: path, to })) {
      setOpenSaved(new Set([...open].map(p => (under(p, path) ? to + p.slice(path.length) : p))));
      if (shownFolder !== null && under(shownFolder, path)) setShownFolder(to + shownFolder.slice(path.length));
      pick(folderId(to));
    }
  };
  const remove = async (path: string) => {
    const done = await change({ op: 'rmdir', path });
    setDeletingFolder(null);
    if (!done) return;
    pick(path.includes('/') ? folderId(parentOf(path)) : '');
    if (shownFolder !== null && under(shownFolder, path)) setShownFolder(null);
  };

  /** Made from Create: filed in `folder` ('' the top), then opened in its window. A scene comes back over the socket,
   * so it's filed when the tree next hears of it (the picked folder takes new things). */
  const create = async (kind: GmTreeKind, name: string) => {
    const folder = creating ?? '';
    pick(folder ? folderId(folder) : '');
    const id = await createItem(actions, kind, name);
    setCreating(null);
    if (id !== null) {
      const key = `${kind}/${id}`;
      const t = await change({ op: 'move', key, to: folder });
      if (t) seen.current?.add(key);
      if (folder) toggle(folder, true);
      pick(key);
      onOpen({ key, kind, id, name });
    }
    onChanged(kind);
  };
  const renameThing = async () => {
    if (!renamingItem) return;
    const { item, name } = renamingItem;
    setRenamingItem(null);
    if (!name.trim() || name.trim() === item.name) return;
    try { await renameItem(actions, item, name.trim()); setError(null); onChanged(item.kind); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };
  const removeThing = async (item: Filed) => {
    await deleteItem(actions, item);
    setDeleting(null);
    if (selected === item.key) pick(item.folder ? folderId(item.folder) : '');
    onChanged(item.kind);
  };
  const openMenu = (e: MouseEvent, at: MenuTarget) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, ...at });
  };
  const menuEntries = (m: MenuAt): TreeMenuEntry[] => {
    const into = m.on === 'folder' ? m.path : m.on === 'item' ? m.item.folder : '';
    const make = [{ label: 'Create…', onSelect: () => setCreating(into) }, { label: 'New Folder', onSelect: () => void newFolder(into) }];
    if (m.on === 'folder') return [...make, { label: 'Rename', onSelect: () => setRenaming({ path: m.path, name: m.name }) }, { label: 'Delete Folder', danger: true, onSelect: () => setDeletingFolder({ path: m.path, name: m.name }) }];
    if (m.on !== 'item') return make;
    const see = [{ label: 'Open', onSelect: () => onOpen(m.item) }, ...(onGraph && !OFF_GRAPH.has(m.item.kind) ? [{ label: 'Show on Graph', onSelect: () => onGraph(m.item) }] : [])];
    // A record is play's: opened and filed here, never renamed or deleted.
    if (isRecordKind(m.item.kind)) return [...see, ...make];
    return [...see, ...make, { label: 'Rename', onSelect: () => setRenamingItem({ item: m.item, name: m.item.name }) }, { label: 'Delete', danger: true, onSelect: () => setDeleting(m.item) }];
  };

  /** Something dropped on the folder `to` ('' the top). */
  const drop = (e: DragEvent, to: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(null);
    const id = e.dataTransfer.getData('text/plain');
    if (id.startsWith('f:')) {
      const from = id.slice(2), dest = join(to, from.slice(from.lastIndexOf('/') + 1));
      if (dest !== from && !under(to, from)) void change({ op: 'rename', from, to: dest }).then(t => { if (t && to) toggle(to, true); });
    } else if (items.has(id) && items.get(id)!.folder !== to) void change({ op: 'move', key: id, to }).then(t => { if (t && to) toggle(to, true); });
  };
  const dropOn = (to: string, id: string) => ({
    onDragOver: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); setDragOver(id); },
    onDragLeave: () => setDragOver(d => (d === id ? null : d)),
    onDrop: (e: DragEvent) => drop(e, to),
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (renaming || renamingItem) return;
    const at = shown.findIndex(r => r.node.id === selected);
    const row = shown[at];
    const go = (i: number) => { const r = shown[Math.max(0, Math.min(shown.length - 1, i))]; if (r) pick(r.node.id, true); };
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at < 0 ? 0 : at - 1),
      Home: () => go(0),
      End: () => go(shown.length - 1),
      ArrowRight: () => { if (row?.node.type === 'folder') { if (open.has(row.node.path) || query.trim()) go(at + 1); else toggle(row.node.path, true); } },
      ArrowLeft: () => {
        if (!row) return;
        if (row.node.type === 'folder' && open.has(row.node.path) && !query.trim()) return toggle(row.node.path, false);
        const parent = row.node.type === 'folder' ? parentOf(row.node.path) : row.node.item.folder;
        if (parent) pick(folderId(parent), true);
      },
      Enter: () => { if (row) activate(row.node); },
      F2: () => { if (row?.node.type === 'folder') setRenaming({ path: row.node.path, name: row.node.name }); else if (row && !isRecordKind(row.node.item.kind)) setRenamingItem({ item: row.node.item, name: row.node.item.name }); },
      Delete: () => { if (row?.node.type === 'folder') setDeletingFolder({ path: row.node.path, name: row.node.name }); else if (row && !isRecordKind(row.node.item.kind)) setDeleting(row.node.item); },
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };

  const render = (list: TreeNode[], depth: number) => list.map(node => {
    const isFolder = node.type === 'folder';
    const expanded = isFolder && (open.has(node.path) || !!query.trim());
    const name = isFolder ? node.name : node.item.name;
    const dropTo = isFolder ? node.path : node.item.folder;
    return (
      <li key={node.id} role="treeitem" aria-label={isFolder ? name : `${name}, ${KIND[node.item.kind].label}`} aria-level={depth + 1}
        aria-selected={selected === node.id} aria-expanded={isFolder ? expanded : undefined} tabIndex={selected === node.id || (!selected && depth === 0 && node === nodes[0]) ? 0 : -1}
        ref={el => { if (el) rows.current.set(node.id, el); else rows.current.delete(node.id); }} className="gm-tree-node">
        <div className={`gm-tree-row${selected === node.id ? ' gm-tree-row--selected' : ''}${dragOver === node.id ? ' gm-tree-row--drop' : ''}`}
          draggable={!renaming && !renamingItem} onDragStart={e => { e.stopPropagation(); e.dataTransfer.setData('text/plain', node.id); if (!isFolder && node.item.kind === 'npc') e.dataTransfer.setData(NPC_DRAG, node.item.id); e.dataTransfer.effectAllowed = 'move'; }}
          {...dropOn(dropTo, node.id)}
          onClick={() => activate(node)} onDoubleClick={() => isFolder && setRenaming({ path: node.path, name: node.name })}
          onContextMenu={e => { pick(node.id); openMenu(e, isFolder ? { on: 'folder', path: node.path, name: node.name } : { on: 'item', item: node.item }); }}>
          <span className="gm-tree-icon" aria-hidden="true">{isFolder ? <TreeIcon icon={expanded ? 'folderOpen' : 'folder'} /> : KIND[node.item.kind].icon}</span>
          {isFolder && renaming?.path === node.path ? (
            <input className="modal-input gm-tree-rename" aria-label={`Rename ${node.name}`} autoFocus value={renaming.name}
              onChange={e => setRenaming({ path: node.path, name: e.target.value })} onClick={e => e.stopPropagation()}
              onBlur={() => void rename()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') void rename(); if (e.key === 'Escape') setRenaming(null); }} />
          ) : !isFolder && renamingItem?.item.key === node.item.key ? (
            <input className="modal-input gm-tree-rename" aria-label={`Rename ${node.item.name}`} autoFocus value={renamingItem.name}
              onChange={e => setRenamingItem({ item: node.item, name: e.target.value })} onClick={e => e.stopPropagation()}
              onBlur={() => void renameThing()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') void renameThing(); if (e.key === 'Escape') setRenamingItem(null); }} />
          ) : <span className="gm-tree-name">{name}</span>}
        </div>
        {expanded && node.children.length > 0 && <ul role="group" className="gm-tree-group">{render(node.children, depth + 1)}</ul>}
      </li>
    );
  });

  return (
    <section className="gm-panel gm-tree" aria-label="Folders">
      <div className="gm-row">
        <Tooltip as={Button} text="Create Entity" aria-label="Create Entity" size="sm" variant="ghost" className="gm-tree-tool" onClick={() => setCreating(here)}><TreeIcon icon="filePlus" /></Tooltip>
        <Tooltip as={Button} text="Create Folder" aria-label="Create Folder" size="sm" variant="ghost" className="gm-tree-tool" onClick={() => void newFolder()}><TreeIcon icon="folderPlus" /></Tooltip>
      </div>
      <input className="modal-input" type="search" aria-label="Search the folders" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)} />
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <ul role="tree" aria-label="Folders and items" className={`gm-tree-root${dragOver === '' ? ' gm-tree-root--drop' : ''}`} onKeyDown={onKeyDown} {...dropOn('', '')}
        onContextMenu={e => openMenu(e, { on: 'top' })}>
        {render(nodes, 0)}
      </ul>
      {tree && !nodes.length && <p className="gm-hint">{query.trim() ? 'Nothing matches.' : 'Nothing here yet.'}</p>}
      {menu && <TreeMenu x={menu.x} y={menu.y} title={menu.on === 'folder' ? menu.name : menu.on === 'item' ? menu.item.name : 'Folders'} entries={menuEntries(menu)} onClose={() => setMenu(null)} />}
      {creating !== null && <CreateItemModal kinds={CREATABLE} initialKind={tree ? kindForFolder(tree, creating) : undefined} folder={creating} onCreate={create} onCancel={() => setCreating(null)} />}
      {deleting && <ConfirmDelete what={deleting.name} onDelete={() => removeThing(deleting)} onCancel={() => setDeleting(null)} />}
      {deletingFolder && <ConfirmDelete folder what={deletingFolder.name} onDelete={() => remove(deletingFolder.path)} onCancel={() => setDeletingFolder(null)} />}
    </section>
  );
}
