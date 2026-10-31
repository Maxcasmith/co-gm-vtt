import path from 'path';
import sharp from 'sharp';
import { getMediaStore } from '@/storage/index.ts';
import { detectGridBoundaries, type LinePixel } from './gridDetect.ts';

const ATLAS_SIZE = 1024; // fixed size every raw atlas gets force-resized to before grid detection/cropping
const INSET_FRACTION = 0.02; // extra margin past the detected line, to clear its thickness/anti-aliasing
const MAX_ATLAS_ATTEMPTS = 3;

export interface GridCutOptions {
  /** One image request — called again on each retry. */
  request: () => Promise<Buffer>;
  /** Cells per side (4 = 4x4). */
  grid: number;
  /** How many cells, in reading order, hold real art — only those are cropped. */
  needed: number;
  /** The prompt's background colour, so the detector can tell it from drawn content (see gridDetect.ts). */
  isBackground: (r: number, g: number, b: number) => boolean;
  /** Where each raw atlas is saved, unmodified, for later review. */
  sourceDir: string;
  sourcePrefix: string;
  /** Log tag. */
  label: string;
  /** The prompt's grid-line colour, when it isn't the default opaque black (gridDetect.ts). */
  isLinePixel?: LinePixel;
  /** A reason to discard a raw sheet and re-request it (shares the attempts with a wrong grid), or undefined to keep it. */
  reject?: (raw: Buffer) => Promise<string | undefined>;
}

// Shared by creaturePortraits.ts and npcFaces.ts: both ask the model for an N×N atlas fenced by thin
// black lines on every interior boundary, then crop between whatever lines actually got drawn —
// never a naive even division, which cuts two neighbours' heads into one cell whenever a bust is
// drawn slightly oversized. A detected shape that doesn't match the request isn't cosmetic either:
// cropping against it maps cell i to the wrong region (confirmed live: a mismatched 6x1 detection
// spliced two other creatures into one portrait), so it's discarded and re-requested.
// Only rows reaching the `needed` cells must be found — an under-full atlas's trailing blank cells
// have no line between them, which used to fail a perfectly good atlas (confirmed live: 7 creatures
// on an atlas detected 4x3). Returns one buffer per needed cell, or undefined after every attempt fails.
export async function requestGridCells(o: GridCutOptions): Promise<Buffer[] | undefined> {
  const neededRows = Math.ceil(o.needed / o.grid);
  for (let attempt = 1; attempt <= MAX_ATLAS_ATTEMPTS; attempt++) {
    console.log(`[${o.label}] requesting atlas… (attempt ${attempt}/${MAX_ATLAS_ATTEMPTS})`);
    const raw = await o.request();
    const rawMeta = await sharp(raw).metadata();
    await getMediaStore().put(path.join(o.sourceDir, `${o.sourcePrefix}_${Date.now()}.${rawMeta.format === 'png' ? 'png' : 'jpg'}`), raw);
    const rejected = await o.reject?.(raw);
    if (rejected) {
      console.warn(`[${o.label}] attempt ${attempt}: ${rejected} — discarding and ${attempt < MAX_ATLAS_ATTEMPTS ? 're-requesting' : 'giving up'}`);
      continue;
    }

    // The model doesn't always return exactly the requested size, but the grid must still be even for the math.
    const atlas = await sharp(raw).resize(ATLAS_SIZE, ATLAS_SIZE, { fit: 'fill' }).toBuffer();
    const { rows, cols } = await detectGridBoundaries(atlas, ATLAS_SIZE, ATLAS_SIZE, o.isBackground, o.isLinePixel);
    const actualCols = cols.length - 1, actualRows = rows.length - 1;
    if (actualCols !== o.grid || actualRows < neededRows) {
      console.warn(`[${o.label}] attempt ${attempt}: detected a ${actualCols}x${actualRows} grid, needed ${o.grid}x${neededRows}+ — discarding and ${attempt < MAX_ATLAS_ATTEMPTS ? 're-requesting' : 'giving up'}`);
      continue;
    }
    return Promise.all(Array.from({ length: o.needed }, (_, i) => {
      const r = Math.floor(i / o.grid), c = i % o.grid;
      const width = cols[c + 1]! - cols[c]!, height = rows[r + 1]! - rows[r]!;
      const insetX = Math.round(width * INSET_FRACTION), insetY = Math.round(height * INSET_FRACTION);
      return sharp(atlas).extract({ left: cols[c]! + insetX, top: rows[r]! + insetY, width: width - insetX * 2, height: height - insetY * 2 }).toBuffer();
    }));
  }
  return undefined;
}
