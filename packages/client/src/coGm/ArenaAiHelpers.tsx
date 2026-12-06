import { useState } from 'react';
import { PROP_CATEGORIES, type PropCategory } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  /** Whether the GM's Dungeons and Images switches are on (a tagged-in VDM counts as on). */
  dungeonsOn: boolean;
  imagesOn: boolean;
  onBuild: (brief: string, width: number, height: number) => void;
  onDress: (brief: string) => void;
  onDrawProp: (prop: { noun: string; description: string; category: PropCategory; width: number; height: number }) => void;
}

const size = (v: string) => Math.max(1, Number(v) || 1);

/** The arena editor's AI helpers (docs/CO-GM.md, chunk 2b): a whole arena from a description, this map dressed with
 * props, or a new prop drawn. Each waits on the AI switch it uses. */
export default function ArenaAiHelpers({ dungeonsOn, imagesOn, onBuild, onDress, onDrawProp }: Props) {
  const [brief, setBrief] = useState('');
  const [width, setWidth] = useState(20);
  const [height, setHeight] = useState(15);
  const [noun, setNoun] = useState('');
  const [looks, setLooks] = useState('');
  const [category, setCategory] = useState<PropCategory>('decor');
  const [propW, setPropW] = useState(1);
  const [propH, setPropH] = useState(1);
  const place = brief.trim();
  return (
    <section className="gm-panel" aria-label="AI helpers">
      <h3 className="gm-panel-title">AI Helpers</h3>
      <textarea className="modal-input" rows={3} aria-label="Describe the place" placeholder="What the place is, what stands in it, how it's lit"
        value={brief} onChange={e => setBrief(e.target.value)} />
      <div className="gm-row">
        <input type="number" min={1} max={100} className="modal-input arena-size" aria-label="Scene width" value={width} onChange={e => setWidth(size(e.target.value))} />
        <input type="number" min={1} max={100} className="modal-input arena-size" aria-label="Scene height" value={height} onChange={e => setHeight(size(e.target.value))} />
        <Button size="sm" disabled={!dungeonsOn || !place} onClick={() => onBuild(place, width, height)}>Build Scene</Button>
        <Button size="sm" variant="outline" disabled={!dungeonsOn || !place} onClick={() => onDress(place)}>Dress This Map</Button>
      </div>
      {!dungeonsOn && <p className="gm-hint">Switch on Dungeons in the AI switches to build or dress a map.</p>}

      <input className="modal-input" aria-label="Prop name" placeholder="Prop name" value={noun} onChange={e => setNoun(e.target.value)} />
      <input className="modal-input" aria-label="What it looks like" placeholder="What it looks like" value={looks} onChange={e => setLooks(e.target.value)} />
      <div className="gm-row">
        <select className="modal-input" aria-label="Kind" value={category} onChange={e => setCategory(e.target.value as PropCategory)}>
          {PROP_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <input type="number" min={1} max={10} className="modal-input arena-size" aria-label="Prop width" value={propW} onChange={e => setPropW(size(e.target.value))} />
        <input type="number" min={1} max={10} className="modal-input arena-size" aria-label="Prop depth" value={propH} onChange={e => setPropH(size(e.target.value))} />
        <Button size="sm" disabled={!imagesOn || !noun.trim() || !looks.trim()}
          onClick={() => onDrawProp({ noun: noun.trim(), description: looks.trim(), category, width: propW, height: propH })}>Draw Prop</Button>
      </div>
      {!imagesOn && <p className="gm-hint">Switch on Images in the AI switches to draw new props.</p>}
    </section>
  );
}
