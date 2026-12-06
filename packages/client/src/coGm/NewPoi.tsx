import { useState } from 'react';
import { blankWorldForm, type GmPlaceForm } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmPost } from './gmFetch.ts';
import WorldForm from './WorldForm.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** Saved: its slug, for the Points of Interest tool to put in the GM's hand. */
  onSaved: (slug: string) => void;
}

/** A point of interest sits on the world map, never inside a settlement (that's the Settlements tab's). */
const HIDDEN = ['in'];

/** The World Map's Points of Interest tool: a new one written by hand (docs/CO-GM.md, chunk 4a), saved as a place and
 * then pinned with a click on a hex. */
export default function NewPoi({ campaignId, platform, onSaved }: Props) {
  const [form, setForm] = useState<GmPlaceForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!form) return;
    setBusy(true); setError(null);
    try {
      const { slug } = await gmPost<{ slug: string }>(campaignId, 'world/location', { form }, platform);
      setForm(null);
      onSaved(slug);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };

  if (!form) return <Button size="sm" variant="outline" onClick={() => setForm(blankWorldForm('location') as GmPlaceForm)}>New Point of Interest</Button>;
  return (
    <section className="gm-panel" aria-label="New point of interest">
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <WorldForm kind="location" slug="" form={form} places={[]} people={[]} factions={[]} hide={HIDDEN} onChange={f => setForm(f as GmPlaceForm)} />
      <div className="gm-row">
        <Button size="sm" disabled={busy || !form.name.trim()} onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
      </div>
    </section>
  );
}
