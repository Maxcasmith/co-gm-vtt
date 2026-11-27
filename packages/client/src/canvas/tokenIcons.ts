/**
 * Small stackable badges drawn above a token to represent transient battle state (marks,
 * conditions, ...). Add a new one by giving it a TokenIconKey and a drawer in ICON_DRAWERS, then
 * push that key into the list a caller passes to drawTokenIconStack — drawScene.ts builds that
 * list per token and this file just lays the icons out and draws them, so a new status never
 * needs its own hand-placed offset.
 */

export type TokenIconKey = 'concentrating' | 'marked' | 'raging' | 'werewolf' | 'invisible';

/** Gold diamond with a "C" — the concentration mark D&D spell lists use. */
function drawConcentrationIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.15, y); ctx.lineTo(x, y + r * 1.15); ctx.lineTo(x - r * 1.15, y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(10,8,16,0.85)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.strokeStyle = '#d4af37';
  ctx.stroke();

  ctx.font = `bold ${Math.round(r * 1.2)}px serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2d36b';
  ctx.fillText('C', x, y + r * 0.05);
}

/** Crosshair-in-a-circle — reads as "target-locked" at a glance. */
function drawCrosshairIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10,8,16,0.85)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.strokeStyle = '#ff3b3b';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - r, y); ctx.lineTo(x - r * 0.55, y);
  ctx.moveTo(x + r * 0.55, y); ctx.lineTo(x + r, y);
  ctx.moveTo(x, y - r); ctx.lineTo(x, y - r * 0.55);
  ctx.moveTo(x, y + r * 0.55); ctx.lineTo(x, y + r);
  ctx.stroke();
}

/** Flame-in-a-circle — reads as "raging" at a glance. */
function drawFlameIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10,8,16,0.85)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.strokeStyle = '#ff8c1a';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.6);
  ctx.bezierCurveTo(x - r * 0.55, y + r * 0.15, x - r * 0.35, y - r * 0.35, x, y - r * 0.65);
  ctx.bezierCurveTo(x + r * 0.15, y - r * 0.15, x + r * 0.4, y + r * 0.05, x + r * 0.15, y + r * 0.3);
  ctx.bezierCurveTo(x + r * 0.35, y + r * 0.15, x + r * 0.45, y - r * 0.05, x + r * 0.4, y - r * 0.2);
  ctx.bezierCurveTo(x + r * 0.6, y + r * 0.1, x + r * 0.4, y + r * 0.55, x, y + r * 0.6);
  ctx.closePath();
  ctx.fillStyle = '#ffb347';
  ctx.fill();
}

/** Eye-with-a-slash in a circle — reads as "unseen" at a glance. */
function drawInvisibleIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10,8,16,0.85)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.strokeStyle = '#9ec9ff';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - r * 0.65, y);
  ctx.quadraticCurveTo(x, y - r * 0.6, x + r * 0.65, y);
  ctx.quadraticCurveTo(x, y + r * 0.6, x - r * 0.65, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.18, 0, Math.PI * 2);
  ctx.fillStyle = '#9ec9ff';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.6, y + r * 0.6);
  ctx.lineTo(x + r * 0.6, y - r * 0.6);
  ctx.stroke();
}

/** Wolf head (two ears, a snout) in a circle — Cursed Blood's werewolf form. The token art itself stays the hero's. */
function drawWerewolfIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10,8,16,0.85)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.strokeStyle = '#b7b7c9';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, y - r * 0.15);
  ctx.lineTo(x - r * 0.45, y - r * 0.7); // left ear
  ctx.lineTo(x - r * 0.15, y - r * 0.35);
  ctx.lineTo(x + r * 0.15, y - r * 0.35);
  ctx.lineTo(x + r * 0.45, y - r * 0.7); // right ear
  ctx.lineTo(x + r * 0.55, y - r * 0.15);
  ctx.lineTo(x + r * 0.3, y + r * 0.2);
  ctx.lineTo(x, y + r * 0.65); // snout
  ctx.lineTo(x - r * 0.3, y + r * 0.2);
  ctx.closePath();
  ctx.fillStyle = '#d9d9e8';
  ctx.fill();

  ctx.fillStyle = '#c0392b'; // eyes
  ctx.beginPath(); ctx.arc(x - r * 0.2, y - r * 0.05, r * 0.09, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + r * 0.2, y - r * 0.05, r * 0.09, 0, Math.PI * 2); ctx.fill();
}

const ICON_DRAWERS: Record<TokenIconKey, (ctx: CanvasRenderingContext2D, x: number, y: number, r: number) => void> = {
  concentrating: drawConcentrationIcon,
  marked: drawCrosshairIcon,
  raging: drawFlameIcon,
  werewolf: drawWerewolfIcon,
  invisible: drawInvisibleIcon,
};

/** Which icon (if any) a `combat:mark` spellName maps to — extend as more target-locking curses get registered. */
export function markIconFor(spellName: string): TokenIconKey | undefined {
  return spellName === "Hunter's Mark" || spellName === 'Hex' ? 'marked' : undefined;
}

/**
 * Draws a token's active status icons as a small row centered above it. The framework entry
 * point — callers just build a `keys` array (order = draw order) and everything about spacing/
 * sizing is handled here, so a token with two or three simultaneous statuses stacks cleanly
 * instead of overlapping.
 */
export function drawTokenIconStack(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, keys: TokenIconKey[]): void {
  if (!keys.length) return;
  const r = Math.max(6, tokenR * 0.26);
  const gap = r * 2.3;
  const rowY = y - tokenR - r - 3;
  const startX = x - ((keys.length - 1) * gap) / 2;
  keys.forEach((key, i) => {
    ctx.save();
    ICON_DRAWERS[key](ctx, startX + i * gap, rowY, r);
    ctx.restore();
  });
}
