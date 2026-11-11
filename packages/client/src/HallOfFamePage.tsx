import { useEffect, useState } from 'react';
import { EPILOGUE_ENDING, parseEpilogue, type Character, type StoryEnding } from 'shared';
import { Button } from './components/Button/Button.tsx';
import CharacterStone from './CharacterStone.tsx';
import { FAILED_ENDING_LINE } from './CongratsScreen.tsx';
import './app.css';

interface Props { campaignId: string }

const API = `http://${window.location.hostname}:3001`;

// A finished dungeon crawl (GET /hall-of-fame): how it ended — the epilogue and each strand's outcome, as the closing
// screen showed them — and every hero who lived through it, scores and all. The lobby links here in place of Join.
// A failed crawl (ending.failed) gets the same page in the Memorial's own colours, the ending only — its fallen are on the Memorial.
export default function HallOfFamePage({ campaignId }: Props) {
  const [campaignName, setCampaignName] = useState('');
  const [ending, setEnding] = useState<StoryEnding | null>(null);
  const [heroes, setHeroes] = useState<Character[] | null>(null);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}`)
      .then(r => r.json())
      .then((c: { name?: string }) => setCampaignName(c.name ?? campaignId))
      .catch(() => setCampaignName(campaignId));
    fetch(`${API}/api/campaigns/${campaignId}/hall-of-fame`)
      .then(r => r.json())
      .then((d: { ending: StoryEnding | null; heroes: Character[] }) => { setEnding(d.ending); setHeroes(d.heroes); })
      .catch(() => setHeroes([]));
  }, [campaignId]);

  const sections = parseEpilogue(ending?.epilogue ?? '');
  const failed = !!ending?.failed;

  return (
    <div className={`memorial hall-of-fame${failed ? ' hall-of-fame--failed' : ''}`}>
      <div className="memorial-candlelight" aria-hidden="true" />
      <Button variant="outline" color="secondary" className="memorial-back" navigate={`/${campaignId}/lobby`}>&larr; Back to Lobby</Button>

      <header className="memorial-header">
        <h1 className="memorial-title">Hall of Fame</h1>
        <p className="memorial-dedication">{failed ? `${campaignName} ended unfinished.` : `Those who saw ${campaignName} through to its end.`}</p>
      </header>

      {heroes && !ending && <p className="memorial-empty">This tale hasn't ended yet.</p>}

      {ending && (
        <section className="hall-of-fame-story">
          <h2 className="hall-of-fame-heading">How it ended</h2>
          {failed && <p className="congrats-epilogue congrats-epilogue--failed">{FAILED_ENDING_LINE}</p>}
          {sections.get(EPILOGUE_ENDING)?.split(/\n\s*\n/).map((para, i) => <p key={i} className="congrats-epilogue">{para}</p>)}
          {failed && ending.questlines.length > 0 && <h2 className="hall-of-fame-heading">Left unfinished</h2>}
          {failed ? ending.questlines.map(t => (
            <p key={t.name} className="congrats-strand congrats-strand-summary">
              {t.name}
              {t.outcome && <span className="congrats-strand-outcome">{t.outcome}</span>}
            </p>
          )) : ending.questlines.map(t => (
            <details key={t.name} className="congrats-strand">
              <summary className="congrats-strand-summary">
                {t.name}
                <span className="congrats-strand-outcome">{t.outcome}</span>
              </summary>
              <p className="congrats-epilogue">{sections.get(t.name) ?? ''}</p>
            </details>
          ))}
        </section>
      )}

      {ending && !failed && heroes?.length === 0 && <p className="memorial-empty">No one lived to tell it.</p>}

      <ul className="memorial-wall">
        {ending && heroes?.map(c => (
          <CharacterStone key={c.id} character={c} />
        ))}
      </ul>
    </div>
  );
}
