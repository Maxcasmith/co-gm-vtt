import { useEffect, useState } from 'react';
import type { Quest } from 'shared';
import { Button } from './components/Button/Button.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  quests: Quest[];
  act: number;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

// Quest descriptions come as either a single sentence (older/hardcoded quests) or several "- " bullet lines
// (LLM-authored dungeon beats) — split into real list items only when there's more than one, so a plain one-liner
// still reads as an ordinary paragraph.
function descriptionBullets(description: string): string[] | null {
  const lines = description.split('\n').map(l => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
  return lines.length > 1 ? lines : null;
}

// The quest log as an open book: the left page is the contents (open quests, then completed ones), the right page
// is the chosen quest written out. Arrow keys and the page corners turn to the next or previous quest.
export default function QuestLog({ open, onClose, quests, act }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const pages = [...quests.filter(q => q.status === 'open'), ...quests.filter(q => q.status === 'resolved')];
  const index = Math.max(0, pages.findIndex(q => q.id === selectedId));
  const current = pages[index];
  const turn = (by: number) => {
    const next = pages[index + by];
    if (next) setSelectedId(next.id);
  };

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === 'ArrowRight') turn(1);
      if (e.key === 'ArrowLeft') turn(-1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  const contents = (status: Quest['status'], heading: string) => {
    const list = pages.filter(q => q.status === status);
    if (!list.length) return null;
    return (
      <section className="quest-book-contents-section">
        <h3 className="quest-book-contents-heading">{heading}</h3>
        <ol className="quest-book-contents-list">
          {list.map(q => {
            const page = pages.indexOf(q) + 1;
            return (
              <li key={q.id}>
                <Button
                  variant="ghost"
                  className={`quest-book-entry${q === current ? ' quest-book-entry--current' : ''}${q.status === 'resolved' ? ' quest-book-entry--resolved' : ''}`}
                  onClick={() => setSelectedId(q.id)}
                  aria-current={q === current ? 'page' : undefined}
                >
                  <span className="quest-book-entry-name">{q.name}</span>
                  <span className="quest-book-entry-leader" aria-hidden />
                  <span className="quest-book-entry-page">{page}</span>
                </Button>
              </li>
            );
          })}
        </ol>
      </section>
    );
  };

  const bullets = current && descriptionBullets(current.description);

  return (
    <div className="journal-scrim quest-book-scrim" onClick={onClose}>
      <div className="quest-book" role="dialog" aria-label="Quest Log" onClick={e => e.stopPropagation()}>
        <Button variant="outline" color="secondary" className="sheet-close quest-book-close" onClick={onClose} aria-label="Close">×</Button>

        <div className="quest-book-page quest-book-page--left">
          <p className="quest-book-act">Act {ROMAN[act - 1] ?? act}</p>
          <h2 className="quest-book-title">Quest Log</h2>
          <div className="quest-book-flourish" aria-hidden>❦</div>
          {pages.length === 0 ? (
            <p className="quest-book-empty">These pages are blank — the story is just beginning.</p>
          ) : (
            <>
              {contents('open', 'Underway')}
              {contents('resolved', 'Completed')}
            </>
          )}
          <span className="quest-book-folio quest-book-folio--left">i</span>
        </div>

        <div className="quest-book-spine" aria-hidden />

        <div className="quest-book-page quest-book-page--right">
          {current ? (
            <article key={current.id} className="quest-book-leaf">
              {current.status === 'resolved' && <span className="quest-book-seal" aria-label="Completed">Done</span>}
              <h2 className="quest-book-quest-name">{current.name}</h2>
              <div className="quest-book-rule" aria-hidden />
              {bullets ? (
                <ul className="quest-book-steps">
                  {bullets.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
              ) : (
                <p className="quest-book-text">{current.description}</p>
              )}
              {current.log.length > 0 && (
                <>
                  <h3 className="quest-book-notes-heading">Notes</h3>
                  <ul className="quest-book-notes">
                    {current.log.map((entry, i) => (
                      <li key={i}>
                        <span className="quest-book-note-date">{entry.date}</span>
                        {entry.text}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </article>
          ) : (
            <p className="quest-book-empty">Nothing written here yet.</p>
          )}
          {pages.length > 0 && (
            <div className="quest-book-turns">
              <Button variant="ghost" className="quest-book-turn" onClick={() => turn(-1)} disabled={index === 0} aria-label="Previous quest">‹</Button>
              <span className="quest-book-folio">{index + 1}</span>
              <Button variant="ghost" className="quest-book-turn" onClick={() => turn(1)} disabled={index >= pages.length - 1} aria-label="Next quest">›</Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
