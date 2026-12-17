import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { GmTreeKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { ContextMenuItem } from '../components/ContextMenuItem/ContextMenuItem.tsx';

export interface TreeMenuEntry { label: string; danger?: boolean; onSelect: () => void }

/** The folder tree's right-click menu, at the cursor that opened it. Escape, a click elsewhere or a pick closes it.
 * Drawn on the page's body: a dock window's own box would clip it. */
export function TreeMenu({ x, y, title, entries, onClose }: { x: number; y: number; title: string; entries: TreeMenuEntry[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('button')?.focus();
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key); };
  }, [onClose]);
  return createPortal(
    // Positioned through the DOM, not a style prop: it sits at the cursor that opened it.
    <div className="gm-tree-menu" role="menu" aria-label={title} ref={el => { box.current = el; el?.style.setProperty('translate', `${x}px ${y}px`); }}>
      <div className="gm-tree-menu-title">{title}</div>
      {entries.map(e => (
        <div key={e.label} role="menuitem" className={e.danger ? 'gm-tree-menu-danger' : undefined}>
          <ContextMenuItem label={e.label} onSelect={() => { onClose(); e.onSelect(); }} />
        </div>
      ))}
    </div>,
    document.body,
  );
}

function Modal({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  return createPortal(
    <div className="modal-overlay" onClick={onCancel}>
      <dialog className="modal" open aria-label={title} onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') onCancel(); }}>
        <div className="modal-header"><h2 className="modal-title">{title}</h2></div>
        {children}
      </dialog>
    </div>,
    document.body,
  );
}

/** Create: any kind the tree lists, by name, into `folder`; its own editor fills in the rest once it opens. */
export function CreateItemModal({ kinds, initialKind = kinds[0]!.kind, folder, onCreate, onCancel }: {
  kinds: { kind: GmTreeKind; label: string }[];
  /** The type it starts on; the first of `kinds` if unset. */
  initialKind?: GmTreeKind;
  folder: string;
  onCreate: (kind: GmTreeKind, name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<GmTreeKind>(initialKind);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    setBusy(true); setError(null);
    try { await onCreate(kind, name.trim()); } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  };
  return (
    <Modal title="Create" onCancel={onCancel}>
      <form className="modal-form" onSubmit={e => { e.preventDefault(); if (name.trim() && !busy) void create(); }}>
        <label className="modal-label">Type
          <select className="modal-input" value={kind} onChange={e => setKind(e.target.value as GmTreeKind)}>
            {kinds.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </label>
        <label className="modal-label">Name
          <input className="modal-input" autoFocus maxLength={80} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <p className="modal-hint">{folder ? `Goes in ${folder}.` : 'Goes at the top.'} It opens in its own window to fill in.</p>
        {error && <p className="gm-refusal" role="alert">{error}</p>}
        <div className="modal-actions">
          <Button type="button" variant="outline" color="secondary" onClick={onCancel}>Cancel</Button>
          <Button type="submit" disabled={!name.trim() || busy}>{busy ? 'Creating…' : 'Create'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Asked before anything is deleted: a thing (gone for good), or a folder (`folder`: what's in it stays, a level up). */
export function ConfirmDelete({ what, folder = false, onDelete, onCancel }: { what: string; folder?: boolean; onDelete: () => Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true); setError(null);
    try { await onDelete(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  };
  return (
    <Modal title={`Delete ${what}`} onCancel={onCancel}>
      <p className="modal-hint">{folder
        ? <>Delete the folder <strong>{what}</strong>? Anything in it is kept, and moves up a level.</>
        : <>Delete <strong>{what}</strong> from this game? This cannot be undone.</>}</p>
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <div className="modal-actions">
        <Button variant="outline" color="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="outline" color="danger" onClick={() => void remove()} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</Button>
      </div>
    </Modal>
  );
}
