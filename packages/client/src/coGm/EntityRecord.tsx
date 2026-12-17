import { useEffect, useState } from 'react';
import { CHRONICLE_KINDS, chronicleKey, type ChronicleLink, type ChroniclePage, type ChronicleRef, type ChronicleText } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import { gmFetch } from './gmFetch.ts';
import { KIND_LABEL, KIND_ONE } from './chronicleLabels.ts';
import type { RecordTrail } from './useRecordTrail.ts';
import '../styles/gm-chronicle.css';

interface Props {
  campaignId: string;
  platform: Platform;
  /** Whose record, as `<kind>/<id>` (shared chronicleKey). */
  of: string;
  /** Bumped when something on file may have changed: read again. */
  version: number;
  trail: RecordTrail;
  /** What the form above it already shows, by label and title: left out here, and its name with them. */
  hide?: { facts?: string[]; sections?: string[] };
}

type Follow = (to: ChronicleRef) => void;

/** A run of record text: plain words, and what it names as links. */
function Text({ text, onFollow }: { text: ChronicleText; onFollow: Follow }) {
  return (
    <>
      {text.map((part, i) => (typeof part === 'string'
        ? <span key={i}>{part}</span>
        : <Button key={i} variant="ghost" size="sm" className="gm-chronicle-inline" onClick={() => onFollow(part)}>{part.name}</Button>))}
    </>
  );
}

/** A record's links one way, by kind: each a link, with why beside it. */
function LinkList({ title, links, onFollow }: { title: string; links: ChronicleLink[]; onFollow: Follow }) {
  if (!links.length) return null;
  const groups = CHRONICLE_KINDS.map(kind => ({ kind, links: links.filter(l => l.ref.kind === kind) })).filter(g => g.links.length);
  return (
    <section className="gm-chronicle-section">
      <h3>{title}</h3>
      <dl className="gm-record-links">
        {groups.map(g => (
          <div key={g.kind}>
            <dt>{KIND_LABEL[g.kind]}</dt>
            {g.links.map(l => (
              <dd key={`${l.ref.id}-${l.why}`}>
                <Button variant="ghost" size="sm" className="gm-chronicle-inline" onClick={() => onFollow(l.ref)}>{l.ref.name}</Button>
                <span className="gm-chronicle-why">{l.why}</span>
              </dd>
            ))}
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * What's on file about one person, faction, place, nemesis, hero, quest or session (docs/CO-GM.md, Records): what play
 * and triage wrote, what it links to and what links back. Read only, shown in that thing's own window; a link opens the
 * other one in its window, and Back returns here.
 */
export default function EntityRecord({ campaignId, platform, of, version, trail, hide }: Props) {
  const [page, setPage] = useState<ChroniclePage | null>(null);
  const [error, setError] = useState<{ of: string; message: string } | null>(null);
  useEffect(() => {
    let live = true;
    gmFetch<ChroniclePage>(campaignId, `chronicle/${of}`, platform).then(
      p => { if (live) { setPage(p); setError(null); } },
      (err: Error) => { if (live) setError({ of, message: err.message }); },
    );
    return () => { live = false; };
  }, [campaignId, platform, of, version]);

  if (error?.of === of) return <p className="gm-hint">{error.message === 'No such page' ? 'Nothing on file yet.' : error.message}</p>;
  // Another one's, still up while this one is read.
  if (!page || chronicleKey(page.ref) !== of) return null;
  const follow: Follow = to => trail.follow(page.ref, to);
  const facts = page.facts.filter(([label]) => !hide?.facts?.includes(label));
  const sections = page.sections.filter(s => !hide?.sections?.includes(s.title));
  const bare = !facts.length && !sections.length && !page.links.length && !page.backlinks.length;
  return (
    <article className="gm-panel gm-record" aria-label={`Record: ${page.ref.name}`}>
      {(!hide || trail.canGoBack(of)) && <div className="gm-record-head">
        {trail.canGoBack(of) && (
          <Tooltip as={Button} text={`Back to ${trail.backTo}`} aria-label="Back" size="sm" variant="ghost" className="gm-chronicle-tool" onClick={trail.back}>
            <span aria-hidden="true">←</span>
          </Tooltip>
        )}
        {!hide && <h2 className="gm-panel-title">{page.ref.name} <span className="gm-chronicle-why">{KIND_ONE[page.ref.kind]}</span></h2>}
      </div>}
      {bare && <p className="gm-hint">Nothing more on file yet.</p>}
      {facts.length > 0 && (
        <dl className="gm-chronicle-facts">
          {facts.map(([label, value], i) => <div key={`${label}-${i}`}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
      {sections.map((s, i) => (
        <section key={`${s.title}-${i}`} className="gm-chronicle-section">
          <h3>{s.title}</h3>
          {s.blocks.map((b, j) => (b.type === 'paragraph'
            ? <p key={j}><Text text={b.text} onFollow={follow} /></p>
            : <ul key={j}>{b.items.map((item, k) => <li key={k}><Text text={item} onFollow={follow} /></li>)}</ul>))}
        </section>
      ))}
      <LinkList title="Links to" links={page.links} onFollow={follow} />
      <LinkList title="Linked from" links={page.backlinks} onFollow={follow} />
    </article>
  );
}
