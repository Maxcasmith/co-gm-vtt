// PREVIEW — the client's hex map (drawWorldMap: relief shading, coast, terrain marks) rendered without a
// browser: a canvas stand-in records paths as SVG, sharp rasterises it. Two PNGs: close (Z) and far (0.5).
//   npx tsx experiments/world-gen/hex-art.ts   SEED=alpha X=0 Y=0 Z=1.4 OUT=/some/dir   OLD=1 (no landmass)  TONE=grim|horror|whimsical  HOUR=0-24
import sharp from 'sharp';
class P {
  d: string[] = [];
  moveTo(x: number, y: number) { this.d.push(`M${x.toFixed(1)} ${y.toFixed(1)}`); }
  lineTo(x: number, y: number) { this.d.push(`L${x.toFixed(1)} ${y.toFixed(1)}`); }
  closePath() { this.d.push('Z'); }
  quadraticCurveTo(a: number, b: number, x: number, y: number) { this.d.push(`Q${a.toFixed(1)} ${b.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`); }
  arc(x: number, y: number, r: number, s: number, e: number) { this.ellipse(x, y, r, r, 0, s, e); }
  ellipse(x: number, y: number, rx: number, ry: number, _rot: number, s: number, e: number) {
    for (let i = 0; i <= 16; i++) { const t = s + (e - s) * i / 16; this.d.push(`L${(x + rx * Math.cos(t)).toFixed(1)} ${(y + ry * Math.sin(t)).toFixed(1)}`); }
  }
  addPath(o: P) { this.d.push(...o.d); }
  beginPath() { this.d = []; }
}
(globalThis as any).Path2D = P;
const out: string[] = [];
const ctx: any = new P();
Object.assign(ctx, {
  fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', lineCap: '', lineJoin: '',
  clearRect() {}, setLineDash() {}, strokeText() {}, fillText() {},
  fillRect(x: number, y: number, w: number, h: number) { out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${ctx.fillStyle}"/>`); },
  fill(p?: P) { out.push(`<path d="${(p ?? ctx).d.join('')}" fill="${ctx.fillStyle}"/>`); },
  stroke(p?: P) { out.push(`<path d="${(p ?? ctx).d.join('')}" fill="none" stroke="${ctx.strokeStyle}" stroke-width="${ctx.lineWidth}" stroke-linecap="round" stroke-linejoin="round"/>`); },
});
const { drawWorldMap, createHexInfo } = await import('../../../client/src/worldMap/drawWorldMap.ts');
const seed = process.env.SEED ?? 'alpha';
const OUT = process.env.OUT ?? '/tmp/world-gen-preview';
await import('node:fs/promises').then(fs => fs.mkdir(OUT, { recursive: true }));
const map: any = { seed, anchors: [], roads: [], locations: {}, groupHexes: {}, ...(process.env.OLD ? {} : { world: { continents: [] } }) };
const info = createHexInfo(map);
const W = 1200, H = 800;
for (const [name, cam] of Object.entries({ coast: { x: Number(process.env.X ?? 0), y: Number(process.env.Y ?? 0), zoom: Number(process.env.Z ?? 1.4) }, far: { x: Number(process.env.X ?? 0), y: Number(process.env.Y ?? 0), zoom: 0.5 } })) {
  out.length = 0;
  const t0 = performance.now();
  drawWorldMap({ ctx, width: W, height: H, cam, map, info, pins: new Map(), trackColours: {}, myTrack: undefined, previews: [], selected: null, hover: null, picked: null, tone: process.env.TONE as any, hour: process.env.HOUR ? Number(process.env.HOUR) : undefined });
  console.log(name, (performance.now() - t0).toFixed(0), 'ms');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#111"/>${out.join('')}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(`${OUT}/hexart-${process.env.TONE ?? 'standard'}${process.env.HOUR ? '-h' + process.env.HOUR : ''}-${name}.png`);
}
