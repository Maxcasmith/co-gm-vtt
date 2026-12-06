import { useState } from 'react';
import { isWorldMapPoint, type GmPlaceForm, type GmWorldEntity, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import type { WorldPinKind } from './useWorldMapEditor.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  map: WorldMapState | null;
  send: (event: 'gm:world:edit', payload: unknown) => void;
  /** Places were saved: the lists should read them again. */
  onSaved: () => void;
  /** A place the AI wrote was saved: put it in the GM's hand to pin. */
  onPlace: (slug: string) => void;
}

/**
 * The world map's AI pieces (docs/CO-GM.md, chunk 4a), behind World Building — each one on its own, as much or as little
 * as the GM likes: a place from an idea (then pinned by hand), or a few places near one already on the map (saved
 * and pinned round it). Nothing is saved until the GM says so.
 */
export default function WorldMapAi({ campaignId, platform, map, send, onSaved, onPlace }: Props) {
  const [idea, setIdea] = useState('');
  const [inside, setInside] = useState('');
  const [as, setAs] = useState<WorldPinKind>('settlement');
  const [drafts, setDrafts] = useState<GmPlaceForm[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hosts = Object.entries(map?.locations ?? {}).filter(([slug]) => map && isWorldMapPoint(map, slug));

  const run = async (job: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const save = (form: GmPlaceForm) => gmPost<{ slug: string }>(campaignId, 'world/location', { form }, platform).then(r => r.slug);

  const writePlace = () => run(async () => {
    const { forms } = await gmPost<{ forms: GmPlaceForm[] }>(campaignId, 'world/ai', { kind: 'location', part: 'whole', idea }, platform);
    const slug = await save(forms[0]!);
    onSaved();
    onPlace(slug);
  });
  const writePlaces = () => run(async () => {
    const host = await gmFetch<GmWorldEntity>(campaignId, `world/location/${inside}`, platform);
    const { forms } = await gmPost<{ forms: GmPlaceForm[] }>(campaignId, 'world/ai', { kind: 'location', part: 'places', slug: inside, form: host.form, ...(idea.trim() ? { idea } : {}) }, platform);
    setDrafts(forms);
  });
  const saveAndPin = () => run(async () => {
    const slugs: string[] = [];
    for (const form of drafts) slugs.push(await save(form));
    onSaved();
    send('gm:world:edit', { ops: [{ op: 'pinNear', slugs, near: inside, kind: as }] });
    setDrafts([]);
  });

  return (
    <section className="gm-panel" aria-label="World map AI">
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <Textarea label="Idea for the AI" rows={2} maxLength={1000} value={idea} onChange={e => setIdea(e.target.value)} />
      <Button size="sm" variant="outline" color="secondary" disabled={busy || !idea.trim()} onClick={() => void writePlace()}>AI: Write Place</Button>
      <div className="gm-row">
        <Select label="Write places near" value={inside} onChange={e => setInside(e.target.value)}>
          <option value="">Pick a place on the map</option>
          {hosts.map(([s, l]) => <option key={s} value={s}>{l.name}</option>)}
        </Select>
        <Select label="As" value={as} onChange={e => setAs(e.target.value as WorldPinKind)}>
          <option value="settlement">Settlements</option>
          <option value="site">Points of Interest</option>
        </Select>
        <Button size="sm" variant="outline" color="secondary" disabled={busy || !inside} onClick={() => void writePlaces()}>AI: Write Places</Button>
      </div>
      {busy && <p className="gm-hint">Working…</p>}
      {drafts.length > 0 && (
        <>
          <ul className="gm-world-list">{drafts.map(d => <li key={d.name}>{d.name}</li>)}</ul>
          <div className="gm-row">
            <Button size="sm" disabled={busy} onClick={() => void saveAndPin()}>Save and Pin</Button>
            <Button size="sm" variant="ghost" onClick={() => setDrafts([])}>Discard</Button>
          </div>
        </>
      )}
    </section>
  );
}
