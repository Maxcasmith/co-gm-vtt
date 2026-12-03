import { isSnowy, landTerrain, landmassOf, type Landmass, type LandTerrain } from 'shared';

/** A square of hex space: its centre and half its side. The World overlay's camera, and what an image covers. */
export interface Box { cx: number; cy: number; half: number }

/** Pixels a box is sampled at — scaled up to the canvas, so it's cheap to build. */
const SAMPLES = 360;
export const SEA: [number, number, number] = [31, 58, 88];
const LAND: Record<LandTerrain, [number, number, number]> = {
  plains: [140, 160, 96], hills: [150, 136, 92], forest: [72, 112, 66], bog: [96, 110, 84], mountain: [128, 120, 116],
  desert: [214, 184, 120],
};

/** Half the side of the square of hex space every landmass fits in. */
export const extentOf = (land: Landmass) => Math.max(...land.seeds.map(s => Math.max(Math.abs(s.x), Math.abs(s.y)) + Math.max(s.rx, s.ry) * 1.6)) + 30;

/** Runs `fn` when the browser is idle (Safari has no requestIdleCallback — a timeout stands in). */
const whenIdle = (fn: (deadline?: IdleDeadline) => void) =>
  'requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 100 }) : setTimeout(fn, 0);

/** Draws the land inside `box` row by row in idle slices, so neither warming it nor opening the modal freezes
 * the page (~130k landmass samples in all). */
function drawLand(land: Landmass, box: Box): Promise<HTMLCanvasElement> {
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
          const s = land.sampleAt(box.cx + ((px + 0.5) / SAMPLES * 2 - 1) * box.half, box.cy + ((py + 0.5) / SAMPLES * 2 - 1) * box.half);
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
      const land = landmassOf(seed);
      const drawn = await drawLand(land, { cx: 0, cy: 0, half: extentOf(land) });
      // Full storage just means the next reload draws it again.
      try { sessionStorage.setItem(storageKey(seed), drawn.toDataURL('image/png')); } catch { /* quota */ }
      return drawn;
    })();
    images.set(seed, image);
  }
  return image;
}

/** A close-up of one box of the world (a continent, a town's surroundings), sharp where the whole-world image
 * would blur. Memory only, per page. */
export function closeUpFor(seed: string, box: Box): Promise<CanvasImageSource> {
  const key = `${seed}:${Math.round(box.cx)}:${Math.round(box.cy)}:${Math.round(box.half)}`;
  let image = images.get(key);
  if (!image) {
    image = drawLand(landmassOf(seed), box);
    images.set(key, image);
  }
  return image;
}
