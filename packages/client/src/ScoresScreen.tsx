import { SCORE_FIELDS, averageDpr, dprLabel, type Character, type ScoreField } from 'shared';
import { Button } from './components/Button/Button.tsx';

interface Props {
  roster: Character[];
  failed?: boolean;
  onBackToLobby: () => void;
}

// Every player against every category, the leader of each column marked. Only reachable from the
// Congrats screen at the end of a dungeon crawl (won, or the party fell) — a crawl's characters exist for that one game,
// so their lifetime counters ARE this game's scores.
export default function ScoresScreen({ roster, failed, onBackToLobby }: Props) {
  const best = Object.fromEntries(SCORE_FIELDS.map(({ field }) => [field, Math.max(0, ...roster.map(c => c[field] ?? 0))])) as Record<ScoreField, number>;
  const bestDpr = Math.max(0, ...roster.map(c => averageDpr(c) ?? 0));
  const ranked = [...roster].sort((a, b) => (b.enemiesKilled ?? 0) - (a.enemiesKilled ?? 0) || (b.damageDealt ?? 0) - (a.damageDealt ?? 0));

  return (
    <div className={`congrats-page${failed ? ' congrats-page--failed' : ''}`}>
      <div className="congrats-page-inner">
        <p className="congrats-eyebrow">{failed ? 'The Party Fell' : 'Dungeon Cleared'}</p>
        <h1 className="congrats-title">Scores</h1>
        <div className="scores-table-wrap">
          <table className="scores-table">
            <thead>
              <tr>
                <th>Player</th>
                {SCORE_FIELDS.map(({ field, label }) => <th key={field}>{label}</th>)}
                <th>Avg Damage / Round</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map(c => (
                <tr key={c.id}>
                  <td className="scores-player">{c.name}</td>
                  {SCORE_FIELDS.map(({ field }) => {
                    const value = c[field] ?? 0;
                    return <td key={field} className={`scores-value${value > 0 && value === best[field] ? ' scores-value--best' : ''}`}>{value}</td>;
                  })}
                  <td className={`scores-value${bestDpr > 0 && averageDpr(c) === bestDpr ? ' scores-value--best' : ''}`}>{dprLabel(c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button variant="ghost" className="congrats-finish" onClick={onBackToLobby}>Back to Lobby</Button>
      </div>
    </div>
  );
}
