import sharp from 'sharp';
import { detectGridBoundaries } from './dungeon/gridDetect.ts';
for (const f of process.argv.slice(2)) {
  const atlas = await sharp(f).resize(1024, 1024, { fit: 'fill' }).toBuffer();
  const g = await detectGridBoundaries(atlas, 1024, 1024, () => false);
  console.log(f.split('/').pop(), `${g.cols.length - 1}x${g.rows.length - 1}`, g.rows.join(','), '|', g.cols.join(','));
}
