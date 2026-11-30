import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalendarStart, ContinentInfo, ContinentUpdate, GroupColor, PlayerWorldMap } from 'shared';
import { continentAt, formatCalendarDate, hexSpace, isSnowy, islandChains, landTerrain, landmassOf, seaAnchors, type Landmass, type LandTerrain } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import Paginated from '../Paginated.tsx';

interface Props {
  /** A map with continents (`world` set). */
  map: PlayerWorldMap;
  myTrack: GroupColor | undefined;
  onClose: () => void;
  /** Extra content on a continent's card — how to get there (voyages). */
  voyage?: (continentId: string) => ReactNode;
  /** The campaign calendar, for dating news; null shows "Day N". */
  calendar: CalendarStart | null;
}

/** Pixels the landmass is sampled at — scaled up to the canvas, so it's cheap to build. */
const SAMPLES = 360;
const SEA: [number, number, number] = [31, 58, 88];
const LAND: Record<LandTerrain, [number, number, number]> = {
  plains: [140, 160, 96], hills: [150, 136, 92], forest: [72, 112, 66], bog: [96, 110, 84], mountain: [128, 120, 116],
  desert: [214, 184, 120],
};

/** Half the side of the square of hex space every landmass fits in. */
const extentOf = (land: Landmass) => Math.max(...land.seeds.map(s => Math.max(Math.abs(s.x), Math.abs(s.y)) + Math.max(s.rx, s.ry) * 1.6)) + 30;

/** Runs `fn` when the browser is idle (Safari has no requestIdleCallback — a timeout stands in). */
const whenIdle = (fn: (deadline?: IdleDeadline) => void) =>
  'requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 100 }) : setTimeout(fn, 0);

/** Draws the land row by row in idle slices, so neither warming it nor opening the modal freezes
 * the page (~130k landmass samples in all). */
function drawWorld(land: Landmass): Promise<HTMLCanvasElement> {
  const extent = extentOf(land);
  const image = document.createElement('canvas');
  image.width = image.height = SAMPLES;
  const ctx = image.getContext('2d')!;
  const data = ctx.createImageData(SAMPLES, SAMPLES);
  let py = 0;
  return new Promise(resolve => {
    const step = (deadline?: IdleDeadline) => {
      const until = performance.now() + 8;
      while (py < SAMPLES && (deadline && !deadline.didTimeout ? deadline.timeRemaining() > 1 : performance.now() < until)) {
        for (let px = 0; px < SAMPLES; px++) {
          const s = land.sampleAt(((px + 0.5) / SAMPLES * 2 - 1) * extent, ((py + 0.5) / SAMPLES * 2 - 1) * extent);
          // Snow keeps a trace of the ground under it, so ranges still show through.
          const [r, g, b] = !s.owner ? SEA : isSnowy(s) ? LAND[landTerrain(s)].map(v => v * 0.25 + 172) as [number, number, number] : LAND[landTerrain(s)];
          data.data.set([r, g, b, 255], (py * SAMPLES + px) * 4);
        }
        py++;
      }
      if (py < SAMPLES) { whenIdle(step); return; }
      ctx.putImageData(data, 0, 0);
      resolve(image);
    };
    whenIdle(step);
  });
}

const images = new Map<string, Promise<CanvasImageSource>>();
const storageKey = (seed: string) => `world-image:v3:${seed}`;

/** The world's land as an image, drawn once per seed: kept in memory for the page and in this
 * tab's sessionStorage (a PNG) across reloads. VoyageDock warms it as soon as the map loads. */
export function worldImageFor(seed: string): Promise<CanvasImageSource> {
  let image = images.get(seed);
  if (!image) {
    image = (async () => {
      const stored = sessionStorage.getItem(storageKey(seed));
      if (stored) {
        const img = new Image();
        img.src = stored;
        try { await img.decode(); return img; } catch { sessionStorage.removeItem(storageKey(seed)); }
      }
      const drawn = await drawWorld(landmassOf(seed));
      // Full storage just means the next reload draws it again.
      try { sessionStorage.setItem(storageKey(seed), drawn.toDataURL('image/png')); } catch { /* quota */ }
      return drawn;
    })();
    images.set(seed, image);
  }
  return image;
}

