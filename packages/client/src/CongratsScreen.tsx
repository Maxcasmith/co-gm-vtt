import { useState } from 'react';
import type { Character } from 'shared';
import { EPILOGUE_ENDING, parseEpilogue } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { titleCase } from './adminUtils.ts';
import ScoresScreen from './ScoresScreen.tsx';
import './app.css';

interface Props {
  dungeonName: string;
  theme?: string;
  questlines: { name: string; outcome: string }[];
  /** The ending, as much of it as has streamed in (game:epilogue). */
  epilogue: string;
  epilogueDone: boolean;
  roster: Character[];
  /** The whole party fell (game:complete's `failed`): the same page in the Memorial's slate and bone, no epilogue. */
  failed?: boolean;
  onBackToLobby: () => void;
}

/** Stands in for the epilogue when the whole party fell — no model writes one. The Hall of Fame shows it too. */
export const FAILED_ENDING_LINE = 'The party fell before the tale was done. What they began is left for someone else to finish.';

// A finished dungeon crawl (game:complete): the ending as it is written, then each strand of the story folded away
// beneath it, then on to everyone's scores. The epilogue streams in marked sections (parseEpilogue) — only sections
// are ever shown, so a model thinking aloud before the first one never reaches the screen.
export default function CongratsScreen({ dungeonName, theme, questlines, epilogue, epilogueDone, roster, failed, onBackToLobby }: Props) {
  const [showScores, setShowScores] = useState(false);
  if (showScores) return <ScoresScreen roster={roster} failed={failed} onBackToLobby={onBackToLobby} />;
  const sections = parseEpilogue(epilogue);
  const ending = sections.get(EPILOGUE_ENDING);

  return (
    <div className={`congrats-page${failed ? ' congrats-page--failed' : ''}`}>
      <div className="congrats-page-inner">
        <p className="congrats-eyebrow">The Story Ends</p>
        <h1 className="congrats-title">{failed ? 'Fallen' : 'Congratulations'}</h1>
        <p className="congrats-subtitle">{dungeonName}{theme ? ` — ${titleCase(theme)}` : ''}</p>

        {failed ? (
          <div className="congrats-quests-section">
            <p className="congrats-epilogue congrats-epilogue--failed">{FAILED_ENDING_LINE}</p>
          </div>
        ) : (
          <div className="congrats-quests-section">
            <h2 className="congrats-section-title">Epilogue</h2>
            <p className="congrats-epilogue">{ending || (epilogueDone ? '' : 'The tale is being written…')}</p>
          </div>
        )}

        {questlines.length > 0 && (
          <div className="congrats-quests-section">
            <h2 className="congrats-section-title">{failed ? 'Left Unfinished' : 'The Threads of the Tale'}</h2>
            {failed ? questlines.map(t => (
              <p key={t.name} className="congrats-strand congrats-strand-summary">
                {t.name}
                {t.outcome && <span className="congrats-strand-outcome">{t.outcome}</span>}
              </p>
            )) : questlines.map(t => (
              <details key={t.name} className="congrats-strand">
                <summary className="congrats-strand-summary">
                  {t.name}
                  <span className="congrats-strand-outcome">{t.outcome}</span>
                </summary>
                <p className="congrats-epilogue">{sections.get(t.name) ?? (epilogueDone ? '' : '…')}</p>
              </details>
            ))}
          </div>
        )}

        <Button variant="ghost" className="congrats-finish" onClick={() => setShowScores(true)}>View Scores</Button>
      </div>
    </div>
  );
}
