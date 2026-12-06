import { useEffect, useState } from 'react';
import type { GmPlaceForm } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import { saveSettlement } from './settlementSave.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The settlement open in the Settlements tab. */
  slug: string;
}

/** The open settlement's DM notes, in their own sidebar pane (docs/CO-GM.md, Settlements): for the GM only. */
export default function SettlementNotes({ campaignId, platform, slug }: Props) {
  const [notes, setNotes] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setNotes(null);
    void gmFetch<{ form: GmPlaceForm }>(campaignId, `world/location/${slug}`, platform).then(({ form }) => { setNotes(form.dmNotes); setSaved(form.dmNotes); }, () => {});
  }, [campaignId, platform, slug]);
  const save = async () => {
    if (notes === null) return;
    setError(null);
    try {
      await saveSettlement(campaignId, platform, slug, f => ({ ...f, dmNotes: notes }));
      setSaved(notes);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  return (
    <section className="gm-panel" aria-label="DM notes">
      <h2 className="gm-panel-title">DM Notes</h2>
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <Textarea label="Only you see these" rows={6} value={notes ?? ''} disabled={notes === null} onChange={e => setNotes(e.target.value)} />
      <Button size="sm" disabled={notes === null || notes === saved} onClick={() => void save()}>Save Notes</Button>
    </section>
  );
}
