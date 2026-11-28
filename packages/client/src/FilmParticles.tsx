import { useEffect, useRef } from 'react';
import type { FilmEffectUse } from 'shared';

type Kind = 'rain' | 'snow' | 'embers' | 'dust';
export const PARTICLE_EFFECTS: ReadonlySet<string> = new Set<Kind>(['rain', 'snow', 'embers', 'dust']);

interface Particle { x: number; y: number; vx: number; vy: number; size: number; life: number; phase: number }

// Per kind, at "heavy" strength (light draws about 40%): how many per screen, and how each one is born and moves.
// Speeds are in screen-widths per second, so the look is the same at any size or in full screen.
const SPEC: Record<Kind, { count: number; spawn: (p: Particle, top: boolean) => void }> = {
  rain: {
    count: 260,
    spawn: (p, top) => { p.x = Math.random() * 1.2 - 0.1; p.y = top ? -0.1 : Math.random(); p.vx = -0.12; p.vy = 1.6 + Math.random() * 0.6; p.size = 0.5 + Math.random() * 0.8; },
  },
  snow: {
    count: 180,
    spawn: (p, top) => { p.x = Math.random(); p.y = top ? -0.05 : Math.random(); p.vx = 0.01; p.vy = 0.05 + Math.random() * 0.07; p.size = 1 + Math.random() * 2.4; },
  },
  embers: {
    count: 70,
    spawn: (p, top) => { p.x = Math.random(); p.y = top ? 1.05 : Math.random(); p.vx = (Math.random() - 0.5) * 0.05; p.vy = -(0.08 + Math.random() * 0.12); p.size = 2 + Math.random() * 2.6; p.life = 0.5 + Math.random() * 0.5; },
  },
  dust: {
    count: 90,
    spawn: (p, top) => { p.x = Math.random(); p.y = top ? 1.05 : Math.random(); p.vx = (Math.random() - 0.5) * 0.03; p.vy = -(0.005 + Math.random() * 0.015); p.size = 1 + Math.random() * 1.8; },
  },
};

// Rain, snow, embers and dust as a light particle canvas over a shot: each drop, flake or spark moves on its own
// (snow sways, embers rise and flicker out, dust hangs and drifts), unlike a tiled CSS pattern. Freezes while paused.
export default function FilmParticles({ effect, paused }: { effect: FilmEffectUse; paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext?.('2d');
    if (!el || !ctx) return; // no canvas (tests): nothing to draw
    const kind = effect.kind as Kind;
    const spec = SPEC[kind];
    const particles: Particle[] = Array.from({ length: Math.round(spec.count * (effect.strength === 'heavy' ? 1 : 0.4)) }, () => {
      const p: Particle = { x: 0, y: 0, vx: 0, vy: 0, size: 1, life: 1, phase: Math.random() * Math.PI * 2 };
      spec.spawn(p, false);
      return p;
    });
    let frame = 0, last = performance.now(), time = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      if (pausedRef.current) return;
      time += dt;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const scale = w / 1280; // sizes were tuned on a 1280-wide screen
      for (const p of particles) {
        p.x += p.vx * dt + (kind === 'snow' ? Math.sin(time * 0.8 + p.phase) * 0.0006 : 0);
        p.y += p.vy * dt * (w / h);
        if (kind === 'embers') p.life -= dt * 0.25;
        const gone = p.y > 1.1 || p.y < -0.15 || p.x < -0.15 || p.x > 1.15 || p.life <= 0;
        if (gone) { spec.spawn(p, true); p.life = kind === 'embers' ? 0.4 + Math.random() * 0.6 : 1; }
        const x = p.x * w, y = p.y * h, s = p.size * scale;
        if (kind === 'rain') {
          ctx.strokeStyle = `rgba(210, 220, 240, ${0.35 + p.size * 0.25})`;
          ctx.lineWidth = s;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + p.vx * 40 * scale, y + p.vy * 28 * scale);
          ctx.stroke();
        } else {
          const glow = kind === 'embers' ? Math.max(0, p.life) * (0.6 + 0.4 * Math.sin(time * 9 + p.phase)) : kind === 'dust' ? 0.35 + 0.25 * Math.sin(time * 0.7 + p.phase) : 0.85;
          ctx.fillStyle = kind === 'embers' ? `rgba(255, ${80 + Math.round(70 * glow)}, 30, ${Math.min(1, glow + 0.2)})` : kind === 'dust' ? `rgba(255, 245, 225, ${glow})` : `rgba(255, 255, 255, ${glow})`;
          // Sparks and motes glow; snow is a soft flake.
          ctx.shadowColor = kind === 'embers' ? 'rgba(255, 120, 30, 0.9)' : kind === 'dust' ? 'rgba(255, 240, 210, 0.6)' : 'rgba(255, 255, 255, 0.5)';
          ctx.shadowBlur = (kind === 'embers' ? 10 : 4) * scale;
          ctx.beginPath();
          ctx.arc(x, y, s, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [effect.kind, effect.strength]);

  return <canvas ref={canvas} className={`film-particles film-particles--${effect.kind}`} />;
}
