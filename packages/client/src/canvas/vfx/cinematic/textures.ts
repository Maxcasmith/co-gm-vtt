import * as THREE from 'three';

/**
 * Procedural sprite textures — drawn once on a 2D canvas, white (tinted per element by the particle colour), so the
 * module ships no image assets. Each is a greyscale alpha shape; colour comes entirely from ColorOverLife.
 */
export type TexKind = 'soft' | 'flame' | 'smoke' | 'spark' | 'shard' | 'ring' | 'streak';

const SIZE = 128;
const cache = new Map<TexKind, THREE.Texture>();

function draw(kind: TexKind, g: CanvasRenderingContext2D) {
  const c = SIZE / 2;
  const radial = (x: number, y: number, r: number, stops: [number, string][]) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    for (const [at, col] of stops) grad.addColorStop(at, col);
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  // Seeded so every session draws the same flame/smoke blobs.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  switch (kind) {
    case 'soft':
      radial(c, c, c, [[0, '#ffffffff'], [0.3, '#ffffffaa'], [1, '#ffffff00']]);
      break;
    case 'flame':
      // A lumpy, licking blob: overlapping soft lobes, denser at the base, tapering up one side.
      for (let i = 0; i < 14; i++) {
        const a = rand() * Math.PI * 2, d = rand() * c * 0.45;
        radial(c + Math.cos(a) * d, c + Math.sin(a) * d * 0.8, c * (0.35 + rand() * 0.3), [[0, '#ffffff55'], [0.6, '#ffffff22'], [1, '#ffffff00']]);
      }
      radial(c, c, c * 0.5, [[0, '#ffffffcc'], [1, '#ffffff00']]);
      break;
    case 'smoke':
      for (let i = 0; i < 22; i++) {
        const a = rand() * Math.PI * 2, d = rand() * c * 0.5;
        radial(c + Math.cos(a) * d, c + Math.sin(a) * d, c * (0.3 + rand() * 0.35), [[0, '#ffffff30'], [1, '#ffffff00']]);
      }
      break;
    case 'spark':
      radial(c, c, c, [[0, '#ffffffff'], [0.12, '#ffffffff'], [0.3, '#ffffff55'], [1, '#ffffff00']]);
      break;
    case 'shard': {
      // A sharp four-point crystal with a hot centre — ice, force, psychic fragments.
      g.fillStyle = '#ffffffdd';
      g.beginPath();
      g.moveTo(c, 4); g.lineTo(c + c * 0.28, c); g.lineTo(c, SIZE - 4); g.lineTo(c - c * 0.28, c); g.closePath();
      g.fill();
      radial(c, c, c * 0.45, [[0, '#ffffffff'], [1, '#ffffff00']]);
      break;
    }
    case 'ring':
      g.strokeStyle = '#ffffffff';
      g.lineWidth = SIZE * 0.06;
      g.shadowColor = '#ffffff'; g.shadowBlur = SIZE * 0.08;
      g.beginPath(); g.arc(c, c, c * 0.82, 0, Math.PI * 2); g.stroke();
      break;
    case 'streak': {
      // Long thin glow along the y axis — stretched-billboard rays, rain of motes.
      const grad = g.createLinearGradient(0, 0, 0, SIZE);
      grad.addColorStop(0, '#ffffff00'); grad.addColorStop(0.5, '#ffffffff'); grad.addColorStop(1, '#ffffff00');
      g.fillStyle = grad;
      g.fillRect(c - SIZE * 0.08, 0, SIZE * 0.16, SIZE);
      break;
    }
  }
}

export function texture(kind: TexKind): THREE.Texture {
  let t = cache.get(kind);
  if (!t) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    draw(kind, canvas.getContext('2d')!); // a fresh canvas element always has a 2d context
    t = new THREE.CanvasTexture(canvas);
    cache.set(kind, t);
  }
  return t;
}

export function disposeTextures() {
  for (const t of cache.values()) t.dispose();
  cache.clear();
}
