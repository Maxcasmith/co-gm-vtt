// PREVIEW — the client's town map (drawTownMap) rendered without a browser: a canvas stand-in that
// applies the transform as paths are built and records them as SVG, sharp rasterises it. One PNG per
// terrain (plus snow), each a town with a river on two edges and a road crossing it, far and close.
//   npx tsx experiments/world-gen/town-art.ts   OUT=/some/dir   TIER=town|city|capital   SEED=a
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import type { LandTerrain, PlayerTownMap } from 'shared';
import { layoutTown } from '../../src/townMap.ts';

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
let out: string[] = [];
let m: M = [1, 0, 0, 1, 0, 0];
const stack: Array<{ m: M; a: number }> = [];
const pt = (x: number, y: number) => `${(m[0] * x + m[2] * y + m[4]).toFixed(1)} ${(m[1] * x + m[3] * y + m[5]).toFixed(1)}`;
class P {
  d: string[] = [];
  moveTo(x: number, y: number) { this.d.push(`M${pt(x, y)}`); }
  lineTo(x: number, y: number) { this.d.push(`L${pt(x, y)}`); }
  closePath() { this.d.push('Z'); }
  rect(x: number, y: number, w: number, h: number) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  quadraticCurveTo(a: number, b: number, x: number, y: number) { this.d.push(`Q${pt(a, b)} ${pt(x, y)}`); }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.d.push(`C${pt(a, b)} ${pt(c, d)} ${pt(x, y)}`); }
  arc(x: number, y: number, r: number, s: number, e: number, ccw?: boolean) { this.ellipse(x, y, r, r, 0, s, e, ccw); }
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, s: number, e: number, ccw?: boolean) {
    if (ccw && e > s) e -= Math.PI * 2;
    const c = Math.cos(rot), sn = Math.sin(rot);
    for (let i = 0; i <= 16; i++) {
      const t = s + (e - s) * i / 16, u = rx * Math.cos(t), v = ry * Math.sin(t);
      this.d.push(`${i || this.d.length ? 'L' : 'M'}${pt(x + u * c - v * sn, y + u * sn + v * c)}`);
    }
  }
  beginPath() { this.d = []; }
}
(globalThis as any).Path2D = P;
(globalThis as any).document = { createElement: () => ({ getContext: () => null }) };
const colour = (s: any) => (typeof s === 'string' ? s : s?.stop ?? '#000');
const ctx: any = new P();
Object.assign(ctx, {
  fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', lineCap: '', lineJoin: '', globalAlpha: 1, imageSmoothingQuality: '',
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { m = [a, b, c, d, e, f]; },
  translate(x: number, y: number) { m = mul(m, [1, 0, 0, 1, x, y]); },
  rotate(a: number) { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
  scale(x: number, y: number) { m = mul(m, [x, 0, 0, y, 0, 0]); },
  save() { stack.push({ m, a: ctx.globalAlpha }); },
  restore() { const s = stack.pop()!; m = s.m; ctx.globalAlpha = s.a; },
  clip() {}, setLineDash() {}, strokeText() {}, fillText() {}, drawImage() {},
  measureText: (t: string) => ({ width: t.length * 7 }),
  createRadialGradient: () => ({ stop: '', addColorStop(o: number, c: string) { if (!o) this.stop = c.length === 9 ? c.slice(0, 7) : c; } }),
  createLinearGradient: () => ({ stop: '', addColorStop(o: number, c: string) { if (!o) this.stop = c; } }),
  fillRect(x: number, y: number, w: number, h: number) { const p = new P(); p.rect(x, y, w, h); ctx.fill(p, 0.55); },
  strokeRect(x: number, y: number, w: number, h: number) { const p = new P(); p.rect(x, y, w, h); ctx.stroke(p); },
  fill(p?: P, alpha = 1) { out.push(`<path d="${(p ?? ctx).d.join('')}" fill="${colour(ctx.fillStyle)}" fill-opacity="${ctx.globalAlpha * (typeof ctx.fillStyle === 'string' ? 1 : alpha)}"/>`); },
  stroke(p?: P) { out.push(`<path d="${(p ?? ctx).d.join('')}" fill="none" stroke="${colour(ctx.strokeStyle)}" stroke-opacity="${ctx.globalAlpha}" stroke-width="${(ctx.lineWidth * Math.hypot(m[0], m[1])).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`); },
});

const { drawTownMap } = await import('../../../client/src/townMap/drawTownMap.ts');
const OUT = process.env.OUT ?? '/tmp/town-preview';
const tier = (process.env.TIER ?? 'town') as 'town' | 'city' | 'capital';
const seed = process.env.SEED ?? 'a';
mkdirSync(OUT, { recursive: true });
const KINDS = ['inn', 'temple', 'market', 'smithy', 'docks', 'manor', 'shop', 'stables'];
const W = 1200, H = 900;
for (const [terrain, snowy] of [['plains', false], ['forest', false], ['hills', false], ['bog', false], ['mountain', false], ['desert', false], ['forest', true]] as Array<[LandTerrain, boolean]>) {
  const name = `${snowy ? 'snowy-' : ''}${terrain}`;
  const t = layoutTown({
    slug: `${name}-${seed}`, name, tier, seed, water: 'river', rivers: [2, 1, 0, 0, 0, 0],
    hubs: KINDS.map((kind, i) => ({ slug: `p${i}`, kind })),
    gates: [{ toward: 'north-east', angle: -Math.PI / 4 }, { toward: 'west', angle: Math.PI }],
  });
  const { seed: _s, hubs: _h, ...rest } = t;
  const town: PlayerTownMap = { ...rest, names: {}, terrain, ...(snowy ? { snowy: true } : {}) };
  for (const [view, zoom, x] of [['far', W / (t.radius * 4.5), 0], ['close', 4, t.radius * 0.7]] as const) {
    out = [];
    drawTownMap({ ctx, width: W, height: H, dpr: 1, cam: { x, y: -t.radius * 0.3 * (view === 'close' ? 1 : 0), zoom }, town, hub: null, partyAt: null, tokens: [], partyColour: '#fff' });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${out.join('')}</svg>`;
    await sharp(Buffer.from(svg)).png().toFile(`${OUT}/town-${name}-${view}.png`);
  }
  console.log(name);
}
