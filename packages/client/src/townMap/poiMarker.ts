// Point-of-interest markers (docs/GLOSSARY.md): a point of interest — a well, a bell on a post, a statue — is a small spot at a
// street's edge, drawn as an icon instead of a roof. Screen space like the missive board's marker, so it reads at any
// zoom. Only known places are drawn: an unknown point of interest shows nothing, so a marker never gives a place away.
import type { PoiMark, PlayerTownMap } from 'shared';
import { TOWN_STEP_M } from 'shared';
import { toScreen, type Camera } from '../worldMap/useMapCamera.ts';

export type Box = { x0: number; x1: number; y0: number; y1: number };

const INK = '#2b2118', STONE = '#9c968a', WOOD = '#6b4a2c', BRONZE = '#b8892f', PALE = '#efe4c8';

/** Each icon on a ~20px box centred on the spot, its base at y = 8. */
const ICONS: Record<PoiMark, (ctx: CanvasRenderingContext2D) => void> = {
  // A stone ring with a little roof on two posts over it.
  well(ctx) {
    ctx.fillStyle = WOOD;
    ctx.fillRect(-7, -6, 2, 10);
    ctx.fillRect(5, -6, 2, 10);
    ctx.beginPath(); ctx.moveTo(-9, -6); ctx.lineTo(0, -12); ctx.lineTo(9, -6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = STONE;
    ctx.beginPath(); ctx.ellipse(0, 5, 8, 4, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#2f4f63';
    ctx.beginPath(); ctx.ellipse(0, 4.5, 5, 2, 0, 0, Math.PI * 2); ctx.fill();
  },
  // A bell hung from a beam on two posts.
  bell(ctx) {
    ctx.fillStyle = WOOD;
    ctx.fillRect(-8, -11, 2, 19);
    ctx.fillRect(6, -11, 2, 19);
    ctx.fillRect(-9, -12, 18, 2.5);
    ctx.fillStyle = BRONZE;
    ctx.beginPath(); ctx.moveTo(-4.5, 3); ctx.quadraticCurveTo(-4, -7, 0, -8); ctx.quadraticCurveTo(4, -7, 4.5, 3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(0, 4, 1.2, 0, Math.PI * 2); ctx.fill();
  },
  // A figure on a plinth.
  shrine(ctx) {
    ctx.fillStyle = STONE;
    ctx.fillRect(-7, 3, 14, 5); ctx.strokeRect(-7, 3, 14, 5);
    ctx.fillStyle = PALE;
    ctx.beginPath(); ctx.moveTo(-3.5, 3); ctx.lineTo(-2.5, -5); ctx.lineTo(2.5, -5); ctx.lineTo(3.5, 3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -8, 2.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  },
  // A plain map pin.
  other(ctx) {
    ctx.fillStyle = '#9b2a1c';
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.quadraticCurveTo(-7, -1, -6, -5); ctx.arc(0, -5, 6, Math.PI, 0); ctx.quadraticCurveTo(7, -1, 0, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = PALE;
    ctx.beginPath(); ctx.arc(0, -5, 2.4, 0, Math.PI * 2); ctx.fill();
  },
};

/** Draws every known point of interest in view; returns each marker's screen box with its index in `town.buildings` (for the
 * pointer, and so street names keep clear). `lit` are indices drawn glowing gold — hovered or picked. */
export function drawPoiMarkers(ctx: CanvasRenderingContext2D, town: PlayerTownMap, cam: Camera, width: number, height: number, lit: number[] = []): Array<Box & { building: number }> {
  // The board marker's scale: almost a character token across, never smaller than an easy spot.
  const k = Math.max(1.5, (0.9 * 2 * Math.max(8, TOWN_STEP_M * cam.zoom * 0.4)) / 20);
  const out: Array<Box & { building: number }> = [];
  town.buildings.forEach((b, i) => {
    if (!b.poi || !b.place) return;
    const at = toScreen(cam, width, height, b);
    if (at.x < -20 * k || at.x > width + 20 * k || at.y < -20 * k || at.y > height + 20 * k) return;
    out.push({ building: i, ...drawPoiIcon(ctx, b.poi, at, k, lit.includes(i)) });
  });
  return out;
}

/** The world map's one standard marker for a landmark (a world point of interest, free-form — no kinds): a gold
 * four-pointed star on a dark disc, its base at y = 8 like the town icons. */
function landmark(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = 'rgba(23, 20, 30, 0.85)';
  ctx.beginPath(); ctx.arc(0, -2, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = BRONZE;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4 - Math.PI / 2, r = i % 2 ? 2.2 : 6.5; ctx.lineTo(Math.cos(a) * r, -2 + Math.sin(a) * r); }
  ctx.closePath(); ctx.fill();
}

/** One marker icon centred at `at` (screen pixels), `k` times its ~20px design size; returns its screen box. `'landmark'`
 * is the world map's standard marker. */
export function drawPoiIcon(ctx: CanvasRenderingContext2D, mark: PoiMark | 'landmark', at: { x: number; y: number }, k: number, lit = false): Box {
  ctx.save();
  ctx.translate(Math.round(at.x), Math.round(at.y));
  ctx.scale(k, k);
  ctx.lineWidth = 1.2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  // A pale halo lifts it off roofs, roads and terrain; gold when hovered, like a hovered street name.
  ctx.shadowColor = lit ? 'rgba(255, 200, 70, 0.95)' : 'rgba(244, 235, 216, 0.9)';
  ctx.shadowBlur = lit ? 14 : 5;
  if (mark === 'landmark') landmark(ctx); else ICONS[mark](ctx);
  ctx.restore();
  return { x0: at.x - 11 * k, x1: at.x + 11 * k, y0: at.y - 13 * k, y1: at.y + 9 * k };
}
