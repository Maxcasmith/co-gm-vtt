// The town's missive board (Max, 2026-11-20): opened by the server for whoever reads the board (api actions.ts,
// board:open) — the notices pinned on wood. Click one to read it as a page (documents/DocumentReader.tsx); Take pulls it
// down (api socketHandlers/missives.ts), and the board comes back without it.
import { useEffect, useState } from 'react';
import type { BoardView, MissivePaper } from 'shared';
import { dispatch, on } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { DocumentReader } from '../documents/DocumentReader.tsx';

const signoff = (m: MissivePaper) => `— ${m.poster}, ${m.address} (${m.reward}).`;

export default function MissiveBoardOverlay({ characterId }: { characterId: string }) {
  const [view, setView] = useState<BoardView | null>(null);
  const [reading, setReading] = useState<MissivePaper | null>(null);
  // Sent, waiting for the board to come back — one take per click.
  const [taking, setTaking] = useState(false);
  // The notices are being written: a loading screen until the board arrives.
  const [loading, setLoading] = useState(false);
  useEffect(() => on('vtt:board:open', v => { setView(v); setReading(null); setTaking(false); setLoading(false); }), []);
  useEffect(() => on('vtt:board:loading', () => { setLoading(true); setView(null); setReading(null); }), []);
  useEffect(() => on('vtt:board:close', () => { setLoading(false); setView(null); }), []);
  const take = (m: MissivePaper) => { setTaking(true); dispatch('vtt:board:take', { characterId, poster: m.poster }); };
  useEffect(() => {
    if (!view) return;
    // Escape puts the page down first, then leaves the board.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (reading) setReading(null); else setView(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, reading]);

  if (loading) {
    return (
      <div className="missive-board-scrim" role="status" aria-live="polite">
        <div className="missive-board-loading">
          <div className="missive-board-spinner" aria-hidden="true" />
          <div>Pinning up the notices…</div>
        </div>
      </div>
    );
  }
  if (!view) return null;
  return (
    <>
      <div className="missive-board-scrim" role="dialog" aria-modal="true" aria-label={`Missive board at ${view.place}`} onClick={() => setView(null)}>
        <Button variant="outline" color="secondary" className="sheet-close missive-board-close" onClick={() => setView(null)} aria-label="Close">×</Button>
        <div className="missive-board" onClick={e => e.stopPropagation()}>
          <div className="missive-board-plate">Missive Board · {view.place}</div>
          <div className="missive-board-papers">
            {view.missives.map(m => (
              <button key={m.poster} type="button" className="missive-paper" onClick={() => setReading(m)}>
                <span className="missive-paper-title">{m.title}</span>
                <span className="missive-paper-body">{m.body}</span>
                <span className="missive-paper-sign">{m.poster}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      {reading && (
        <DocumentReader document={{ title: reading.title, text: reading.body, signoff: signoff(reading), style: 'missive' }} onClose={() => { setReading(null); setTaking(false); }}>
          <Button className="missive-take" disabled={taking} onClick={() => take(reading)}>{taking ? 'Taking…' : 'Take this notice'}</Button>
        </DocumentReader>
      )}
    </>
  );
}
