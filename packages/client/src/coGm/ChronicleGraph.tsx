import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { CHRONICLE_KINDS, chronicleKey, type ChronicleIndex, type ChronicleKind } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import { fitView, layoutGraph, panView, viewBox, zoomView, type View } from './chronicleLayout.ts';
import { KIND_LABEL } from './chronicleLabels.ts';

interface Props {
  index: ChronicleIndex;
  /** The page open in the Chronicle: it and what it touches are lit. */
  current: string | null;
  onOpen: (key: string) => void;
}

/** The Chronicle's graph (docs/CO-GM.md "Chronicle"): every page a dot coloured by kind, every link a line. Click a dot to
 * open its page; the open page and its neighbours stand out. Kinds can be hidden; a page with no links isn't drawn. The
 * wheel zooms round the cursor, a right-drag pans, Fit shows it all again. */
export default function ChronicleGraph({ index, current, onOpen }: Props) {
  const [hidden, setHidden] = useState<Set<ChronicleKind>>(() => new Set());
  const shown = useMemo(() => {
    const pages = index.pages.filter(p => !hidden.has(p.kind));
    const keys = new Set(pages.map(chronicleKey));
    // One line per pair of pages, whichever way they link.
    const seen = new Set<string>();
    const edges = index.edges.filter(e => {
      const pair = [e.from, e.to].sort().join('|');
      if (!keys.has(e.from) || !keys.has(e.to) || seen.has(pair)) return false;
      seen.add(pair);
      return true;
    });
    const linked = new Set(edges.flatMap(e => [e.from, e.to]));
    return { pages: pages.filter(p => linked.has(chronicleKey(p))), edges };
  }, [index, hidden]);
  const points = useMemo(() => layoutGraph(shown.pages.map(p => ({ key: chronicleKey(p), group: p.kind })), shown.edges, { width: 800, height: 600 }), [shown]);
  const near = useMemo(() => new Set(current ? shown.edges.flatMap(e => (e.from === current ? [e.to] : e.to === current ? [e.from] : [])) : []), [shown, current]);
  const toggle = (k: ChronicleKind) => setHidden(h => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  // Pan (right-drag) and zoom (wheel, round the cursor): the view is the SVG's viewBox. null shows the whole graph,
  // and a new layout (a kind hidden or shown) fits again.
  const fitted = useMemo(() => fitView(points.values()), [points]);
  const [view, setView] = useState<View | null>(null);
  useEffect(() => setView(null), [fitted]);
  const on = view ?? fitted;
  const svgRef = useRef<SVGSVGElement>(null);
  const live = useRef({ on, fitted });
  live.current = { on, fitted };
  const drag = useRef<{ sx: number; sy: number; scale: number; from: View } | null>(null);
  const drawn = shown.pages.length > 0;

  // The wheel needs a non-passive listener to stop the window scrolling instead.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      setView(zoomView(live.current.on, at, e.deltaY < 0 ? 1 / 1.15 : 1.15, live.current.fitted));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [drawn]);

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 2) return; // the left button is for opening pages
    const scale = svgRef.current?.getScreenCTM()?.a;
    if (!scale) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { sx: e.clientX, sy: e.clientY, scale, from: on };
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (d) setView(panView(d.from, (e.clientX - d.sx) / d.scale, (e.clientY - d.sy) / d.scale));
  };
  const onPointerUp = () => { drag.current = null; };

  return (
    <div className="gm-chronicle-graph">
      <div className="gm-row">
        <fieldset className="gm-chronicle-kinds">
          <legend>Show</legend>
          {CHRONICLE_KINDS.map(k => (
            <label key={k} className={`gm-chronicle-kind gm-chronicle-kind--${k}`}>
              <input type="checkbox" checked={!hidden.has(k)} onChange={() => toggle(k)} /> {KIND_LABEL[k]}
            </label>
          ))}
        </fieldset>
        <Tooltip as={Button} text="Fit the whole graph" aria-label="Fit" size="sm" variant="ghost" className="gm-chronicle-tool" disabled={!view} onClick={() => setView(null)}>
          <span aria-hidden="true">⤢</span>
        </Tooltip>
      </div>
      {!drawn
        ? <p className="gm-hint">Nothing linked yet.</p>
        : (
          <svg ref={svgRef} className="gm-chronicle-svg" viewBox={viewBox(on)} role="img"
            aria-label="How the campaign's records connect" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onContextMenu={e => e.preventDefault()}>
            {/* Every shown edge's ends and every shown page are laid out: `shown` is what `points` was built from. */}
            {shown.edges.map(e => {
              const a = points.get(e.from)!, b = points.get(e.to)!;
              const lit = current && (e.from === current || e.to === current);
              return <line key={`${e.from}|${e.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`gm-chronicle-edge${lit ? ' gm-chronicle-edge--lit' : ''}`} />;
            })}
            {shown.pages.map(p => {
              const key = chronicleKey(p);
              const at = points.get(key)!;
              const state = key === current ? ' gm-chronicle-node--current' : near.has(key) ? ' gm-chronicle-node--near' : current ? ' gm-chronicle-node--far' : '';
              return (
                <g key={key} className={`gm-chronicle-node gm-chronicle-node--${p.kind}${state}`} transform={`translate(${at.x} ${at.y})`}
                  role="button" tabIndex={0} aria-label={`${KIND_LABEL[p.kind]}: ${p.name}`}
                  onClick={() => onOpen(key)} onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(key); } }}>
                  <circle r={key === current ? 9 : 6} />
                  <text y={-11}>{p.name}</text>
                </g>
              );
            })}
          </svg>
        )}
    </div>
  );
}
