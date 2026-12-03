import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalendarStart, ContinentInfo, GroupColor, LocationDetail, MapLocation, NotePayload, PlayerTownMap, PlayerWorldMap } from 'shared';
import { continentAt, hexSpace, islandChains, landmassOf, seaAnchors, trackTown } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { KIND_LABEL } from './LocationPanel.tsx';
import { PartyNotes, PlaceCard, WorldNews } from './OverviewBoxes.tsx';
import OverviewTownView from './OverviewTownView.tsx';
import { SEA, closeUpFor, extentOf, worldImageFor, type Box } from './overviewDraw.ts';

interface Props {
  /** A map with continents (`world` set). */
  map: PlayerWorldMap;
  myTrack: GroupColor | undefined;
  onClose: () => void;
  /** Extra content on a continent's card — how to get there (voyages). */
  voyage?: (continentId: string) => ReactNode;
  /** The campaign calendar, for dating news; null shows "Day N". */
  calendar: CalendarStart | null;
  /** Party notes written from a map — those keyed to the open place show under its list. */
  notes: NotePayload[];
  onAddNote: (text: string, locationSlug: string) => void;
  fetchPlace: (slug: string) => Promise<LocationDetail | null>;
  /** A settlement's saved town map — null when it isn't laid out yet. */
  fetchTown: (slug: string) => Promise<PlayerTownMap | null>;
}

/** How near a sea's label (hex-space units) a click on open water picks that sea. */
const SEA_PICK = 25;
/** How near a marker (CSS px) a click picks it. */
const MARKER_PICK = 12;
/** Half the box (hex space) framed round a settlement or site that has no town map. */
const SPOT_HALF = 16;
const GLIDE_MS = 500;
/** The kinds of place the browser groups the world into — its first level. */
type Kind = 'continents' | 'islands' | 'seas';
const KINDS: Array<{ key: Kind; label: string; one: string; many: string; none: string }> = [
  { key: 'continents', label: 'Continents', one: 'continent', many: 'continents', none: 'No continents are known.' },
  { key: 'islands', label: 'Islands', one: 'island chain', many: 'island chains', none: 'No island chains have been charted yet.' },
  { key: 'seas', label: 'Seas', one: 'sea', many: 'seas', none: 'No seas have been named yet.' },
];
/** A continent's, chain's or sea's notes are kept under this slug — clear of every place's own slug. */
const worldSlug = (id: string) => `world-${id}`;
const UNKNOWN = 'Little is known of this place.';
const NO_SPOTS: Array<[string, MapLocation]> = [];

/** The whole world, browsed as a tree: a kind of place, one place (the map zooms to it), its settlements and sites,
 * then a settlement's town map and the areas found in it, down to the last. Every level has the party's notes. */
