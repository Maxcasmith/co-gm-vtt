import { useEffect, useState } from 'react';
import type { Quest, QuestGoal, QuestlineSummary } from 'shared';
import { Button } from './components/Button/Button.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  quests: Quest[];
  /** The questlines those quests belong to — names and states only. */
  questlines: QuestlineSummary[];
  act: number;
  /** The backup for a quest end the narrator missed: marks an open quest done, paying nothing. */
  onResolve: (questId: string) => void;
}

const SECTIONS: Array<{ status: Quest['status']; heading: string }> = [
  { status: 'open', heading: 'Underway' },
  { status: 'resolved', heading: 'Completed' },
  { status: 'failed', heading: 'Failed' },
];
const SEAL: Partial<Record<Quest['status'], string>> = { resolved: 'Done', failed: 'Failed' };
const GOAL_MARK: Record<QuestGoal['status'], { mark: string; label: string }> = {
  open: { mark: '○', label: 'not yet' },
  met: { mark: '✓', label: 'done' },
  blocked: { mark: '✗', label: 'can no longer happen' },
};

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
export default function QuestLog({ open, onClose, quests, questlines, act, onResolve }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const pages = SECTIONS.flatMap(s => quests.filter(q => q.status === s.status));
  // A questline is named in the log once it holds more than one quest the party has seen; a one-off is just its quest.
  const lineOf = (q: Quest) => quests.filter(x => x.questlineId === q.questlineId).length > 1 ? questlines.find(l => l.id === q.questlineId) : undefined;
  const index = Math.max(0, pages.findIndex(q => q.id === selectedId));
  const current = pages[index];
  const turn = (by: number) => {
    const next = pages[index + by];
    if (next) setSelectedId(next.id);
  };

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); if (confirming) setConfirming(null); else onClose(); }
      if (e.key === 'ArrowRight') turn(1);
      if (e.key === 'ArrowLeft') turn(-1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  const entry = (q: Quest) => (
    <li key={q.id}>
      <Button
        variant="ghost"
        className={`quest-book-entry${q === current ? ' quest-book-entry--current' : ''}${q.status !== 'open' ? ` quest-book-entry--${q.status}` : ''}`}
        onClick={() => setSelectedId(q.id)}
        aria-current={q === current ? 'page' : undefined}
      >
        <span className="quest-book-entry-name">{q.name}</span>
        <span className="quest-book-entry-leader" aria-hidden />
        <span className="quest-book-entry-page">{pages.indexOf(q) + 1}</span>
      </Button>
    </li>
  );

  // Each section lists its quests in order, a questline's together under its name.
  const contents = (status: Quest['status'], heading: string) => {
    const list = pages.filter(q => q.status === status);
    if (!list.length) return null;
    // Every group is made with its first quest in it, so `group[0]` always exists.
    const groups = list.reduce<Array<[Quest, ...Quest[]]>>((acc, q) => {
      const group = acc.find(g => g[0].questlineId === q.questlineId);
      if (group) group.push(q); else acc.push([q]);
      return acc;
    }, []);
    return (
      <section key={status} className="quest-book-contents-section">
        <h3 className="quest-book-contents-heading">{heading}</h3>
        <ol className="quest-book-contents-list">
          {groups.map(group => {
            const line = lineOf(group[0]);
            return line ? (
              <li key={line.id} className="quest-book-line">
                <span className="quest-book-line-name">{line.name}</span>
                <ol className="quest-book-contents-list quest-book-line-quests">{group.map(entry)}</ol>
              </li>
            ) : group.map(entry);
          })}
        </ol>
      </section>
    );
  };

  const bullets = current && descriptionBullets(current.description);
  const currentLine = current && lineOf(current);
  const summary = current && questlines.find(l => l.id === current.questlineId);
  const returnTo = summary?.returnTo;
  const reward = current?.status === 'open' ? summary?.reward : undefined;

  return (
    <div className="journal-scrim quest-book-scrim" onClick={onClose}>
      <Button variant="outline" color="secondary" className="sheet-close quest-book-close" onClick={onClose} aria-label="Close">×</Button>
      <div className="quest-book" role="dialog" aria-label="Quest Log" onClick={e => e.stopPropagation()}>

        <div className="quest-book-page quest-book-page--left">
          <p className="quest-book-act">Act {ROMAN[act - 1] ?? act}</p>
          <h2 className="quest-book-title">Quest Log</h2>
          <div className="quest-book-flourish" aria-hidden>❦</div>
          {pages.length === 0 ? (
            <p className="quest-book-empty">These pages are blank — the story is just beginning.</p>
          ) : (
            <>
              {SECTIONS.map(s => contents(s.status, s.heading))}
            </>
          )}
          <span className="quest-book-folio quest-book-folio--left">i</span>
        </div>

        <div className="quest-book-spine" aria-hidden />

        <div className="quest-book-page quest-book-page--right">
          {current ? (
            <article key={current.id} className="quest-book-leaf">
              {SEAL[current.status] && <span className={`quest-book-seal quest-book-seal--${current.status}`}>{SEAL[current.status]}</span>}
              {currentLine && <p className="quest-book-quest-line">{currentLine.name}{currentLine.status === 'lost' ? ' — lost' : ''}</p>}
              <h2 className="quest-book-quest-name">{current.name}</h2>
              <div className="quest-book-rule" aria-hidden />
              {bullets ? (
                <ul className="quest-book-steps">
                  {bullets.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
              ) : (
                <p className="quest-book-text">{current.description}</p>
              )}
              {current.goals.length > 0 && (
                <ul className="quest-book-goals" aria-label="Goals">
                  {current.goals.map(g => (
                    <li key={g.id} className={`quest-book-goal quest-book-goal--${g.status}`}>
                      <span className="quest-book-goal-mark" role="img" aria-label={GOAL_MARK[g.status].label}>{GOAL_MARK[g.status].mark}</span>
                      {g.task ?? g.text}
                    </li>
                  ))}
                </ul>
              )}
              {current.when && current.status === 'open' && <p className="quest-book-when"><span className="quest-book-when-label">When</span> {current.when}</p>}
              {reward && <p className="quest-book-when"><span className="quest-book-when-label">Reward</span> {reward}</p>}
              {returnTo && <p className="quest-book-return">Return to {returnTo} — the job is done.</p>}
              {current.status === 'open' && (confirming === current.id ? (
                <div className="quest-book-resolve-confirm" role="alertdialog" aria-labelledby="quest-resolve-title" aria-describedby="quest-resolve-text">
                  <p id="quest-resolve-title" className="quest-book-resolve-title">Mark "{current.name}" as done?</p>
                  <p id="quest-resolve-text" className="quest-book-resolve-text">
                    This is a backup for when the game master misses that a quest is finished. It gives no reward: if you are still owed one, ask for it in play. If the quest is not really finished, marking it done may lock you out of the rest of it.
                  </p>
                  <div className="quest-book-resolve-actions">
                    <Button variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button>
                    <Button variant="fill" color="danger" onClick={() => { onResolve(current.id); setConfirming(null); }}>Mark as done</Button>
                  </div>
                </div>
              ) : (
                <Button variant="ghost" className="quest-book-resolve" onClick={() => setConfirming(current.id)}>Mark as done…</Button>
              ))}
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
