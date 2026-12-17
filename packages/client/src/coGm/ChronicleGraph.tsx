import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { CHRONICLE_KINDS, chronicleKey, type ChronicleIndex, type ChronicleKind, type ChronicleRef } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import { fitView, layoutGraph, panView, viewBox, zoomView, type View } from './chronicleLayout.ts';
import { KIND_LABEL } from './chronicleLabels.ts';

/** How the GM left the graph: the kinds hidden, and the part on show (null: all of it). Held by the page, as the window
 * is drawn only while it shows and a click on a dot leaves it. */
export interface GraphLook { hidden: ReadonlySet<ChronicleKind>; view: View | null }
export const GRAPH_START: GraphLook = { hidden: new Set(), view: null };

interface Props {
  index: ChronicleIndex;
  /** The one opened last, or asked for with Show on Graph: it and what it touches are lit. */
  current: string | null;
  look: GraphLook;
  onLook: (look: GraphLook) => void;
  onOpen: (ref: ChronicleRef) => void;
  onRefresh: () => void;
}

/** The Chronicle's graph (docs/CO-GM.md "Records and the Chronicle"): everything on file a dot coloured by kind, every link a line. Click a
 * dot to open it in its window; the one opened last and its neighbours stand out. Kinds can be hidden; one with no links
 * isn't drawn, but for the heroes. The wheel zooms round the cursor, a right-drag pans, Fit shows it all again. */
export default function ChronicleGraph({ index, current: asked, look, onLook, onOpen, onRefresh }: Props) {
  const { hidden, view } = look;
  const setView = (next: View | null) => onLook({ hidden, view: next });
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
    // A hero is drawn with or without links: the graph is the only place they're listed.
    return { pages: pages.filter(p => p.kind === 'hero' || linked.has(chronicleKey(p))), edges };
  }, [index, hidden]);
  // One that isn't drawn (no links, or its kind hidden) lights nothing: the rest isn't dimmed for it.
  const current = asked && shown.pages.some(p => chronicleKey(p) === asked) ? asked : null;
  const missing = !current && index.pages.find(p => chronicleKey(p) === asked);
  const points = useMemo(() => layoutGraph(shown.pages.map(p => ({ key: chronicleKey(p), group: p.kind })), shown.edges, { width: 800, height: 600 }), [shown]);
  // The dot under the cursor (or focused) stands out as the one opened last does, while it is: its links lit, the rest faded.
  const [hover, setHover] = useState<string | null>(null);
  const focus = hover ?? current;
  const near = useMemo(() => new Set(focus ? shown.edges.flatMap(e => (e.from === focus ? [e.to] : e.to === focus ? [e.from] : [])) : []), [shown, focus]);
  // One opened with nothing beside it doesn't dim the rest; a hovered one always does.
  const fade = !!hover || near.size > 0;
  // Hiding or showing a kind lays the graph out again, so it fits again.
  const toggle = (k: ChronicleKind) => { const n = new Set(hidden); if (!n.delete(k)) n.add(k); onLook({ hidden: n, view: null }); };

  // Pan (right-drag) and zoom (wheel, round the cursor): the view is the SVG's viewBox. null shows the whole graph.
  const fitted = useMemo(() => fitView(points.values()), [points]);
  const on = view ?? fitted;
  const svgRef = useRef<SVGSVGElement>(null);
  // Read at wheel time: the listener is bound once.
  const live = useRef({ on, fitted, setView });
  live.current = { on, fitted, setView };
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
      live.current.setView(zoomView(live.current.on, at, e.deltaY < 0 ? 1 / 1.15 : 1.15, live.current.fitted));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [drawn]);

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 2) return; // the left button opens a dot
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
        <span className="gm-chronicle-tools">
          <Tooltip as={Button} text="Refresh" aria-label="Refresh" size="sm" variant="ghost" className="gm-chronicle-tool" onClick={onRefresh}>
            <span aria-hidden="true">⟳</span>
          </Tooltip>
          <Tooltip as={Button} text="Fit the whole graph" aria-label="Fit" size="sm" variant="ghost" className="gm-chronicle-tool" disabled={!view} onClick={() => setView(null)}>
            <span aria-hidden="true">⤢</span>
          </Tooltip>
        </span>
      </div>
      {missing && <p className="gm-hint">{hidden.has(missing.kind) ? `${KIND_LABEL[missing.kind]} are hidden: show them to see ${missing.name}.` : `${missing.name} isn't linked to anything yet.`}</p>}
      {!drawn
        ? <p className="gm-hint">Nothing linked yet.</p>
        : (
          <svg ref={svgRef} className="gm-chronicle-svg" viewBox={viewBox(on)} role="img"
            aria-label="How the campaign's records connect" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onContextMenu={e => e.preventDefault()}>
            {/* Every shown edge's ends and every shown page are laid out: `shown` is what `points` was built from. */}
            {shown.edges.map(e => {
              const a = points.get(e.from)!, b = points.get(e.to)!;
              const lit = !!focus && (e.from === focus || e.to === focus);
              return <line key={`${e.from}|${e.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`gm-chronicle-edge${lit ? ' gm-chronicle-edge--lit' : fade ? ' gm-chronicle-edge--far' : ''}`} />;
            })}
            {shown.pages.map(p => {
              const key = chronicleKey(p);
              const at = points.get(key)!;
              const state = key === focus ? ' gm-chronicle-node--current' : near.has(key) ? ' gm-chronicle-node--near' : fade ? ' gm-chronicle-node--far' : '';
              return (
                <g key={key} className={`gm-chronicle-node gm-chronicle-node--${p.kind}${state}`} transform={`translate(${at.x} ${at.y})`}
                  role="button" tabIndex={0} aria-label={`${KIND_LABEL[p.kind]}: ${p.name}`}
                  onPointerEnter={() => setHover(key)} onPointerLeave={() => setHover(null)}
                  onFocus={ev => { if (ev.currentTarget.matches(':focus-visible')) setHover(key); }} onBlur={() => setHover(null)}
                  onClick={() => onOpen(p)} onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(p); } }}>
                  <circle r={key === focus ? 9 : 6} />
                  <text y={-11}>{p.name}</text>
                </g>
              );
            })}
          </svg>
        )}
    </div>
  );
}