/** How near a sea's label (hex-space units) a click on open water picks that sea. */
const SEA_PICK = 25;
/** The kinds of place the browser groups the world into — its first level. */
type Kind = 'continents' | 'islands' | 'seas';
const KINDS: Array<{ key: Kind; label: string; one: string; many: string; none: string }> = [
  { key: 'continents', label: 'Continents', one: 'continent', many: 'continents', none: 'No continents are known.' },
  { key: 'islands', label: 'Islands', one: 'island chain', many: 'island chains', none: 'No island chains have been charted yet.' },
  { key: 'seas', label: 'Seas', one: 'sea', many: 'seas', none: 'No seas have been named yet.' },
];
const NOTES_PER_PAGE = 6;

/** The whole world: every continent and island, named, with the party marked. Click a continent for
 * its card — what it is, and how to get there. */
export default function WorldOverview({ map, myTrack, onClose, voyage, calendar }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Where the browser is: the world (no kind), a kind's list, or one place.
  const [kind, setKind] = useState<Kind | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Labels lit on the map while a button for them is hovered or focused — a place, or a whole kind.
  const [glow, setGlow] = useState<string[]>([]);
  const [hovering, setHovering] = useState(false);
  const land = landmassOf(map.seed);
  const extent = useMemo(() => extentOf(land), [land]);
  // Where each named place's label sits (hex space): a continent's centre, a chain's middle, a sea's water.
  const chains = useMemo(() => islandChains(land), [land]);
  const spots = useMemo(() => new Map<string, { x: number; y: number }>([
    ...land.seeds.filter(s => s.kind === 'continent').map(s => [s.id, s] as const), ...chains.map(c => [c.id, c] as const), ...seaAnchors(land).map(s => [s.id, s] as const),
  ]), [land, chains]);
  const [image, setImage] = useState<CanvasImageSource | null>(null);
  useEffect(() => {
    let live = true;
    void worldImageFor(map.seed).then(img => { if (live) setImage(img); });
    return () => { live = false; };
  }, [map.seed]);
  const placesOf = (k: Kind): ContinentInfo[] => (k === 'continents' ? map.world?.continents : map.world?.[k]) ?? [];
  const myHex = myTrack ? map.groupHexes[myTrack] : undefined;
  const here = myHex ? continentAt(map, myHex) : null;
  const [size, setSize] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Labels for the kind being browsed (all kinds at the top level); the open place in gold.
  const labelled = (kind ? [kind] : KINDS.map(k => k.key)).flatMap(placesOf);
  useEffect(() => {
    const canvas = canvasRef.current, ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !size || !image) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(image, 0, 0, size, size);
    const toPx = (x: number, y: number) => ({ x: (x / extent + 1) / 2 * size, y: (y / extent + 1) / 2 * size });
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of labelled) {
      const spot = spots.get(c.id);
      if (!spot) continue;
      const p = toPx(spot.x, spot.y);
      const lit = glow.includes(c.id);
      // Seas in italic, smaller than the land, so water reads apart from land.
      const sea = placesOf('seas').includes(c);
      ctx.font = `${sea ? 'italic ' : ''}${c.id === picked || lit ? 700 : 600} ${(lit ? 17 : 14) - (sea ? 2 : 0)}px Cinzel, serif`;
      if (lit) {
        // A wide gold bloom (stacked passes), then a gold halo round the letters.
        ctx.shadowColor = 'rgba(255, 214, 120, 1)';
        ctx.fillStyle = '#ffe9a8';
        for (const blur of [28, 18, 8]) { ctx.shadowBlur = blur; ctx.fillText(c.name, p.x, p.y); }
        ctx.shadowBlur = 0;
        ctx.lineWidth = 6;
        ctx.strokeStyle = 'rgba(201, 168, 76, 0.55)';
        ctx.strokeText(c.name, p.x, p.y);
      }
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(10, 8, 6, 0.85)';
      ctx.strokeText(c.name, p.x, p.y);
      ctx.fillStyle = lit ? '#fff4d1' : c.id === picked ? '#f0d68a' : '#ece6d6';
      ctx.fillText(c.name, p.x, p.y);
    }
    if (myHex) {
      const h = hexSpace(myHex), p = toPx(h.x, h.y);
      ctx.beginPath();
      ctx.arc(p.x, p.y + 14, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#c9a84c';
      ctx.strokeStyle = '#100c08';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, extent, size, labelled.map(c => c.id).join('|'), picked, glow.join('|'), myHex, spots]);

  /** The named place under the pointer — a continent, an island's chain, or the sea round its label — and its kind. */
  function placeAt(e: React.MouseEvent<HTMLCanvasElement>): { id: string; kind: Kind } | null {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width * 2 - 1) * extent, y = ((e.clientY - rect.top) / rect.height * 2 - 1) * extent;
    const owner = land.sampleAt(x, y).owner;
    const sea = owner ? undefined : placesOf('seas').find(s => { const p = spots.get(s.id); return p && Math.hypot(p.x - x, p.y - y) < SEA_PICK; });
    const id = sea?.id ?? (owner && (chains.find(c => c.islands.includes(owner))?.id ?? owner));
    const k = id ? KINDS.find(k => placesOf(k.key).some(p => p.id === id)) : undefined;
    return id && k ? { id, kind: k.key } : null;
  }
  // Clicking land opens what it belongs to; pointing at it lights its label.
  function onClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const at = placeAt(e);
    if (at) { setKind(at.kind); setPicked(at.id); }
  }
  function onHover(e: React.MouseEvent<HTMLCanvasElement>) {
    const id = placeAt(e)?.id;
    setHovering(!!id);
    setGlow(g => (id ? (g.length === 1 && g[0] === id ? g : [id]) : g.length ? [] : g));
  }
  const open = (k: Kind | null, id: string | null = null) => { setKind(k); setPicked(id); setGlow([]); };
  /** Hover and focus handlers lighting these labels while the button is pointed at. */
  const lights = (ids: string[]) => ({ onMouseEnter: () => setGlow(ids), onMouseLeave: () => setGlow([]), onFocus: () => setGlow(ids), onBlur: () => setGlow([]) });

  const kindInfo = KINDS.find(k => k.key === kind);
  const place = kind ? placesOf(kind).find(p => p.id === picked) : undefined;
  const islands = land.seeds.filter(s => s.kind === 'island').length;
  const continentCount = placesOf('continents').length;
  const worldName = map.world?.name || 'The Known World';
  return (
    <div className="sheet-scrim" role="dialog" aria-modal="true" aria-labelledby="world-overview-title">
      <div className="sheet-panel world-overview-panel">
        <div className="sheet-topbar">
          <div className="sheet-identity">
            <h2 className="world-overview-title" id="world-overview-title">{worldName}</h2>
            <p className="sheet-subtitle">{continentCount} continents · {islands} islands</p>
          </div>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <div className="world-overview-body">
          <div className="world-overview-stage">
            <div className="world-overview-frame">
              <canvas ref={canvasRef} className={`world-overview-canvas${hovering ? ' world-overview-canvas--over' : ''}`}
                onClick={onClick} onMouseMove={onHover} onMouseLeave={() => { setHovering(false); setGlow([]); }} role="img"
                aria-label={`World map: ${labelled.map(c => c.name).join(', ')}. Click a continent for more.`} />
              {!image && <p className="world-overview-charting" role="status">Charting the world…</p>}
            </div>
          </div>
          <aside className="world-overview-side">
            <nav className="shop-breadcrumbs" aria-label="World location">
              {kind && <Button variant="ghost" size="sm" className="shop-back-btn" onClick={() => (place ? open(kind) : open(null))}>← Back</Button>}
              {kind
                ? <button type="button" className="shop-crumb" onClick={() => open(null)}>{worldName}</button>
                : <span className="shop-crumb shop-crumb--current">{worldName}</span>}
              {kindInfo && <>
                <span className="shop-crumb-sep" aria-hidden>›</span>
                {place
                  ? <button type="button" className="shop-crumb" onClick={() => open(kind)}>{kindInfo.label}</button>
                  : <span className="shop-crumb shop-crumb--current">{kindInfo.label}</span>}
              </>}
              {place && <><span className="shop-crumb-sep" aria-hidden>›</span><span className="shop-crumb shop-crumb--current">{place.name}</span></>}
            </nav>

            {place ? (
              // The last layer: what the place is, then its notes — both always there, each scrolling on its own.
              <div className="world-place">
                <section className="world-overview-card world-place-desc">
                  <div className="world-overview-card-head">
                    <h3 className="world-overview-card-title">{place.name}</h3>
                    {place.id === here && <span className="world-overview-badge">You are here</span>}
                  </div>
                  <p className="world-overview-hook">{place.hook || 'Little is known of this place.'}</p>
                  {kind === 'continents' && place.id !== here && voyage?.(place.id)}
                </section>
                <WorldNotes key={place.id} updates={place.updates ?? []} calendar={calendar} />
              </div>
            ) : (
              <div className="shop-scroll world-overview-scroll">
                {kindInfo ? (
                  placesOf(kindInfo.key).length ? placesOf(kindInfo.key).map(p => (
                    <button key={p.id} type="button" className="shop-item shop-folder world-folder" onClick={() => open(kindInfo.key, p.id)} {...lights([p.id])}>
                      <span className="shop-item-info">
                        <span className="shop-item-name">{p.name}</span>
                        <span className="world-folder-hook">{p.hook || 'Little is known of this place.'}</span>
                      </span>
                      {p.id === here && <span className="world-overview-badge">You are here</span>}
                      <span className="shop-folder-chevron" aria-hidden>›</span>
                    </button>
                  )) : <p className="world-overview-empty">{kindInfo.none}</p>
                ) : KINDS.map(k => {
                  const n = placesOf(k.key).length;
                  return (
                    <button key={k.key} type="button" className="shop-item shop-folder world-folder" onClick={() => open(k.key)} {...lights(placesOf(k.key).map(p => p.id))}>
                      <span className="shop-item-info">
                        <span className="shop-item-name">{k.label}</span>
                        <span className="shop-folder-count">{n ? `${n} ${n === 1 ? k.one : k.many}` : 'None charted yet'}</span>
                      </span>
                      <span className="shop-folder-chevron" aria-hidden>›</span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

/** A place's notes, newest first, a page at a time. Always shown — empty, it says so. Keys follow
 * the stored (oldest-first) order, so only a newly arrived note mounts and plays its arrival. */
function WorldNotes({ updates, calendar }: { updates: ContinentUpdate[]; calendar: CalendarStart | null }) {
  const dated = (secs: number) => (calendar ? formatCalendarDate(calendar, secs) : `Day ${Math.floor(secs / 86400) + 1}`);
  const newestFirst = updates.map((u, i) => ({ u, i })).reverse();
  const fetchPage = async (page: number, size: number) => ({ items: newestFirst.slice((page - 1) * size, page * size), total: newestFirst.length });
  return (
    <section className="world-notes" aria-label="Notes">
      <h4 className="world-notes-title">Notes</h4>
      <Paginated fetchPage={fetchPage} pageSize={NOTES_PER_PAGE} reloadKey={updates.length}>
        {items => (
          <div className="world-notes-scroll">
            {items.length ? (
              <ol className="world-notes-list">
                {items.map(({ u, i }) => (
                  <li key={i} className={`world-notes-entry${i === updates.length - 1 ? ' world-notes-entry--latest' : ''}`}>
                    <time className="world-notes-date">{dated(u.at)}</time>
                    <p className="world-notes-text">{u.text}</p>
                  </li>
                ))}
              </ol>
            ) : <p className="world-notes-empty">No notes yet.</p>}
          </div>
        )}
      </Paginated>
    </section>
  );
}
