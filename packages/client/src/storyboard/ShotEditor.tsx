import { FILM_CANVASES, FILM_EFFECTS, FILM_GRADES, filmReady, filmViewRect, type FilmEffect, type FilmGrade, type FilmShot, type FilmTransition, type FilmView, type StoryboardFilm } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import { API } from '../coGm/gmFetch.ts';
import { CAMERA_MOVES, cameraMove, setCameraMove, updateShot } from './boardOps.ts';
import ShotFineTune from './ShotFineTune.tsx';

interface Props {
  film: StoryboardFilm;
  shot: FilmShot;
  onChange: (film: StoryboardFilm) => void;
  /** Plays just this shot. */
  onPlay?: (film: StoryboardFilm) => void;
}

const TRANSITIONS: { effect: FilmTransition; label: string }[] = [
  { effect: 'cut', label: 'Cut' }, { effect: 'dissolve', label: 'Dissolve' }, { effect: 'fade-black', label: 'Fade through black' },
  { effect: 'state-dissolve', label: 'Dissolve into its pair' },
];
/** An effect's next strength, each click: off, light, heavy, off. */
const NEXT_STRENGTH = { off: 'light', light: 'heavy', heavy: null } as const;

/** Where the camera starts (solid) and ends (dashed), over the shot's bottom picture. */
function CameraBoxes({ film, shot }: { film: StoryboardFilm; shot: FilmShot }) {
  const { width, height } = FILM_CANVASES[shot.canvas];
  const plate = film.assets.find(a => a.id === shot.layers[0]?.asset);
  const box = (view: FilmView, end: boolean) => {
    const r = filmViewRect(shot.canvas, view);
    return <rect x={r.x} y={r.y} width={r.width} height={r.height} className={end ? 'board-camera-end' : 'board-camera-start'} />;
  };
  return (
    <svg className="board-camera" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="The camera's move">
      {plate?.url ? <image href={API + plate.url} width={width} height={height} preserveAspectRatio="xMidYMid slice" /> : <rect width={width} height={height} className="board-camera-blank" />}
      {box(shot.camera.from, false)}
      {box(shot.camera.to, true)}
    </svg>
  );
}

/** One shot: a large look at it on the left, and on the right what it shows, what's read over it, how the camera moves
 * and how it hands over to the next — plain choices, the exact numbers folded under Fine-tune. */
export default function ShotEditor({ film, shot, onChange, onPlay }: Props) {
  const set = (patch: Partial<Omit<FilmShot, 'id'>>) => onChange(updateShot(film, shot.id, patch));
  const alone = { ...film, shots: [shot] };
  const effect = (kind: FilmEffect) => shot.effects?.find(e => e.kind === kind);
  const cycleEffect = (kind: FilmEffect) => {
    const next = NEXT_STRENGTH[effect(kind)?.strength ?? 'off'];
    const rest = (shot.effects ?? []).filter(e => e.kind !== kind);
    set({ effects: next ? [...rest, { kind, strength: next }] : rest });
  };
  const move = cameraMove(shot.camera);
  const unused = film.assets.filter(a => !shot.layers.some(l => l.asset === a.id));

  return (
    <section className="board-shot" aria-label="Shot">
      <div className="board-shot-stage">
        <CameraBoxes film={film} shot={shot} />
        <p className="board-note">Solid box: where the camera starts. Dashed: where it ends.</p>
        {onPlay && (
          <Button size="sm" variant="outline" disabled={!filmReady(alone)} title={filmReady(alone) ? undefined : 'Draw its pictures first'} onClick={() => onPlay(alone)}>Play this shot</Button>
        )}
      </div>

      <div className="board-shot-fields">
        <Input label="Beat" hint="What happens in this shot, in a few words" value={shot.beat} maxLength={500} onChange={e => set({ beat: e.target.value })} />
        <Textarea label="Narration (a line each)" rows={4} value={shot.lines.join('\n')} onChange={e => set({ lines: e.target.value.split('\n').slice(0, 20) })} />

        <h4 className="board-subheading">Pictures in this shot, bottom first</h4>
        <ul className="board-chips">
          {shot.layers.map((l, i) => {
            const pic = film.assets.find(a => a.id === l.asset);
            return (
              <li key={i} className="board-chip">
                {pic?.url ? <img src={API + pic.url} alt="" /> : <span className="board-chip-blank" />}
                <span>{l.asset}</span>
                <Button size="sm" variant="ghost" color="danger" aria-label={`Take ${l.asset} out of this shot`} onClick={() => set({ layers: shot.layers.filter((_, j) => j !== i) })}>✕</Button>
              </li>
            );
          })}
        </ul>
        {unused.length > 0 && shot.layers.length < 8 && (
          <Select label="Add a picture to this shot" value="" onChange={e => e.target.value && set({ layers: [...shot.layers, { asset: e.target.value, depth: 1 }] })}>
            <option value="">Pick one…</option>
            {unused.map(a => <option key={a.id} value={a.id}>{a.id}</option>)}
          </Select>
        )}

        <div className="board-row">
          <Select label="Camera" value={move ?? ''} onChange={e => e.target.value && onChange(setCameraMove(film, shot.id, e.target.value))}>
            {!move && <option value="">Set by hand (Fine-tune)</option>}
            {CAMERA_MOVES.map(m => <option key={m.move} value={m.move}>{m.label}</option>)}
          </Select>
          <Select label="Colour" value={shot.grade?.from ?? ''} onChange={e => {
            const { grade: _g, ...rest } = shot;
            onChange({ ...film, shots: film.shots.map(s => (s.id !== shot.id ? s : e.target.value ? { ...rest, grade: { from: e.target.value as FilmGrade } } : rest)) });
          }}>
            <option value="">As drawn</option>
            {FILM_GRADES.map(g => <option key={g} value={g}>{g}</option>)}
          </Select>
          <Select label="Then" value={shot.transition.effect} onChange={e => set({ transition: { ...shot.transition, effect: e.target.value as FilmTransition } })}>
            {TRANSITIONS.map(t => <option key={t.effect} value={t.effect}>{t.label}</option>)}
          </Select>
        </div>

        <h4 className="board-subheading">Weather and light (click again for heavier, then off)</h4>
        <div className="board-row">
          {FILM_EFFECTS.map(kind => {
            const on = effect(kind);
            return (
              <Button key={kind} size="sm" variant={on ? 'fill' : 'outline'} aria-pressed={!!on}
                disabled={!on && (shot.effects?.length ?? 0) >= 4} onClick={() => cycleEffect(kind)}>
                {on ? `${kind}: ${on.strength}` : kind}
              </Button>
            );
          })}
        </div>

        <ShotFineTune film={film} shot={shot} onChange={onChange} />
      </div>
    </section>
  );
}
