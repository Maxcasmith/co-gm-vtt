import { useMemo } from 'react';
import { CHRONICLE_KINDS, chronicleKey, type ChronicleLink, type ChroniclePage, type ChronicleText } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import ChronicleGraph from './ChronicleGraph.tsx';
import { KIND_LABEL } from './chronicleLabels.ts';
import type { ChronicleState } from './useChronicle.ts';
import '../styles/gm-chronicle.css';

interface Props {
  /** The Chronicle's state, held by the page (useChronicle): the list in Context shares it. */
  c: ChronicleState;
  /** The page's Edit: where the GM edits it (api coGm/chronicle.ts `edit`). */
  onEdit: (edit: NonNullable<ChroniclePage['edit']>) => void;
}

/** The Page view's icon: a sheet with a folded corner and lines of text, drawn in currentColor (as MenuIcon's), so it
 * takes the button's gold, its dark on the gold fill, and its grey when off — like the bar's other icons. */
function PageIcon() {
  return (
    <svg className="gm-chronicle-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3.5H6.5A1.5 1.5 0 0 0 5 5v14a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5z" />
      <path d="M14 3.5v5h5M8.5 12.5h7M8.5 16h7" />
    </svg>
  );
}

/** A run of page text: plain words, and the pages it names as links. */
function Text({ text, onOpen }: { text: ChronicleText; onOpen: (key: string) => void }) {
  return (
    <>
      {text.map((part, i) => (typeof part === 'string'
        ? <span key={i}>{part}</span>
        : <Button key={i} variant="ghost" size="sm" className="gm-chronicle-inline" onClick={() => onOpen(chronicleKey(part))}>{part.name}</Button>))}
    </>
  );
}

function LinkList({ title, links, onOpen }: { title: string; links: ChronicleLink[]; onOpen: (key: string) => void }) {
  if (!links.length) return null;
  return (
    <section className="gm-chronicle-section">
      <h3>{title}</h3>
      <ul className="gm-chronicle-links">
        {links.map(l => (
          <li key={`${chronicleKey(l.ref)}-${l.why}`}>
            <Button variant="outline" color="secondary" size="sm" onClick={() => onOpen(chronicleKey(l.ref))}>{l.ref.name}</Button>
            <span className="gm-chronicle-why">{KIND_LABEL[l.ref.kind]} · {l.why}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The Chronicle's list of pages, by kind, with search: the window's tools, so it shows in Context. */
export function ChronicleIndex({ c }: { c: ChronicleState }) {
  const { index, query, setQuery, current, open } = c;
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pages = (index?.pages ?? []).filter(p => !q || p.name.toLowerCase().includes(q));
    return CHRONICLE_KINDS.map(kind => ({ kind, pages: pages.filter(p => p.kind === kind) })).filter(g => g.pages.length);
  }, [index, query]);

  return (
    <nav className="gm-panel gm-chronicle-index" aria-label="Chronicle pages">
      <input className="modal-input" type="search" aria-label="Search the chronicle" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)} />
      {groups.map(g => (
        <div key={g.kind} className="gm-chronicle-group">
          <h3>{KIND_LABEL[g.kind]}</h3>
          <ul>
            {g.pages.map(p => (
              <li key={chronicleKey(p)}>
                <Button variant={chronicleKey(p) === current ? 'fill' : 'ghost'} size="sm" aria-current={chronicleKey(p) === current ? 'page' : undefined}
                  onClick={() => open(chronicleKey(p))}>{p.name}</Button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {index && !groups.length && <p className="gm-empty">{query.trim() ? 'Nothing matches.' : 'Nothing on file yet.'}</p>}
    </nav>
  );
}

/**
 * The Chronicle (docs/CO-GM.md "Chronicle"): every person, faction, place, nemesis, hero, quest and session on file as a
 * dot on a graph of how they connect (what it opens on), or as a page — what play and triage wrote about it, what it
 * links to, and what links back. Its list of pages is in Context (ChronicleIndex). Read only: a page's Edit opens it
 * where it's edited. Read again with Refresh (after a session's triage, say).
 */
export default function Chronicle({ c, onEdit }: Props) {
  const { index, page, current, view, setView, error, refresh, open, back, canGoBack } = c;
  // Edit only on a page that has an editor; it keeps its place either way, so the bar never shifts.
  const edit = view === 'page' ? page?.edit : undefined;
  return (
    <section className="gm-panel gm-chronicle" aria-label="Chronicle">
      <div className="gm-chronicle-main">
        {/* Icons, each named in its tooltip: Back and the view on the left, Refresh and Edit on the right. */}
        <div className="gm-chronicle-bar">
          <Tooltip as={Button} text="Back" aria-label="Back" size="sm" variant="ghost" className="gm-chronicle-tool" disabled={!canGoBack} onClick={back}>
            <span aria-hidden="true">←</span>
          </Tooltip>
          <div className="gm-chronicle-views" role="group" aria-label="View">
            <Tooltip as={Button} text="Page" aria-label="Page" size="sm" variant={view === 'page' ? 'fill' : 'ghost'} className="gm-chronicle-tool"
              aria-pressed={view === 'page'} onClick={() => setView('page')}><PageIcon /></Tooltip>
            <Tooltip as={Button} text="Graph" aria-label="Graph" size="sm" variant={view === 'graph' ? 'fill' : 'ghost'} className="gm-chronicle-tool"
              aria-pressed={view === 'graph'} onClick={() => setView('graph')}><span aria-hidden="true">🕸</span></Tooltip>
          </div>
          <span className="gm-chronicle-bar-gap" />
          <Tooltip as={Button} text="Refresh" aria-label="Refresh" size="sm" variant="ghost" className="gm-chronicle-tool" onClick={refresh}>
            <span aria-hidden="true">⟳</span>
          </Tooltip>
          <Tooltip as={Button} text={edit ? 'Edit' : 'Nothing to edit here'} aria-label="Edit" size="sm" variant="ghost" className="gm-chronicle-tool"
            disabled={!edit} onClick={() => { if (edit) onEdit(edit); }}><span aria-hidden="true">✎</span></Tooltip>
        </div>
        {error && <p className="gm-refusal" role="alert">{error}</p>}
        {view === 'graph' && index && <ChronicleGraph index={index} current={current} onOpen={open} />}
        {view === 'page' && !page && <p className="gm-hint">Pick a page from the list in Context, or a dot on the graph.</p>}
        {view === 'page' && page && (
          <article className="gm-chronicle-page" aria-label={page.ref.name}>
            <h2 className="gm-panel-title">{page.ref.name} <span className="gm-chronicle-why">{KIND_LABEL[page.ref.kind]}</span></h2>
            {page.facts.length > 0 && (
              <dl className="gm-chronicle-facts">
                {page.facts.map(([label, value], i) => (
                  <div key={`${label}-${i}`}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            )}
            {page.sections.map((s, i) => (
              <section key={`${s.title}-${i}`} className="gm-chronicle-section">
                <h3>{s.title}</h3>
                {s.blocks.map((b, j) => (b.type === 'paragraph'
                  ? <p key={j}><Text text={b.text} onOpen={open} /></p>
                  : <ul key={j}>{b.items.map((item, k) => <li key={k}><Text text={item} onOpen={open} /></li>)}</ul>))}
              </section>
            ))}
            <LinkList title="Links to" links={page.links} onOpen={open} />
            <LinkList title="Linked from" links={page.backlinks} onOpen={open} />
          </article>
        )}
      </div>
    </section>
  );
}
