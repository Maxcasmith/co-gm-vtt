import { hexToPixel, parseHexKey } from 'shared';
import { HEX, hexPath } from '../worldMap/drawWorldMap.ts';
import { toScreen, type Camera } from '../worldMap/useMapCamera.ts';

/** Colours a faction with none chosen falls back on: hex, so the form's colour input can show them. */
const DEFAULTS = ['#e0503a', '#e8a33c', '#d6d040', '#6cc04a', '#3cb8a0', '#3c8fe0', '#6a5ce0', '#b45ce0', '#e05ca8', '#a0704a', '#8a9aa8', '#f0ede0'];

/** A faction's colour on the map: its chosen one, else one picked from its slug — the same every time, whatever else is
 * listed. */
export function factionColour(slug: string, chosen?: string): string {
  if (chosen) return chosen;
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return DEFAULTS[h % DEFAULTS.length]!;
}

interface Input {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  cam: Camera;
  /** hexKey to faction slug (WorldMapState.factions). */
  territory: Record<string, string>;
  /** The factions by slug: a slug not here (the faction deleted) isn't drawn. */
  factions: Map<string, { name: string; colour?: string | undefined }>;
}

/** The Factions layer (docs/CO-GM.md): drawn over the world map, which shows faint through a wash; each faction's hexes
 * in its colour, its name at their middle. */
export function drawFactions({ ctx, width, height, cam, territory, factions }: Input): void {
  ctx.fillStyle = 'rgba(14,12,16,0.7)';
  ctx.fillRect(0, 0, width, height);
  const r = HEX * cam.zoom;
  const byFaction = new Map<string, { path: Path2D; x: number; y: number; n: number }>();
  for (const [key, slug] of Object.entries(territory)) {
    if (!factions.has(slug)) continue;
    const s = toScreen(cam, width, height, hexToPixel(parseHexKey(key), HEX));
    let f = byFaction.get(slug);
    if (!f) byFaction.set(slug, f = { path: new Path2D(), x: 0, y: 0, n: 0 });
    f.x += s.x; f.y += s.y; f.n++;
    if (s.x > -r * 2 && s.x < width + r * 2 && s.y > -r * 2 && s.y < height + r * 2) hexPath(f.path, s.x, s.y, r + 0.5);
  }
  ctx.globalAlpha = 0.6;
  for (const [slug, f] of byFaction) { ctx.fillStyle = factionColour(slug, factions.get(slug)!.colour); ctx.fill(f.path); }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(12 + 6 * cam.zoom)}px Cinzel, serif`;
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(14,12,16,0.8)';
  ctx.fillStyle = 'rgba(240,235,222,0.95)';
  // shortcut: one label at the middle of all a faction's hexes, even when they're split apart; label each patch if that reads badly.
  for (const [slug, f] of byFaction) {
    const name = factions.get(slug)!.name;
    ctx.strokeText(name, f.x / f.n, f.y / f.n);
    ctx.fillText(name, f.x / f.n, f.y / f.n);
  }
}
