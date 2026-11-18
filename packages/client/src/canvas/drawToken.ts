import { TOKEN_R, FLASH_DUR, BUFF_PULSE_PERIOD, IMPACT_DUR, TURN_PULSE_PERIOD } from './constants.ts';
import type { FlashEffect, TokenSpecialEffect, TokenDim } from './types.ts';

/** Jagged-tooth ring with a crossed trigger plate — reads as a snare/trap at a glance. White outline only. */
function drawTrapIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const teeth = 8;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(1, r * 0.12);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const ang = (i / (teeth * 2)) * Math.PI * 2 - Math.PI / 2;
    const rad = i % 2 === 0 ? r * 0.85 : r * 0.5;
    const px = x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
  const cr = r * 0.22;
  ctx.beginPath();
  ctx.moveTo(x - cr, y - cr); ctx.lineTo(x + cr, y + cr);
  ctx.moveTo(x + cr, y - cr); ctx.lineTo(x - cr, y + cr);
  ctx.stroke();
}

/**
 * Applies a TokenDim's grayscale/brightness to whatever's already painted at (x,y,tokenR) — a
 * clipped 'saturation'-composite gray wash or a clipped black-alpha wash, in place of `ctx.filter`
 * (CSS filter strings are a known trigger for Chromium/Skia dropping the whole 2D canvas out of
 * GPU-accelerated rendering, not just the filtered call — see types.ts's TokenDim doc). Only
 * covers the token's own circle, not text drawn outside it (e.g. the hover nameplate below), which
 * is a deliberate difference from the old ctx.filter behavior: nameplates now always stay readable
 * instead of graying out with a dead/dim token.
 */
function applyTokenDim(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, dim: TokenDim): void {
  if (!dim.grayscale && !dim.redHue && dim.brightness === undefined) return;
  // Slightly wider than tokenR so the ring stroke's outer edge (drawn just before this, half its
  // 2px lineWidth outside tokenR) is covered too, matching the old ctx.filter's "affects
  // everything drawn while active" behavior.
  const r = tokenR + 1.5;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  if (dim.grayscale || dim.redHue) {
    ctx.save();
    ctx.globalCompositeOperation = dim.grayscale ? 'saturation' : 'hue';
    ctx.fillStyle = dim.grayscale ? 'rgb(128,128,128)' : '#ff2222';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.restore();
  }
  // Applied after (and alongside) grayscale — darkvision is monochrome *and* dim, see tokenLightFilter.
  if (dim.brightness !== undefined) {
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - dim.brightness})`;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

export function drawToken(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  label: string, name: string,
  color: string,
  tokenR: number,
  hovered: boolean,
  zoom: number,
  img?: HTMLImageElement,
  icon?: 'trap',
  dim?: TokenDim,
) {
  ctx.save();
  if (dim?.opacity !== undefined) ctx.globalAlpha = dim.opacity;

  if (img) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, tokenR, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, x - tokenR, y - tokenR, tokenR * 2, tokenR * 2);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, tokenR, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    if (icon === 'trap') {
      drawTrapIcon(ctx, x, y, tokenR * 0.8);
    } else {
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${Math.round(18 * (tokenR / TOKEN_R))}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y);
    }
  }

  ctx.beginPath();
  ctx.arc(x, y, tokenR, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (dim) applyTokenDim(ctx, x, y, tokenR, dim);
  ctx.restore();

  // Queued, not drawn: the scene paints nameplates in its text layer, above the fog (flushNameplates) — drawn here, a
  // token at the edge of sight had its name buried by the fog under it.
  if (hovered) plates.push({ name, x, y, tokenR, zoom });
}

const plates: { name: string; x: number; y: number; tokenR: number; zoom: number }[] = [];

/** Paints the hovered token's nameplate queued by drawToken — `show` decides whether its token can be seen at all. */
export function flushNameplates(ctx: CanvasRenderingContext2D, show: (x: number, y: number) => boolean = () => true) {
  for (const { name, x, y, tokenR, zoom } of plates.splice(0)) {
    if (!show(x, y)) continue;
    // Sized off zoom, not tokenR/TOKEN_R — a trap's marker circle (DUNGEON_ENTITY_R) is smaller
    // than a player token's (TOKEN_R), but its hover nameplate should read at the exact same
    // pixel size as hovering a player token at the same zoom, not scaled down with the circle.
    // Drawn after the outer restore — nameplates always render at full brightness/opacity, never
    // dimmed with the token (see applyTokenDim's doc).
    ctx.fillStyle = '#fff';
    ctx.font = `${Math.round(11 * zoom)}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(name.length > 10 ? name.slice(0, 9) + '…' : name, x, y + tokenR + 12 * zoom);
  }
}

