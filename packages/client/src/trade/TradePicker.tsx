// Who to trade with (Max, 2026-11-07): opened by an inventory item's Trade button, the palette or Space T — the
// online members of your group, portrait and name. Picking one opens the trade for both of you (TradeModal), with the
// item already on the table if there was one.
import { useEffect, useState } from 'react';
import { dispatch, on } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';

interface TradePartner { id: string; name: string; portrait?: string | undefined }

export default function TradePicker({ partners }: { partners: TradePartner[] }) {
  // Open while it holds a pick: the item it was opened from, or none (the palette, Space T).
  const [pick, setPick] = useState<{ itemId?: string } | null>(null);
  useEffect(() => on('vtt:trade:pick', setPick), []);
  useEffect(() => {
    if (!pick) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setPick(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pick]);
  if (!pick) return null;

  return (
    <div className="trade-scrim" role="dialog" aria-modal="true" aria-label="Trade with">
      <div className="trade-panel">
        <header className="trade-header">
          <h2 className="trade-title">Trade with…</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={() => setPick(null)} aria-label="Close">×</Button>
        </header>
        {partners.length === 0 && <p className="trade-empty">Nobody in your group is here to trade with.</p>}
        <div className="trade-pick-grid">
          {partners.map(p => (
            <button key={p.id} type="button" className="trade-pick" onClick={() => { dispatch('vtt:trade:open', { withId: p.id, ...pick }); setPick(null); }}>
              <span className="trade-portrait">{p.portrait ? <img src={p.portrait} alt="" /> : p.name[0]}</span>
              <span className="trade-pick-name">{p.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
