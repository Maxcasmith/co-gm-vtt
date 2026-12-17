import { useEffect, useMemo, useState } from 'react';
import type { GmTree, GmTreeKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import { TreeIcon } from './GmTreeIcons.tsx';
import { buildTree, onlyKind, type TreeNode } from './gmTreeModel.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The folder tree's version: bumped when things change, so the list reads again. */
  version: number;
  /** What it lists and makes, and what it's called ("Scene"). */
  kind: GmTreeKind;
  noun: string;
  /** Make one; a refusal shows here. */
  onNew: (name: string) => void | Promise<unknown>;
  onOpen: (id: string) => void;
}

const ICON: Partial<Record<GmTreeKind, string>> = { scene: '▦', settlement: '⌂' };

/** A window with nothing open (Scenes, Settlements): make one by name, or open one of this kind from the folder tree's,
 * in their folders. */
export default function PickStart({ campaignId, platform, version, kind, noun, onNew, onOpen }: Props) {
  const one = noun.toLowerCase();
  const [name, setName] = useState('');
  const [tree, setTree] = useState<GmTree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Folders the GM closed (all start open); a filter shows everything that matches, open.
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const toggle = (path: string) => setClosed(c => { const next = new Set(c); if (!next.delete(path)) next.add(path); return next; });
  const searching = !!query.trim();
  useEffect(() => {
    void gmFetch<GmTree>(campaignId, 'tree', platform).then(t => { setTree(t); setError(null); }, (err: Error) => setError(err.message));
  }, [campaignId, platform, version]);
  const nodes = useMemo(() => (tree ? buildTree(onlyKind(tree, kind), query) : []), [tree, kind, query]);

  const render = (list: TreeNode[]) => list.map(node => {
    if (node.type === 'item') return (
      <li key={node.id} className="gm-tree-node">
        <button type="button" className="gm-tree-row gm-start-open" onClick={() => onOpen(node.item.id)}>
          <span className="gm-tree-icon" aria-hidden="true">{ICON[kind] ?? '•'}</span><span className="gm-tree-name">{node.item.name}</span>
        </button>
      </li>
    );
    const open = searching || !closed.has(node.path);
    return (
      <li key={node.id} className="gm-tree-node">
        <button type="button" className="gm-tree-row gm-start-open" aria-expanded={open} disabled={searching} onClick={() => toggle(node.path)}>
          <span className="gm-tree-icon" aria-hidden="true"><TreeIcon icon={open ? 'folderOpen' : 'folder'} /></span><span className="gm-tree-name">{node.name}</span>
        </button>
        {open && <ul className="gm-tree-group" aria-label={node.name}>{render(node.children)}</ul>}
      </li>
    );
  });

  return (
    <section className="gm-panel gm-start" aria-label={`Pick a ${one}`}>
      <h3 className="gm-panel-title">{`New ${noun}`}</h3>
      <form className="gm-row" onSubmit={e => { e.preventDefault(); if (name.trim()) void Promise.resolve(onNew(name.trim())).catch((err: Error) => setError(err.message)); }}>
        <input className="modal-input" aria-label={`New ${one} name`} placeholder="Name it" value={name} onChange={e => setName(e.target.value)} />
        <Button size="sm" type="submit" disabled={!name.trim()}>{`New ${noun}`}</Button>
      </form>
      <h3 className="gm-panel-title">{`Open a ${noun}`}</h3>
      <input className="modal-input" type="search" aria-label={`Filter ${one}s`} placeholder="Filter" value={query} onChange={e => setQuery(e.target.value)} />
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      {nodes.length > 0 && <ul className="gm-tree-root gm-start-list" aria-label={`${noun}s`}>{render(nodes)}</ul>}
      {tree && !nodes.length && <p className="gm-hint">{searching ? `No ${one} matches.` : `No ${one}s yet. Make one above.`}</p>}
    </section>
  );
}
