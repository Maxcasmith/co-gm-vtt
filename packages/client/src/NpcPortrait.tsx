import { useEffect, useRef } from 'react';

// The NPC conversation portrait, three layers on a canvas: the campaign's background colour with a subtle radial
// gradient, the NPC's transparent face, and the campaign's frame (HouseRules npcPortraitBg / npcPortraitFrame).
// Shared by the admin Faces preview, Game Settings and the in-game conversation panel so all three look the same.

const API = `http://${window.location.hostname}:3001`;

export const frameSrc = (id: string) => `${API}/api/npc-frames/${id}`;

/** Loads an image for the canvas — cross-origin (the API is on its own port), so the canvas stays readable. */
function loadImage(src: string): Promise<HTMLImageElement | undefined> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(undefined);
    img.src = src;
  });
}

function drawNpcPortrait(ctx: CanvasRenderingContext2D, size: number, bg: string, face?: HTMLImageElement, frame?: HTMLImageElement): void {
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  // Not flat: a soft light from the upper middle falling off to darker corners, over whatever colour was picked.
  const glow = ctx.createRadialGradient(size * 0.5, size * 0.38, 0, size * 0.5, size * 0.5, size * 0.75);
  glow.addColorStop(0, 'rgba(255,255,255,0.16)');
  glow.addColorStop(0.55, 'rgba(255,255,255,0)');
  glow.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  if (face) ctx.drawImage(face, 0, 0, size, size);
  if (frame) ctx.drawImage(frame, 0, 0, size, size);
}

interface Props {
  /** Drawing size in pixels — the CSS class decides how big it shows. */
  size: number;
  bg: string;
  faceSrc?: string | undefined;
  frameId?: string | undefined;
  className?: string;
  label: string;
}

export default function NpcPortrait({ size, bg, faceSrc, frameId, className, label }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([faceSrc ? loadImage(faceSrc) : undefined, frameId ? loadImage(frameSrc(frameId)) : undefined]).then(([face, frame]) => {
      const ctx = canvasRef.current?.getContext('2d');
      if (live && ctx) drawNpcPortrait(ctx, size, bg, face, frame);
    });
    return () => { live = false; };
  }, [size, bg, faceSrc, frameId]);
  return <canvas ref={canvasRef} width={size} height={size} className={className} role="img" aria-label={label} />;
}
