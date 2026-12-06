import type { DungeonEntity } from 'shared';
import { containFit, spriteBounds } from './spriteBounds.ts';

/** Draws a decorative prop's sprite (and its fire glow). A GM-placed one (docs/CO-GM.md, chunk 2b: `transform`) fills
 * the box the GM dragged, turned by any angle; a map's own prop is fitted to its grid footprint as before. */
export function drawPropSprite(ctx: CanvasRenderingContext2D, entity: DungeonEntity, img: HTMLImageElement, cellSz: number, panX: number, panY: number): void {
  const { sx, sy, sw, sh } = spriteBounds(img);
  const t = entity.transform;
  if (t) {
    ctx.save();
    ctx.translate((t.x + t.w / 2) * cellSz + panX, (t.y + t.h / 2) * cellSz + panY);
    ctx.rotate((t.rot * Math.PI) / 180);
    ctx.drawImage(img, sx, sy, sw, sh, (-t.w / 2) * cellSz, (-t.h / 2) * cellSz, t.w * cellSz, t.h * cellSz);
    ctx.restore();
  } else {
    // The sprite is drawn once in a fixed canonical orientation (PROP_ART_ORIENTATION: back at the top, use side facing
    // down). Size and facing both come from the map: its visible content is fitted inside the footprint at its own
    // aspect ratio (never stretched — see spriteBounds.ts), then turned. width/height are the footprint AFTER rotation,
    // so a quarter-turned prop is fitted to its un-rotated box (h x w) and the turn lays it across the footprint.
    const w = entity.width ?? 1;
    const h = entity.height ?? 1;
    const rotation = entity.rotation ?? 0;
    const quarterTurn = rotation === 90 || rotation === 270;
    const fit = containFit(sw, sh, (quarterTurn ? h : w) * cellSz, (quarterTurn ? w : h) * cellSz);
    ctx.save();
    ctx.translate((entity.x + w / 2) * cellSz + panX, (entity.y + h / 2) * cellSz + panY);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(img, sx, sy, sw, sh, -fit.w / 2, -fit.h / 2, fit.w, fit.h);
    ctx.restore();
  }
  // On fire (Fire Bolt on a flammable prop): a flickering orange glow over its footprint.
  if (entity.burning) {
    const w = entity.width ?? 1, h = entity.height ?? 1;
    const gx = (entity.x + w / 2) * cellSz + panX, gy = (entity.y + h / 2) * cellSz + panY;
    const glowR = Math.max(w, h) * cellSz * 0.7;
    const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, glowR);
    glow.addColorStop(0, 'rgba(255,170,40,0.65)');
    glow.addColorStop(1, 'rgba(255,90,0,0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = glow;
    ctx.fillRect(gx - glowR, gy - glowR, glowR * 2, glowR * 2);
    ctx.restore();
  }
}
