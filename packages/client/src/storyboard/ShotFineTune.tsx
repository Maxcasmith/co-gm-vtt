import { FILM_CANVASES, FILM_GRADES, type FilmGrade, type FilmShot, type FilmView, type StoryboardFilm } from 'shared';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { updateShot } from './boardOps.ts';

interface Props {
  film: StoryboardFilm;
  shot: FilmShot;
  onChange: (film: StoryboardFilm) => void;
}

const EASINGS: { easing: FilmShot['camera']['easing']; label: string }[] = [
  { easing: 'ease-in-out', label: 'Ease in and out' }, { easing: 'ease-out', label: 'Ease out' }, { easing: 'linear', label: 'Steady' },
];
/** Kept to what the server saves (api storyboard/filmSchema.ts). */
const clamp = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Number(v) || 0));

type Layer = FilmShot['layers'][number];
type Fade = NonNullable<Layer['fadeIn']>;

/** A layer coming in (or going out) partway through the shot: when, as a share of the shot, and over how long. */
function LayerFade({ name, which, fade, start, set }: { name: string; which: 'in' | 'out'; fade: Fade | undefined; start: Fade; set: (fade: Fade | null) => void }) {
  return (
    <div className="board-row">
      <label className="board-check">
        <input type="checkbox" checked={!!fade} onChange={e => set(e.target.checked ? start : null)} />
        {`${name} fades ${which}`}
      </label>
      {fade && <>
        <Input label={`${name} fades ${which} at (% of the shot)`} type="number" min={0} max={100} step={5} value={Math.round(fade.at * 100)} onChange={e => set({ ...fade, at: clamp(e.target.value, 0, 100) / 100 })} />
        <Input label={`${name} fade ${which} (ms)`} type="number" min={0} max={10000} step={100} value={fade.ms} onChange={e => set({ ...fade, ms: Math.round(clamp(e.target.value, 0, 10000)) })} />
      </>}
    </div>
  );
}

/** A shot's exact numbers, folded away under the plain controls: the camera's views, each layer's depth and fades, the
 * grade's shift, timings, and the shot it is a changed copy of. */
export default function ShotFineTune({ film, shot, onChange }: Props) {
  const set = (patch: Partial<Omit<FilmShot, 'id'>>) => onChange(updateShot(film, shot.id, patch));
  const setView = (end: 'from' | 'to', patch: Partial<FilmView>) => set({ camera: { ...shot.camera, [end]: { ...shot.camera[end], ...patch } } });
  const setLayer = (i: number, patch: Partial<Layer>) => set({ layers: shot.layers.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setFade = (i: number, key: 'fadeIn' | 'fadeOut', fade: Fade | null) => set({
    layers: shot.layers.map((l, j) => (j !== i ? l : fade ? { ...l, [key]: fade } : (({ [key]: _f, ...rest }) => rest)(l))),
  });
  const viewFields = (end: 'from' | 'to', name: string) => (
    <div className="board-row">
      <Input label={`${name} across (%)`} type="number" min={0} max={100} value={shot.camera[end].x} onChange={e => setView(end, { x: clamp(e.target.value, 0, 100) })} />
      <Input label={`${name} down (%)`} type="number" min={0} max={100} value={shot.camera[end].y} onChange={e => setView(end, { y: clamp(e.target.value, 0, 100) })} />
      <Input label={`${name} zoom (%)`} type="number" min={100} max={400} value={shot.camera[end].zoom} onChange={e => setView(end, { zoom: clamp(e.target.value, 100, 400) })} />
    </div>
  );

  return (
    <details className="board-fine">
      <summary>Fine-tune</summary>
      <h4 className="board-subheading">Camera</h4>
      <Select label="Canvas" value={shot.canvas} onChange={e => set({ canvas: e.target.value as FilmShot['canvas'] })}>
        {Object.keys(FILM_CANVASES).map(c => <option key={c} value={c}>{c}</option>)}
      </Select>
      {viewFields('from', 'Start')}
      {viewFields('to', 'End')}
      <Select label="Movement" value={shot.camera.easing} onChange={e => set({ camera: { ...shot.camera, easing: e.target.value as FilmShot['camera']['easing'] } })}>
        {EASINGS.map(m => <option key={m.easing} value={m.easing}>{m.label}</option>)}
      </Select>

      <h4 className="board-subheading">Pictures, bottom first</h4>
      {shot.layers.map((l, i) => (
        <div key={i} className="board-row">
          <Input label={`Layer ${i + 1} (${l.asset}) depth`} hint="1 moves with the background; more is nearer" type="number" step={0.1} min={0.1} max={4} value={l.depth} onChange={e => setLayer(i, { depth: clamp(e.target.value, 0.1, 4) })} />
          <LayerFade name={`Layer ${i + 1}`} which="in" fade={l.fadeIn} start={{ at: 0, ms: 800 }} set={f => setFade(i, 'fadeIn', f)} />
          <LayerFade name={`Layer ${i + 1}`} which="out" fade={l.fadeOut} start={{ at: 0.8, ms: 800 }} set={f => setFade(i, 'fadeOut', f)} />
        </div>
      ))}

      <h4 className="board-subheading">Mood and timing</h4>
      <div className="board-row">
        {shot.grade && (
          <Select label="Colour shifting into" value={shot.grade.to ?? ''} onChange={e => set({ grade: e.target.value ? { from: shot.grade!.from, to: e.target.value as FilmGrade } : { from: shot.grade!.from } })}>
            <option value="">No shift</option>
            {FILM_GRADES.map(g => <option key={g} value={g}>{g}</option>)}
          </Select>
        )}
        <Input label="Hold after the last line (ms)" type="number" min={0} max={20000} step={100} value={shot.holdMs} onChange={e => set({ holdMs: Math.round(clamp(e.target.value, 0, 20000)) })} />
        <Input label="Transition (ms)" type="number" min={0} max={5000} step={100} value={shot.transition.ms} onChange={e => set({ transition: { ...shot.transition, ms: Math.round(clamp(e.target.value, 0, 5000)) } })} />
      </div>
      <Select label="Same picture as, changed" hint="Its pair dissolves into it" value={shot.pairOf ?? ''} onChange={e => {
        const { pairOf: _p, ...rest } = shot;
        onChange({ ...film, shots: film.shots.map(s => (s.id !== shot.id ? s : e.target.value ? { ...rest, pairOf: e.target.value } : rest)) });
      }}>
        <option value="">No shot</option>
        {film.shots.filter(s => s.id !== shot.id).map(s => <option key={s.id} value={s.id}>{s.beat || s.id}</option>)}
      </Select>
    </details>
  );
}
