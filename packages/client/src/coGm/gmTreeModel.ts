import { GM_TREE_KINDS, isRecordKind, type GmTree, type GmTreeKind } from 'shared';

/** A row's id in the tree: a folder by its path, an item by its key. */
export const folderId = (path: string) => `f:${path}`;
export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** The kind Create starts on in `folder`: the one whose own folder it is, or is inside (nearest first, renamed or not);
 * else the one kind filed straight in it. Undefined when neither says, or it's a kind the GM can't make. */
export function kindForFolder(tree: GmTree, folder: string): GmTreeKind | undefined {
  for (let path = folder; path; path = parentOf(path)) {
    const own = GM_TREE_KINDS.find(k => !isRecordKind(k) && tree.defaults?.[k] === path);
    if (own) return own;
  }
  const [kind, ...others] = new Set(tree.items.filter(i => folder && i.folder === folder).map(i => i.kind));
  return kind && !others.length && !isRecordKind(kind) ? kind : undefined;
}

export type TreeNode =
  | { type: 'folder'; id: string; path: string; name: string; children: TreeNode[] }
  | { type: 'item'; id: string; item: GmTree['items'][number] };

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
const sorted = (nodes: TreeNode[]) => nodes.sort((a, b) =>
  a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : byName(a.type === 'folder' ? a.name : a.item.name, b.type === 'folder' ? b.name : b.item.name));

/** The folders as nested nodes, folders first then items, each by name. With a search, only items whose name has it,
 * and the folders on the way to them; a folder whose own name has it keeps everything in it. */
export function buildTree(tree: GmTree, query = ''): TreeNode[] {
  const q = query.trim().toLowerCase();
  const folders = new Map<string, TreeNode & { type: 'folder' }>();
  const root: TreeNode[] = [];
  const childrenOf = (path: string) => (path ? folders.get(path)?.children : root) ?? root;
  for (const path of [...tree.folders].sort((a, b) => a.split('/').length - b.split('/').length)) {
    const node = { type: 'folder' as const, id: folderId(path), path, name: path.slice(path.lastIndexOf('/') + 1), children: [] };
    folders.set(path, node);
    childrenOf(parentOf(path)).push(node);
  }
  for (const item of tree.items) childrenOf(item.folder).push({ type: 'item', id: item.key, item });
  // `all`: inside a folder whose name matched, everything stays.
  const keep = (nodes: TreeNode[], all: boolean): TreeNode[] => sorted(nodes.flatMap((n): TreeNode[] => {
    if (n.type === 'item') return all || n.item.name.toLowerCase().includes(q) ? [n] : [];
    const whole = all || n.name.toLowerCase().includes(q);
    const children = keep(n.children, whole);
    return whole || children.length ? [{ ...n, children }] : [];
  }));
  return keep(root, !q);
}

/** The rows on screen, in order, with their depth: a folder's children only while it's open (all of them, searching). */
export function visibleRows(nodes: TreeNode[], open: Set<string>, searching = false, depth = 0): { node: TreeNode; depth: number }[] {
  return nodes.flatMap(node => [
    { node, depth },
    ...(node.type === 'folder' && (searching || open.has(node.path)) ? visibleRows(node.children, open, searching, depth + 1) : []),
  ]);
}

/** Only one kind of item, and only the folders on the way to one (Scenes' start page lists just the scenes). */
export function onlyKind(tree: GmTree, kind: GmTree['items'][number]['kind']): GmTree {
  const items = tree.items.filter(i => i.kind === kind);
  const used = new Set(items.flatMap(i => i.folder.split('/').map((_, n, parts) => parts.slice(0, n + 1).join('/'))));
  return { folders: tree.folders.filter(f => used.has(f)), items };
}
