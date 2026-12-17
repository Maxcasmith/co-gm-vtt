import { useState } from 'react';
import ImageCropModal from '../character-creation/ImageCropModal.tsx';
import { API } from './gmFetch.ts';
import type { GmNpcForm, GmWorldKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { useWorldEditor } from './useWorldEditor.ts';
import WorldForm from './WorldForm.tsx';
import RevealPicker from './RevealPicker.tsx';

interface Props {
  w: ReturnType<typeof useWorldEditor>;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
}

/** The entry open in a world editor (docs/CO-GM.md, chunk 3): its picture (a person), form, notes and who knows it. The
 * AI helpers are the NPCs and Factions window's tools, in Context (GmNpcsAi). */
export default function WorldEntry({ w, players }: Props) {
  const [cropFile, setCropFile] = useState<File | null>(null);
  // Pick a Face: the face set's faces for their race and gender, null till asked for.
  const [faces, setFaces] = useState<string[] | null>(null);
  // The notes as written, opened to edit: the record under the form shows them made readable. A new entry has no record.
  const [notesOf, setNotesOf] = useState(''); // the entry whose raw notes are open
  const e = w.entry;
  if (!e) return null;
  const key = `${e.kind}/${e.slug}`;
  const notesOpen = !e.slug || notesOf === key;
  const known = w.codex[`${e.kind}/${e.slug}` as keyof typeof w.codex] ?? [];
  return (
    <div className="gm-world-entry">
      {/* A person's picture, top of the form: click or drop one, crop it, saved with the person (Max, 2026-12-11). */}
      {e.kind === 'npc' && (
        <>
          <label className={`inline-portrait-drop gm-token-drop${w.busy === 'picture' ? ' inline-portrait-drop--loading' : ''}`} aria-label="Picture"
            onDragOver={ev => ev.preventDefault()} onDrop={ev => { ev.preventDefault(); const f = ev.dataTransfer.files[0]; if (f) setCropFile(f); }}>
            {(e.form as GmNpcForm).portrait
              ? <img src={`${API}${(e.form as GmNpcForm).portrait}`} className="inline-portrait-preview" alt={`${e.form.name} picture`} />
              : <span className="portrait-upload-hint">{w.busy === 'picture' ? 'Uploading…' : '+ Picture'}</span>}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="portrait-file-input" disabled={w.busy === 'picture'}
              onChange={ev => { const f = ev.target.files?.[0]; if (f) setCropFile(f); ev.target.value = ''; }} />
          </label>
          <div className="gm-row">
            <Button size="sm" variant="outline" disabled={!!w.busy} aria-expanded={faces !== null}
              onClick={() => (faces ? setFaces(null) : void w.faces().then(setFaces, () => setFaces([])))}>{faces ? 'Hide Faces' : 'Pick a Face'}</Button>
            {(e.form as GmNpcForm).portrait && <Button size="sm" variant="ghost" onClick={() => w.edit({ ...(e.form as GmNpcForm), portrait: '' })}>Remove Picture</Button>}
          </div>
          {faces && (faces.length
            ? <ul className="gm-face-grid" aria-label="Faces">
              {faces.map((src, i) => (
                <li key={src}>
                  <button type="button" className="gm-face-pick" aria-label={`Face ${i + 1}`} aria-pressed={(e.form as GmNpcForm).portrait === src}
                    onClick={() => { w.edit({ ...(e.form as GmNpcForm), portrait: src }); setFaces(null); }}>
                    <img src={`${API}${src}`} alt="" />
                  </button>
                </li>
              ))}
            </ul>
            : <p className="gm-hint">{(e.form as GmNpcForm).race.trim() ? `No faces for ${(e.form as GmNpcForm).race} yet.` : 'Pick their race first.'}</p>)}
          <ImageCropModal file={cropFile} onCancel={() => setCropFile(null)} onConfirm={base64 => { setCropFile(null); void w.uploadPortrait(base64); }} />
        </>
      )}
      <WorldForm kind={e.kind as GmWorldKind} slug={e.slug} form={e.form} places={w.lists.location} people={w.lists.npc} factions={w.lists.faction} onChange={w.edit} />
      {notesOpen && <Textarea label="Notes" rows={e.slug ? 10 : 3} value={e.notes} onChange={ev => w.setNotes(ev.target.value)} />}
      <div className="gm-row">
        {e.slug && <Button variant="outline" aria-expanded={notesOpen} onClick={() => setNotesOf(notesOpen ? '' : key)}>{notesOpen ? 'Hide Notes' : 'Edit Notes'}</Button>}
        <Button disabled={!e.form.name.trim() || !!w.busy} onClick={w.save}>Save</Button>
        {e.slug && <Button variant="ghost" color="danger" disabled={!!w.busy} onClick={() => w.remove(e.kind, e.slug)}>{`Delete ${e.form.name}`}</Button>}
      </div>
      {e.slug && <RevealPicker players={players} known={known} onChange={p => w.reveal(`${e.kind}/${e.slug}`, p)} />}
    </div>
  );
}
