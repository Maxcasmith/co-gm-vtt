import { useEffect, useRef } from 'react';
import type { DungeonEntity, PropTransform } from 'shared';
import type { GmCamera } from '../canvasPress.ts';
import type { Preview } from './arenaPress.ts';
import { CORNERS, ROTATE_HANDLE_OFFSET } from './arenaGeometry.ts';

interface Props {
  cameraRef: { current: GmCamera | null };
  preview: Preview | null;
  selected: DungeonEntity | undefined;
}

const boxOf = (e: DungeonEntity): PropTransform => e.transform ?? { x: e.x, y: e.y, w: e.width ?? 1, h: e.height ?? 1, rot: e.rotation ?? 0 };

function strokeBox(ctx: CanvasRenderingContext2D, cam: GmCamera, b: PropTransform, color: string) {
  const c = cam.toScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const px = cam.cellPx();
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate((b.rot * Math.PI) / 180);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect((-b.w / 2) * px, (-b.h / 2) * px, b.w * px, b.h * px);
  ctx.restore();
}

/** A free box's grab points: its corners resize it, the dot above its top edge turns it (arenaGeometry.ts handleAt). */
function drawHandles(ctx: CanvasRenderingContext2D, cam: GmCamera, b: PropTransform) {
  const c = cam.toScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const px = cam.cellPx();
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate((b.rot * Math.PI) / 180);
  ctx.fillStyle = '#e0b84a';
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 1;
  for (const [sx, sy] of Object.values(CORNERS)) {
    ctx.fillRect((sx * b.w * px) / 2 - 4, (sy * b.h * px) / 2 - 4, 8, 8);
    ctx.strokeRect((sx * b.w * px) / 2 - 4, (sy * b.h * px) / 2 - 4, 8, 8);
  }
  const top = (-b.h / 2) * px, knob = (-b.h / 2 - ROTATE_HANDLE_OFFSET) * px;
  ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(0, knob); ctx.strokeStyle = '#e0b84a'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, knob, 5, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#222'; ctx.stroke();
  ctx.restore();
}

/** The arena editor's marks over the map (docs/CO-GM.md, chunk 2b): the drag in progress (a box, or the cells a paint
 * or erase stroke covers) and the selected item's outline. Redrawn each frame, so it follows the map's pan and zoom. */
export default function ArenaPreview({ cameraRef, preview, selected }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ preview, selected });
  latest.current = { preview, selected };

  useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const canvas = ref.current, cam = cameraRef.current, ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!cam) return;
      const { preview: p, selected: s } = latest.current;
      // A dragged item's new box stands in for its outline while it moves.
      if (s && !(p && 'item' in p && p.item.id === s.id)) {
        strokeBox(ctx, cam, boxOf(s), '#e0b84a');
        if (s.transform) drawHandles(ctx, cam, s.transform);
      }
      if (!p) return;
      if ('box' in p) strokeBox(ctx, cam, p.box, '#5fd3e6');
      else if ('item' in p) strokeBox(ctx, cam, p.item.box, '#e0b84a');
      else {
        const px = cam.cellPx();
        ctx.fillStyle = 'rgba(95, 211, 230, 0.35)';
        for (const cell of p.cells) {
          const at = cam.toScreen({ x: cell.gx, y: cell.gy });
          ctx.fillRect(at.x, at.y, px, px);
        }
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [cameraRef]);

  return <canvas ref={ref} className="arena-preview" aria-hidden="true" />;
}
