// Check for cutting a frame sheet — `LLM_STUB=1 tsx src/npcFrames.selfcheck.ts` from packages/api. Pure: no storage, no image calls.
import assert from 'node:assert';
import sharp from 'sharp';
import { cutFrameSheet } from './npcFrames.ts';

// Three square rings of different sizes on a transparent 1024 sheet; the bottom-right quarter left empty.
const ring = (x: number, y: number, s: number) => `<rect x="${x + s * 0.05}" y="${y + s * 0.05}" width="${s * 0.9}" height="${s * 0.9}" fill="none" stroke="#a0522d" stroke-width="${s * 0.1}"/>`;
// The third one drawn off-square (wider than tall), as the model does — it must still fill the square.
const wide = `<rect x="70" y="640" width="380" height="300" fill="none" stroke="#a0522d" stroke-width="24"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">${ring(40, 40, 400)}${ring(560, 30, 440)}${wide}</svg>`;
const frames = await cutFrameSheet(await sharp(Buffer.from(svg)).png().toBuffer());

assert.strictEqual(frames.length, 3, 'an empty quarter is skipped');
for (const f of frames) {
  const { width, height, hasAlpha } = await sharp(f).metadata();
  assert.deepStrictEqual([width, height, hasAlpha], [512, 512, true], 'every frame is a 512 square with alpha');
  const { data } = await sharp(f).extract({ left: 256, top: 256, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  assert.strictEqual(data[3], 0, 'the window stays transparent');
  for (const [x, y] of [[256, 1], [256, 510], [1, 256], [510, 256]] as const) {
    const edge = await sharp(f).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer();
    assert(edge[3]! > 200, `the border touches every edge, no gap (${x},${y})`);
  }
}
console.log('npcFrames selfcheck OK');
