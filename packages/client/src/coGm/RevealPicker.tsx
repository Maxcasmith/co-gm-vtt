import { Button } from '../components/Button/Button.tsx';

/** Which players know one codex entry (docs/CO-GM.md, chunk 3): a toggle each. Known means it's in their codex,
 * public lines only. */
export default function RevealPicker({ players, known, onChange }: { players: string[]; known: string[]; onChange: (players: string[]) => void }) {
  if (!players.length) return <p className="gm-hint">No players in this game yet.</p>;
  return (
    <div className="gm-row" role="group" aria-label="Who knows it">
      <span className="gm-hint">Known to:</span>
      {players.map(p => {
        const knows = known.includes(p);
        return (
          <Button key={p} size="sm" variant={knows ? 'fill' : 'outline'} aria-pressed={knows} aria-label={`${p} knows it`}
            onClick={() => onChange(knows ? known.filter(x => x !== p) : [...known, p])}>{p}</Button>
        );
      })}
    </div>
  );
}
