import type { ChangeEvent } from 'react';
import type { FilmAsset, StoryboardFilm } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import { API } from '../coGm/gmFetch.ts';
import { addPicture, removePicture, setReference, shotsUsing, updatePicture } from './boardOps.ts';

interface Props {
  film: StoryboardFilm;
  /** A hero's board can draw from their portrait. */
  hasPortrait: boolean;
  busy: boolean;
  onChange: (film: StoryboardFilm) => void;
  /** Saves the file beside the board's pictures; its URL. */
  upload: (file: File) => Promise<string>;
  /** Has the AI draw (or redraw) that picture. */
  draw: (id: string) => void;
}

const ROLES: { role: FilmAsset['role']; label: string }[] = [
  { role: 'plate', label: 'Background' }, { role: 'subject', label: 'Figure' }, { role: 'overlay', label: 'Overlay' }, { role: 'light', label: 'Light' },
];
const CANVASES: { canvas: FilmAsset['canvas']; label: string }[] = [
  { canvas: 'landscape', label: 'Landscape' }, { canvas: 'tall', label: 'Tall (room to tilt)' }, { canvas: 'wide', label: 'Wide (room to pan)' },
];

/** The board's pictures, beside the shot being edited: each uploaded or drawn by the AI from its prompt, the shots it is
 * in, and — folded under More — how it lies in a shot. */
export default function PicturePanel({ film, hasPortrait, busy, onChange, upload, draw }: Props) {
  const picked = (then: (file: File) => Promise<void>) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) then(file).catch(() => {}); // the builder shows why
  };
  const addUploaded = async (file: File) => {
    const url = await upload(file);
    onChange(addPicture(film, { prompt: '', url, name: file.name.replace(/\.[^.]*$/, '') }));
  };

  const inShots = (id: string) => {
    const used = shotsUsing(film, id);
    return used.length ? `In shot ${used.join(', ')}` : 'Not in any shot yet';
  };

  return (
    <section className="board-pictures" aria-label="Pictures">
      <h3 className="board-heading">Pictures</h3>
      {!film.assets.length && <p className="board-note">None yet. Have the AI write the board, or add one here.</p>}
      {film.assets.map(a => (
        <fieldset key={a.id} className="board-picture" aria-label={`Picture ${a.id}`}>
          <div className="board-picture-thumb">
            {a.url ? <img src={API + a.url} alt={a.prompt || a.id} /> : <span>Not drawn yet</span>}
          </div>
          <p className="board-note">{inShots(a.id)}</p>
          <Textarea label="Prompt" hint="What the AI should draw" rows={2} value={a.prompt} onChange={e => onChange(updatePicture(film, a.id, { prompt: e.target.value }))} />
          <div className="board-row">
            <Input label="Upload" type="file" accept="image/png,image/jpeg" disabled={busy}
              onChange={picked(async file => { const url = await upload(file); onChange(updatePicture(film, a.id, { url })); })} />
            <Button size="sm" variant="outline" disabled={busy || !a.prompt.trim()} onClick={() => draw(a.id)}>{a.url ? 'Redraw' : 'Draw'}</Button>
            <Button size="sm" variant="ghost" color="danger" disabled={busy} onClick={() => onChange(removePicture(film, a.id))}>Remove</Button>
          </div>
          <details className="board-fine">
            <summary>More</summary>
            <div className="board-row">
              <Select label="Kind" value={a.role} onChange={e => onChange(updatePicture(film, a.id, { role: e.target.value as FilmAsset['role'] }))}>
                {ROLES.map(r => <option key={r.role} value={r.role}>{r.label}</option>)}
              </Select>
              <Select label="Canvas" value={a.canvas} onChange={e => onChange(updatePicture(film, a.id, { canvas: e.target.value as FilmAsset['canvas'] }))}>
                {CANVASES.map(c => <option key={c.canvas} value={c.canvas}>{c.label}</option>)}
              </Select>
              <Select label="Drawn from" value={a.reference ?? ''} onChange={e => onChange(setReference(film, a.id, e.target.value || null))}>
                <option value="">Nothing</option>
                {hasPortrait && <option value="portrait">The hero's portrait</option>}
                {film.assets.filter(x => x.id !== a.id).map(x => <option key={x.id} value={x.id}>{x.id}</option>)}
              </Select>
            </div>
            <label className="board-check">
              <input type="checkbox" checked={a.transparent} onChange={e => onChange(updatePicture(film, a.id, { transparent: e.target.checked }))} />
              Transparent background (lies over another picture)
            </label>
          </details>
        </fieldset>
      ))}
      <div className="board-row">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange(addPicture(film, { prompt: '' }))}>Add a picture to draw</Button>
        <Input label="Upload a new picture" type="file" accept="image/png,image/jpeg" disabled={busy} onChange={picked(addUploaded)} />
      </div>
    </section>
  );
}