/** Pulsing red flash overlay on a token that just took a hit. No-op if this token has no active flash. */
export function drawHitFlash(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, flash: FlashEffect | undefined) {
  if (!flash) return;
  const ft = (Date.now() - flash.startTime) / FLASH_DUR;
  if (ft < 0) return; // queued behind its swing
  ctx.save();
  ctx.globalAlpha = Math.sin(ft * Math.PI) * 0.6;
  ctx.fillStyle = '#ff2222';
  ctx.beginPath(); ctx.arc(x, y, tokenR, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** Yellow glow under the current turn's token — a breathing halo plus a ring that swells outward and fades each cycle. */
export function drawTurnGlow(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number) {
  const t = (Date.now() % TURN_PULSE_PERIOD) / TURN_PULSE_PERIOD;
  const breath = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, tokenR * 0.9, x, y, tokenR * 1.6);
  glow.addColorStop(0, `rgba(255, 215, 60, ${0.45 + breath * 0.35})`);
  glow.addColorStop(1, 'rgba(255, 215, 60, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(x, y, tokenR * 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, tokenR + 3 + t * tokenR * 0.8, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(255, 220, 80, ${(1 - t) * 0.8})`;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

/** Red targeting/AoE ring drawn around a token caught in an attack's range or template. */
export function drawTargetRing(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number) {
  ctx.beginPath();
  ctx.arc(x, y, tokenR + 6, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 60, 60, 0.85)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
}

const AURA_RING_COUNT = 2; // two staggered rings of the same color, for a continuous pulse
const SHARD_COUNT = 10; // radiating shards on impact burst

/** Jagged star-ring path, used for both the aura crackle and the impact shockwave. */
function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, spikes: number, outerR: number, innerR: number, rotation: number) {
  ctx.beginPath();
  let rot = rotation - Math.PI / 2;
  const step = Math.PI / spikes;
  for (let i = 0; i < spikes; i++) {
    const ox = x + Math.cos(rot) * outerR, oy = y + Math.sin(rot) * outerR;
    if (i === 0) ctx.moveTo(ox, oy); else ctx.lineTo(ox, oy);
    rot += step;
    const ix = x + Math.cos(rot) * innerR, iy = y + Math.sin(rot) * innerR;
    ctx.lineTo(ix, iy);
    rot += step;
  }
  ctx.closePath();
}

/** Two staggered, slowly-rotating jagged rings, same color — a crackling energy pulse, loops for as long as the effect exists. */
function drawAura(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, color: string, startTime: number) {
  const elapsed = Date.now() - startTime;
  ctx.save();
  ctx.lineWidth = 2.5;
  for (let i = 0; i < AURA_RING_COUNT; i++) {
    const phase = ((elapsed + (i * BUFF_PULSE_PERIOD) / AURA_RING_COUNT) % BUFF_PULSE_PERIOD) / BUFF_PULSE_PERIOD;
    const rotation = elapsed / 900 + i * Math.PI;
    const outerR = tokenR + 4 + phase * tokenR * 1.1;
    starPath(ctx, x, y, 7, outerR, outerR * 0.72, rotation);
    ctx.strokeStyle = color;
    ctx.globalAlpha = (1 - phase) * 0.85;
    ctx.stroke();
  }
  ctx.restore();
}

/** One-shot explosion — flash core, jagged shockwave ring, and radiating shards — the armed buff's power released into the hit that just landed. */
function drawImpact(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, color: string, startTime: number) {
  const t = Math.min((Date.now() - startTime) / IMPACT_DUR, 1);
  const fade = 1 - t;
  ctx.save();
  ctx.globalAlpha = fade * 0.9;
  const flashR = tokenR * (0.4 + t * 0.6);
  const grad = ctx.createRadialGradient(x, y, 0, x, y, flashR);
  grad.addColorStop(0, '#fff');
  grad.addColorStop(0.4, color);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(x, y, flashR, 0, Math.PI * 2); ctx.fill();

  ctx.globalAlpha = fade * 0.9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  starPath(ctx, x, y, 9, tokenR + 6 + t * tokenR * 1.6, tokenR * 0.5 + t * tokenR, t * 3);
  ctx.stroke();

  ctx.globalAlpha = fade;
  ctx.lineWidth = 2.5;
  for (let i = 0; i < SHARD_COUNT; i++) {
    const ang = (i / SHARD_COUNT) * Math.PI * 2 + t * 0.5;
    const innerR = tokenR * 0.7 + t * tokenR * 0.4;
    const outerR = tokenR + t * tokenR * (1.8 + (i % 3) * 0.3);
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(ang) * innerR, y + Math.sin(ang) * innerR);
    ctx.lineTo(x + Math.cos(ang) * outerR, y + Math.sin(ang) * outerR);
    ctx.stroke();
  }
  ctx.restore();
}

const FLAME_COUNT = 8;

/** One flickering flame lick, base at (bx,by) pointing outward along `ang`, tapering to a tip over height `h`. */
function drawFlameLick(ctx: CanvasRenderingContext2D, bx: number, by: number, ang: number, h: number, w: number) {
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const px = -uy, py = ux;
  const tipX = bx + ux * h, tipY = by + uy * h;
  const midX = bx + ux * h * 0.55, midY = by + uy * h * 0.55;
  const grad = ctx.createLinearGradient(bx, by, tipX, tipY);
  grad.addColorStop(0, '#fff3b0');
  grad.addColorStop(0.4, '#ffb020');
  grad.addColorStop(1, '#c81e0a');
  ctx.beginPath();
  ctx.moveTo(bx - px * w, by - py * w);
  ctx.quadraticCurveTo(midX - px * w * 0.6, midY - py * w * 0.6, tipX, tipY);
  ctx.quadraticCurveTo(midX + px * w * 0.6, midY + py * w * 0.6, bx + px * w, by + py * w);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
}

/** Flickering flame licks ringing the token — loops for as long as the effect exists. */
function drawFireAura(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, startTime: number) {
  const elapsed = Date.now() - startTime;
  ctx.save();
  ctx.globalAlpha = 0.9;
  for (let i = 0; i < FLAME_COUNT; i++) {
    const ang = (i / FLAME_COUNT) * Math.PI * 2;
    const flicker = Math.sin(elapsed / 120 + i * 1.7) * 0.5 + 0.5;
    const sway = Math.sin(elapsed / 180 + i * 2.3) * 0.25;
    const bx = x + Math.cos(ang) * (tokenR - 2), by = y + Math.sin(ang) * (tokenR - 2);
    drawFlameLick(ctx, bx, by, ang + sway, 10 + flicker * 14, 5 + flicker * 3);
  }
  ctx.restore();
}

/** One-shot fireball explosion — white-hot core fading through orange to red, with flame licks blasting outward. */
function drawFireImpact(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, startTime: number) {
  const t = Math.min((Date.now() - startTime) / IMPACT_DUR, 1);
  ctx.save();
  ctx.globalAlpha = 1 - t;

  const coreR = tokenR * (0.5 + t * 0.5);
  const grad = ctx.createRadialGradient(x, y, 0, x, y, coreR);
  grad.addColorStop(0, '#fff8dc');
  grad.addColorStop(0.35, '#ffb020');
  grad.addColorStop(0.7, '#ff4400');
  grad.addColorStop(1, 'rgba(120,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(x, y, coreR, 0, Math.PI * 2); ctx.fill();

  for (let i = 0; i < FLAME_COUNT; i++) {
    const ang = (i / FLAME_COUNT) * Math.PI * 2 + t * 1.2;
    const baseR = tokenR * 0.5 + t * tokenR * 0.5;
    const bx = x + Math.cos(ang) * baseR, by = y + Math.sin(ang) * baseR;
    const h = tokenR * (0.6 + t * 0.9) * (0.7 + (i % 3) * 0.15);
    drawFlameLick(ctx, bx, by, ang, h, 6 + t * 4);
  }
  ctx.restore();
}

const HEAL_MOTE_COUNT = 7;

/** One-shot heal — a soft green glow swelling out of the token, with small plus-sign motes drifting up and fading. */
function drawHealImpact(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, color: string, startTime: number) {
  const t = Math.min((Date.now() - startTime) / IMPACT_DUR, 1);
  ctx.save();
  ctx.globalAlpha = Math.sin(t * Math.PI) * 0.7;
  const glowR = tokenR * (1 + t * 0.5);
  const grad = ctx.createRadialGradient(x, y, tokenR * 0.3, x, y, glowR);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.7, color);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(x, y, glowR, 0, Math.PI * 2); ctx.fill();

  ctx.globalAlpha = 1 - t;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (let i = 0; i < HEAL_MOTE_COUNT; i++) {
    const mx = x + Math.sin(i * 2.4) * tokenR * 0.8;
    const my = y + tokenR * 0.5 - t * tokenR * (1.3 + (i % 3) * 0.3);
    const s = tokenR * 0.14;
    ctx.beginPath();
    ctx.moveTo(mx - s, my); ctx.lineTo(mx + s, my);
    ctx.moveTo(mx, my - s); ctx.lineTo(mx, my + s);
    ctx.stroke();
  }
  ctx.restore();
}

/** Dispatches a token's active special effect (armed-buff aura or hit-landed impact burst) to its renderer. No-op if this token has no active effect. */
export function drawTokenEffect(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, effect: TokenSpecialEffect | undefined) {
  if (!effect) return;
  if (effect.kind === 'aura') {
    if (effect.style === 'fire') drawFireAura(ctx, x, y, tokenR, effect.startTime);
    else drawAura(ctx, x, y, tokenR, effect.color, effect.startTime);
  } else {
    if (effect.style === 'fire') drawFireImpact(ctx, x, y, tokenR, effect.startTime);
    else if (effect.style === 'heal') drawHealImpact(ctx, x, y, tokenR, effect.color, effect.startTime);
    else drawImpact(ctx, x, y, tokenR, effect.color, effect.startTime);
  }
}

/** Hovering a concentrating token: the spell's name under its nameplate (drawToken), in the concentration icon's gold. */
export function drawConcentrationLabel(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number, spellName: string, zoom: number) {
  const text = `Concentrating: ${spellName}`;
  ctx.save();
  ctx.font = `${Math.round(10 * zoom)}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(10,8,16,0.85)';
  ctx.strokeText(text, x, y + tokenR + 24 * zoom);
  ctx.fillStyle = '#d4af37';
  ctx.fillText(text, x, y + tokenR + 24 * zoom);
  ctx.restore();
}

/** Skull over a dead creature's token — drawn after drawToken() so it stays full-opacity over the dimmed/red-hued corpse beneath. */
export function drawDeadSkull(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number) {
  ctx.save();
  ctx.font = `${Math.round(tokenR * 1.1)}px serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('💀', x, y);
  ctx.restore();
}

/** Red × over a dead token. */
export function drawDeadMarker(ctx: CanvasRenderingContext2D, x: number, y: number, tokenR: number) {
  const r = tokenR * 0.45;
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = '#c0392b';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke();
  ctx.restore();
}
