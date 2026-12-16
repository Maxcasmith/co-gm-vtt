// The Chronicle graph's layout (Max, 2026-12-14: hand-rolled, no library): a small force simulation. Every node pushes
// every other away, each link pulls its two ends to a set length, and a light pull holds everything near the middle. It
// runs a fixed number of steps once, from a seeded start, so the same campaign lays out the same way every time.

export interface LayoutNode { key: string; group: string }
export interface LayoutEdge { from: string; to: string }
export interface Point { x: number; y: number }

export interface LayoutOptions {
  width: number;
  height: number;
  /** Steps run; more settles further. */
  steps?: number;
  /** Rest length of a link. */
  linkLength?: number;
}

/** A small, repeatable random sequence (mulberry32), so the start positions are the same each time. */
function seeded(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each node's place. Nodes of a group start round the same part of a circle, so kinds settle near each other. */
export function layoutGraph(nodes: LayoutNode[], edges: LayoutEdge[], { width, height, steps = 300, linkLength = 70 }: LayoutOptions): Map<string, Point> {
  const rand = seeded(nodes.length * 7919 + edges.length);
  const groups = [...new Set(nodes.map(n => n.group))];
  const cx = width / 2, cy = height / 2;
  const radius = Math.min(width, height) / 3;
  const pos = nodes.map(n => {
    const angle = (groups.indexOf(n.group) / Math.max(1, groups.length)) * Math.PI * 2 + rand() * 0.8;
    return { x: cx + Math.cos(angle) * radius * (0.6 + rand() * 0.4), y: cy + Math.sin(angle) * radius * (0.6 + rand() * 0.4), vx: 0, vy: 0 };
  });
  const index = new Map(nodes.map((n, i) => [n.key, i]));
  const links = edges.map(e => [index.get(e.from), index.get(e.to)] as const).filter((l): l is readonly [number, number] => l[0] !== undefined && l[1] !== undefined && l[0] !== l[1]);
  const repel = linkLength * linkLength * 1.6;

  for (let step = 0; step < steps; step++) {
    const cool = 1 - step / steps; // big moves first, settling after
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        const a = pos[i]!, b = pos[j]!;
        let dx = a.x - b.x, dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = rand() - 0.5; dy = rand() - 0.5; d2 = dx * dx + dy * dy; }
        const f = repel / d2;
        const d = Math.sqrt(d2);
        a.vx += (dx / d) * f; a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
      }
    }
    for (const [i, j] of links) {
      const a = pos[i]!, b = pos[j]!;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.max(0.1, Math.sqrt(dx * dx + dy * dy));
      const f = (d - linkLength) * 0.05;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const p of pos) {
      p.vx += (cx - p.x) * 0.01;
      p.vy += (cy - p.y) * 0.01;
      // Damped, and capped so a crowded start can't fling a node off the page.
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const cap = 30 * cool + 1;
      if (speed > cap) { p.vx *= cap / speed; p.vy *= cap / speed; }
      p.x += p.vx; p.y += p.vy;
      p.vx *= 0.6; p.vy *= 0.6;
    }
  }
  return new Map(nodes.map((n, i) => [n.key, { x: pos[i]!.x, y: pos[i]!.y }]));
}

/** The part of the graph on show: an SVG viewBox. */
export interface View { x: number; y: number; w: number; h: number }

/** The box round every point, padded: the whole graph fits whatever it settled into. */
export function fitView(points: Iterable<Point>, pad = 40): View {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 100, h: 100 };
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
}

export const viewBox = (v: View) => `${v.x} ${v.y} ${v.w} ${v.h}`;

/** Closest in: an eighth of the fitted width. Furthest out: four times it. */
const ZOOM_IN = 1 / 8, ZOOM_OUT = 4;

/** Zoomed by `factor` (under 1 is in) round `at`, which stays put under the cursor; held within the zoom limits. */
export function zoomView(v: View, at: Point, factor: number, fitted: View): View {
  const w = Math.min(fitted.w * ZOOM_OUT, Math.max(fitted.w * ZOOM_IN, v.w * factor));
  const f = w / v.w;
  return { x: at.x - (at.x - v.x) * f, y: at.y - (at.y - v.y) * f, w, h: v.h * f };
}

/** Moved so the graph follows a drag of `dx`, `dy` graph units. */
export const panView = (v: View, dx: number, dy: number): View => ({ ...v, x: v.x - dx, y: v.y - dy });