export default function WorldOverview({ map, myTrack, onClose, voyage, calendar, notes, onAddNote, fetchPlace, fetchTown }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Where the browser is: the world (no kind), a kind's list, one place, then a trail of places inside it.
  const [kind, setKind] = useState<Kind | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  // Labels lit on the map while a button for them is hovered or focused — a place, or a whole kind.
  const [glow, setGlow] = useState<string[]>([]);
  const [hovering, setHovering] = useState(false);
  const [details, setDetails] = useState<Record<string, LocationDetail | null>>({});
  // The trail's settlement's town map: undefined while asked for, null when it has none yet.
  const [town, setTown] = useState<{ slug: string; map: PlayerTownMap | null } | undefined>();
  const land = landmassOf(map.seed);
  const extent = useMemo(() => extentOf(land), [land]);
  // Where each named place's label sits (hex space): a continent's centre, a chain's middle, a sea's water.
  const chains = useMemo(() => islandChains(land), [land]);
  const seas = useMemo(() => seaAnchors(land), [land]);
  const spots = useMemo(() => new Map<string, { x: number; y: number }>([
    ...land.seeds.filter(s => s.kind === 'continent').map(s => [s.id, s] as const), ...chains.map(c => [c.id, c] as const), ...seas.map(s => [s.id, s] as const),
  ]), [land, chains, seas]);
  const [image, setImage] = useState<CanvasImageSource | null>(null);
  const [closeUp, setCloseUp] = useState<{ box: Box; image: CanvasImageSource } | null>(null);
  const camRef = useRef<Box>({ cx: 0, cy: 0, half: extent });
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    let live = true;
    void worldImageFor(map.seed).then(img => { if (live) setImage(img); });
    return () => { live = false; };
  }, [map.seed]);
  const placesOf = (k: Kind): ContinentInfo[] => (k === 'continents' ? map.world?.continents : map.world?.[k]) ?? [];
  const myHex = myTrack ? map.groupHexes[myTrack] : undefined;
  const here = myHex ? continentAt(map, myHex) : null;
  const myTown = myTrack ? trackTown(map, myTrack) : undefined;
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

  // The open place's settlements and sites: every one standing on its land, a site inside a settlement left to that settlement.
  const owners = kind === 'continents' && picked ? [picked] : kind === 'islands' ? chains.find(c => c.id === picked)?.islands ?? [] : [];
  const placeSpots = useMemo(() => Object.entries(map.locations)
    .filter(([, l]) => l.kind !== 'region' && !(l.kind === 'site' && l.parent && map.locations[l.parent]?.kind === 'settlement'))
    .filter(([, l]) => owners.includes(land.sample(l.hex).owner ?? ''))
    .sort(([, a], [, b]) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'settlement' ? -1 : 1)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [map.locations, owners.join('|')]);

  // Each trail step's panel, asked for once.
  const last = trail[trail.length - 1];
  useEffect(() => {
    if (!last || last in details) return;
    let live = true;
    void fetchPlace(last).then(d => { if (live) setDetails(all => ({ ...all, [last]: d })); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);
  // The trail's settlement — its town map replaces the world once it has one.
  const settlement = trail[0] && map.locations[trail[0]]?.kind === 'settlement' ? trail[0] : undefined;
  useEffect(() => {
    if (!settlement || town?.slug === settlement) return;
    let live = true;
    setTown(undefined);
    void fetchTown(settlement).then(t => { if (live) setTown({ slug: settlement, map: t }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settlement]);
  const townMap = settlement && town?.slug === settlement ? town.map : null;

  // Where the camera frames: the world, the open place's land (or sea), or the open settlement or site.
  const target = useMemo<Box>(() => {
    const spot = trail[0] ? map.locations[trail[0]] : undefined;
    if (spot) { const h = hexSpace(spot.hex); return { cx: h.x, cy: h.y, half: SPOT_HALF }; }
    if (picked && kind === 'seas') { const s = spots.get(picked); return s ? { cx: s.x, cy: s.y, half: extent * 0.35 } : { cx: 0, cy: 0, half: extent }; }
    const seeds = land.seeds.filter(s => owners.includes(s.id));
    if (!seeds.length) return { cx: 0, cy: 0, half: extent };
    const x0 = Math.min(...seeds.map(s => s.x - Math.max(s.rx, s.ry) * 1.3)), x1 = Math.max(...seeds.map(s => s.x + Math.max(s.rx, s.ry) * 1.3));
    const y0 = Math.min(...seeds.map(s => s.y - Math.max(s.rx, s.ry) * 1.3)), y1 = Math.max(...seeds.map(s => s.y + Math.max(s.rx, s.ry) * 1.3));
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, half: Math.max(x1 - x0, y1 - y0) / 2 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trail[0], picked, kind, extent, owners.join('|')]);

  // Glide to the target, then draw it sharp once its close-up is ready.
  useEffect(() => {
    const from = camRef.current, start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS), e = t * (2 - t);
      camRef.current = { cx: from.cx + (target.cx - from.cx) * e, cy: from.cy + (target.cy - from.cy) * e, half: from.half * (target.half / from.half) ** e };
      setFrame(f => f + 1);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    let live = true;
    if (target.half < extent) void closeUpFor(map.seed, target).then(img => { if (live) setCloseUp({ box: target, image: img }); });
    return () => { live = false; cancelAnimationFrame(raf); };
  }, [target, extent, map.seed]);

  const markers = picked ? placeSpots : NO_SPOTS;
  // Labels for the kind being browsed (all kinds at the top level) — only while the whole world is in view.
  const labelled = picked ? [] : (kind ? [kind] : KINDS.map(k => k.key)).flatMap(placesOf);
  const toPx = (x: number, y: number) => {
    const c = camRef.current;
    return { x: ((x - c.cx) / c.half + 1) / 2 * size, y: ((y - c.cy) / c.half + 1) / 2 * size };
  };
  useEffect(() => {
    const canvas = canvasRef.current, ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !size || !image) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = `rgb(${SEA.join(',')})`;
    ctx.fillRect(0, 0, size, size);
    // Each image drawn where its box falls on screen — the whole world, then the close-up over it.
    const paint = (img: CanvasImageSource, box: Box) => {
      const a = toPx(box.cx - box.half, box.cy - box.half), b = toPx(box.cx + box.half, box.cy + box.half);
      ctx.drawImage(img, a.x, a.y, b.x - a.x, b.y - a.y);
    };
    paint(image, { cx: 0, cy: 0, half: extent });
    if (closeUp && closeUp.box === target) paint(closeUp.image, closeUp.box);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = (text: string, p: { x: number; y: number }, opts: { sea?: boolean; lit?: boolean; picked?: boolean; small?: boolean }) => {
      ctx.font = `${opts.sea ? 'italic ' : ''}${opts.picked || opts.lit ? 700 : 600} ${(opts.lit ? 17 : 14) - (opts.sea ? 2 : 0) - (opts.small ? 2 : 0)}px Cinzel, serif`;
      if (opts.lit) {
        // A wide gold bloom (stacked passes), then a gold halo round the letters.
        ctx.shadowColor = 'rgba(255, 214, 120, 1)';
        ctx.fillStyle = '#ffe9a8';
        for (const blur of [28, 18, 8]) { ctx.shadowBlur = blur; ctx.fillText(text, p.x, p.y); }
        ctx.shadowBlur = 0;
        ctx.lineWidth = 6;
        ctx.strokeStyle = 'rgba(201, 168, 76, 0.55)';
        ctx.strokeText(text, p.x, p.y);
      }
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(10, 8, 6, 0.85)';
      ctx.strokeText(text, p.x, p.y);
      ctx.fillStyle = opts.lit ? '#fff4d1' : opts.picked ? '#f0d68a' : '#ece6d6';
      ctx.fillText(text, p.x, p.y);
    };
    const dot = (p: { x: number; y: number }, r: number, fill: string) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.strokeStyle = '#100c08';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    };
    for (const c of labelled) {
      const spot = spots.get(c.id);
      if (spot) label(c.name, toPx(spot.x, spot.y), { sea: placesOf('seas').includes(c), lit: glow.includes(c.id), picked: c.id === picked });
    }
    // The open place's settlements (round) and sites (small), the open one in gold.
    for (const [slug, l] of markers) {
      const h = hexSpace(l.hex), p = toPx(h.x, h.y), open = slug === trail[0], lit = glow.includes(slug);
      dot(p, l.kind === 'settlement' ? 5 : 3.5, open || lit ? '#f0d68a' : l.kind === 'settlement' ? '#ece6d6' : '#b8b2a2');
      label(l.name, { x: p.x, y: p.y - 14 }, { lit, picked: open, small: l.kind !== 'settlement' });
    }
    if (myHex) {
      const h = hexSpace(myHex), p = toPx(h.x, h.y);
      dot({ x: p.x, y: p.y + (picked ? 0 : 14) }, 5, '#c9a84c');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, closeUp, frame, extent, size, labelled.map(c => c.id).join('|'), markers, picked, trail[0], glow.join('|'), myHex, spots]);

  /** The named place under the pointer — a continent, an island's chain, or the sea round its label — and its kind. */
  function placeAt(e: React.MouseEvent<HTMLCanvasElement>): { id: string; kind: Kind } | null {
    const rect = e.currentTarget.getBoundingClientRect(), c = camRef.current;
    const x = c.cx + ((e.clientX - rect.left) / rect.width * 2 - 1) * c.half, y = c.cy + ((e.clientY - rect.top) / rect.height * 2 - 1) * c.half;
    const owner = land.sampleAt(x, y).owner;
    const sea = owner ? undefined : placesOf('seas').find(s => { const p = spots.get(s.id); return p && Math.hypot(p.x - x, p.y - y) < SEA_PICK; });
    const id = sea?.id ?? (owner && (chains.find(c => c.islands.includes(owner))?.id ?? owner));
    const k = id ? KINDS.find(k => placesOf(k.key).some(p => p.id === id)) : undefined;
    return id && k ? { id, kind: k.key } : null;
  }
  /** The settlement or site marker under the pointer, on an open place. */
  function markerAt(e: React.MouseEvent<HTMLCanvasElement>): string | null {
    const rect = e.currentTarget.getBoundingClientRect(), sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const hit = markers.find(([, l]) => { const h = hexSpace(l.hex), p = toPx(h.x, h.y); return Math.hypot(p.x - sx, p.y - sy) < MARKER_PICK; });
    return hit ? hit[0] : null;
  }
  // A marker opens its settlement or site; anywhere else on the world opens the land (or sea) it belongs to.
  function onClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const spot = markerAt(e);
    if (spot) { openTrail([spot]); return; }
    if (trail.length) return;
    const at = placeAt(e);
    if (at) open(at.kind, at.id);
  }
  function onHover(e: React.MouseEvent<HTMLCanvasElement>) {
    const id = markerAt(e) ?? (trail.length ? null : placeAt(e)?.id);
    setHovering(!!id);
    setGlow(g => (id ? (g.length === 1 && g[0] === id ? g : [id]) : g.length ? [] : g));
  }
  const open = (k: Kind | null, id: string | null = null) => { setKind(k); setPicked(id); setTrail([]); setGlow([]); };
  const openTrail = (t: string[]) => { setTrail(t); setGlow([]); };
  /** Hover and focus handlers lighting these labels while the button is pointed at. */
  const lights = (ids: string[]) => ({ onMouseEnter: () => setGlow(ids), onMouseLeave: () => setGlow([]), onFocus: () => setGlow(ids), onBlur: () => setGlow([]) });

  const kindInfo = KINDS.find(k => k.key === kind);
  const place = kind ? placesOf(kind).find(p => p.id === picked) : undefined;
  const islands = land.seeds.filter(s => s.kind === 'island').length;
  const continentCount = placesOf('continents').length;
  const worldName = map.world?.name || 'The Known World';
  const nameOf = (slug: string) => map.locations[slug]?.name ?? details[slug]?.name ?? '…';
  const regionOf = (l: MapLocation) => {
    const p = l.parent ? map.locations[l.parent] : undefined;
    return p?.kind === 'region' ? p.name : p?.parent ? map.locations[p.parent]?.name : undefined;
  };
  const detail = last ? details[last] : undefined;
  // The open node's notes key and name.
  const noteKey = last ?? (place ? worldSlug(place.id) : 'world');
  const noteName = last ? nameOf(last) : place?.name ?? worldName;

  // Crumbs: the world, the kind, the place, then each step of the trail — every one but the last goes back to it.
  const crumbs: Array<{ label: string; go: () => void }> = [{ label: worldName, go: () => open(null) }];
  if (kindInfo) crumbs.push({ label: kindInfo.label, go: () => open(kind) });
  if (place) crumbs.push({ label: place.name, go: () => open(kind, place.id) });
  trail.forEach((slug, i) => crumbs.push({ label: nameOf(slug), go: () => openTrail(trail.slice(0, i + 1)) }));
  const back = crumbs[crumbs.length - 2];

  /** A folder card: a name, a line under it, a badge, the chevron. */
  const folder = (key: string, name: string, line: string, onOpen: () => void, lit: string[], badge?: boolean) => (
    <button key={key} type="button" className="shop-item shop-folder world-folder" onClick={onOpen} {...lights(lit)}>
      <span className="shop-item-info">
        <span className="shop-item-name">{name}</span>
        <span className="world-folder-hook">{line}</span>
      </span>
      {badge && <span className="world-overview-badge">You are here</span>}
      <span className="shop-folder-chevron" aria-hidden>›</span>
    </button>
  );
  const spotLine = (l: MapLocation) => [KIND_LABEL[l.kind], regionOf(l), l.visitedAt !== undefined ? 'Visited' : 'Not yet visited'].filter(Boolean).join(' · ');

  // The open level's description (none for the world and a kind's list), then its list (none at the end of the tree).
  let card: ReactNode = null;
  let list: ReactNode[] | null;
  let empty = '';
  if (last) {
    const children = detail?.children ?? [];
    card = (
      <PlaceCard title={nameOf(last)} badge={last === myTown && <span className="world-overview-badge">You are here</span>}
        meta={detail ? `${KIND_LABEL[detail.kind]} · ${detail.visited ? 'Visited' : 'Not yet visited'}${last === settlement && town && !townMap ? ' · Not yet mapped' : ''}` : undefined}
        text={detail === undefined ? '…' : detail?.description || UNKNOWN} />
    );
    list = children.length ? children.map(c => folder(c.slug, c.name, c.visited ? 'Visited' : 'Not yet visited', () => openTrail([...trail, c.slug]), [c.slug])) : null;
  } else if (place) {
    card = (
      <PlaceCard title={place.name} badge={place.id === here && <span className="world-overview-badge">You are here</span>} text={place.hook || UNKNOWN}>
        <WorldNews updates={place.updates ?? []} calendar={calendar} />
        {kind === 'continents' && place.id !== here && voyage?.(place.id)}
      </PlaceCard>
    );
    list = kind === 'seas' ? null : placeSpots.map(([slug, l]) => folder(slug, l.name, spotLine(l), () => openTrail([slug]), [slug], slug === myTown));
    empty = 'No settlements or sites are known here yet.';
  } else if (kindInfo) {
    list = placesOf(kindInfo.key).map(p => folder(p.id, p.name, p.hook || UNKNOWN, () => open(kindInfo.key, p.id), [p.id], p.id === here));
    empty = kindInfo.none;
  } else {
    list = KINDS.map(k => {
      const n = placesOf(k.key).length;
      return folder(k.key, k.label, n ? `${n} ${n === 1 ? k.one : k.many}` : 'None charted yet', () => open(k.key), placesOf(k.key).map(p => p.id));
    });
  }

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
                aria-label={picked ? `Map of ${place?.name ?? 'the world'}: ${markers.map(([, l]) => l.name).join(', ')}.` : `World map: ${labelled.map(c => c.name).join(', ')}. Click a continent for more.`} />
              {townMap && <OverviewTownView town={townMap} focus={trail.length > 1 ? last ?? null : null} lit={glow[0] ?? null}
                onPick={slug => openTrail(slug === settlement ? [slug] : [settlement!, slug])} />}
              {!image && <p className="world-overview-charting" role="status">Charting the world…</p>}
            </div>
          </div>
          <aside className="world-overview-side">
            <nav className="shop-breadcrumbs" aria-label="World location">
              {back && <Button variant="ghost" size="sm" className="shop-back-btn" onClick={back.go}>← Back</Button>}
              {crumbs.map((c, i) => (
                <span key={i} className="world-crumb">
                  {i > 0 && <span className="shop-crumb-sep" aria-hidden>›</span>}
                  {i === crumbs.length - 1
                    ? <span className="shop-crumb shop-crumb--current">{c.label}</span>
                    : <button type="button" className="shop-crumb" onClick={c.go}>{c.label}</button>}
                </span>
              ))}
            </nav>
            <div className="world-level">
              {card}
              {list && (
                <div className="shop-scroll world-overview-scroll">
                  {list.length ? list : <p className="world-overview-empty">{empty}</p>}
                </div>
              )}
              <PartyNotes key={noteKey} name={noteName} notes={notes.filter(n => n.locationSlug === noteKey)} onAdd={text => onAddNote(text, noteKey)} />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
