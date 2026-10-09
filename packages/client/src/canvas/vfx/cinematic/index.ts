import * as THREE from 'three';
import {
  BatchedRenderer, ParticleSystem, ConeEmitter, SphereEmitter, IntervalValue, ConstantValue, ConstantColor, ColorOverLife,
  SizeOverLife, SpeedOverLife, RotationOverLife, Gradient, PiecewiseBezier, Bezier, Noise, RenderMode,
  Vector3 as QV3, Vector4 as QV4, type EmitterShape,
} from 'three.quarks';
import type { VfxElement } from 'shared';
import { CELL } from '../../constants.ts';
import { acquireOverlay, fitMapCamera, releaseOverlay, type OverlayLayer } from '../overlay.ts';
import type { VfxCast, VfxPoint, VfxProvider, VfxView } from '../types.ts';
import { ELEMENTS, type ParticleSpec } from './elements.ts';
import { disposeTextures, texture, type TexKind } from './textures.ts';

/** Projectile speed, map px/s — fast enough to read as a bolt, slow enough to see it travel. */
const MISSILE_SPEED = 14 * CELL;
/** How long a cone keeps pouring out. */
const CONE_SECS = 0.5;
/** Burning Hands' 15 ft — the cone size the recipes' counts are tuned for. */
const CONE_REF_PX = 3 * CELL;

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
// `!` on array reads in this file: every index is bounded by the array it reads (a path's own length).
const qcolor = (hex: number) => new QV3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
/** A 0..1 bezier ramp from `a` to `b`. */
const ramp = (a: number, b: number) => new PiecewiseBezier([[new Bezier(a, a + (b - a) / 3, a + (2 * (b - a)) / 3, b), 0]]);

/** A short-lived non-particle visual (flash, ring, bolt): stepped every frame until it returns false. */
type Anim = (dt: number) => boolean;

/**
 * The "cinematic" VFX module: three.quarks particle systems + a few procedural meshes on the shared overlay, in map
 * pixel space. Every element is a recipe (elements.ts) and every shape a builder here, so any element plays on any
 * shape — 10 × 5 effects from 10 recipes and 5 builders.
 */
class CinematicVfx implements VfxProvider {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(0, 1, 0, 1, -1000, 1000);
  private batch = new BatchedRenderer();
  private anims: Anim[] = [];
  /** performance.now() until which particles may still be alive — the layer stays busy until then. */
  private busyUntil = 0;
  private materials = new Map<string, THREE.MeshBasicMaterial>();
  private layer: OverlayLayer;
  private overlay: ReturnType<typeof acquireOverlay>;

  constructor(getView: () => VfxView) {
    this.scene.add(this.batch);
    this.layer = { scene: this.scene, camera: this.camera, update: (dt, view, w, h) => this.update(dt, view, w, h) };
    this.overlay = acquireOverlay(getView, this.layer);
  }

  private update(dt: number, view: VfxView, w: number, h: number): boolean {
    fitMapCamera(this.camera, view, w, h);
    this.batch.update(dt);
    this.anims = this.anims.filter(a => a(dt));
    return this.anims.length > 0 || performance.now() < this.busyUntil;
  }

  private material(tex: TexKind, blend: ParticleSpec['blend']) {
    const key = `${tex}:${blend}`;
    let m = this.materials.get(key);
    if (!m) {
      // DoubleSide: the y-down map camera mirrors the view, which would back-face-cull every quad.
      m = new THREE.MeshBasicMaterial({
        map: texture(tex), transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        blending: blend === 'add' ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      this.materials.set(key, m);
    }
    return m;
  }

  /**
   * One particle layer. `reach` = how far (px) particles should travel; `scale` multiplies count; `secs` > 0 pours
   * for that long, 0 = a single burst.
   */
  private emit(spec: ParticleSpec, shape: EmitterShape, at: VfxPoint, o: { reach: number; scale: number; secs: number; sizeScale?: number; lookAt?: VfxPoint }) {
    const speedPerLife = o.reach / spec.life[1];
    const count = Math.max(1, Math.round(spec.count * o.scale));
    const sz = o.sizeScale ?? 1;
    const ps = new ParticleSystem({
      duration: Math.max(o.secs, 0.05), looping: false, autoDestroy: true, worldSpace: true,
      startLife: new IntervalValue(spec.life[0], spec.life[1]),
      startSpeed: new IntervalValue(spec.speed[0] * speedPerLife, spec.speed[1] * speedPerLife),
      startSize: new IntervalValue(spec.size[0] * sz, spec.size[1] * sz),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QV4(1, 1, 1, 1)),
      emissionOverTime: new ConstantValue(o.secs > 0 ? count / o.secs : 0),
      emissionBursts: o.secs > 0 ? [] : [{ time: 0, count: new ConstantValue(count), cycle: 1, interval: 0.01, probability: 1 }],
      shape,
      material: this.material(spec.tex, spec.blend),
      renderMode: spec.stretch ? RenderMode.StretchedBillBoard : RenderMode.BillBoard,
      ...(spec.stretch ? { rendererEmitterSettings: { speedFactor: 0.02 * spec.stretch, lengthFactor: spec.stretch } } : {}),
    });
    ps.addBehavior(new ColorOverLife(new Gradient(spec.color.map(([hex, t]) => [qcolor(hex), t]), spec.alpha)));
    if (spec.grow !== 1) ps.addBehavior(new SizeOverLife(ramp(1, spec.grow)));
    if (spec.slow !== undefined) ps.addBehavior(new SpeedOverLife(ramp(1, spec.slow)));
    if (spec.noise) ps.addBehavior(new Noise(new ConstantValue(3), new ConstantValue(spec.noise)));
    if (spec.spin) ps.addBehavior(new RotationOverLife(new IntervalValue(-spec.spin, spec.spin)));
    ps.emitter.position.set(at.x, at.y, 0);
    if (o.lookAt) ps.emitter.lookAt(o.lookAt.x, o.lookAt.y, 0); // emitters fire along local +Z
    this.scene.add(ps.emitter);
    this.batch.addSystem(ps);
    this.busyUntil = Math.max(this.busyUntil, performance.now() + (o.secs + spec.life[1]) * 1000 + 100);
    return ps;
  }

  /** Both layers of an element, same placement. */
  private emitElement(element: VfxElement, shape: () => EmitterShape, at: VfxPoint, o: Parameters<CinematicVfx['emit']>[3]) {
    const r = ELEMENTS[element];
    const systems = [this.emit(r.main, shape(), at, o)];
    if (r.accent) systems.push(this.emit(r.accent, shape(), at, o));
    return systems;
  }

  /** A soft sprite that scales and fades — the flash at a burst's heart, or the shockwave ring. */
  private sprite(tex: TexKind, color: number, at: VfxPoint, from: number, to: number, secs: number, alpha = 1) {
    const mat = new THREE.MeshBasicMaterial({
      map: texture(tex), color, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.position.set(at.x, at.y, 1);
    this.scene.add(mesh);
    let t = 0;
    this.anims.push(dt => {
      t += dt;
      const k = Math.min(t / secs, 1);
      const eased = 1 - (1 - k) * (1 - k);
      mesh.scale.setScalar(from + (to - from) * eased);
      mat.opacity = alpha * (1 - k);
      if (k < 1) return true;
      this.scene.remove(mesh); mesh.geometry.dispose(); mat.dispose();
      return false;
    });
  }

  /** Midpoint displacement: the classic lightning path — big kinks first, finer ones nested inside them. */
  private boltPath(a: VfxPoint, b: VfxPoint, depth = 5): VfxPoint[] {
    let pts = [a, b];
    let amp = Math.hypot(b.x - a.x, b.y - a.y) * 0.18;
    for (let d = 0; d < depth; d++) {
      const next: VfxPoint[] = [pts[0]!];
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1]!, q = pts[i]!;
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const off = rand(-amp, amp);
        next.push({ x: (p.x + q.x) / 2 - ((q.y - p.y) / len) * off, y: (p.y + q.y) / 2 + ((q.x - p.x) / len) * off }, q);
      }
      pts = next;
      amp *= 0.5;
    }
    return pts;
  }

  /** A lightning arc a → b (plus a forked branch on long arcs): a hot core strip inside a wide glow, re-struck every few frames, then fading. */
  private bolt(a: VfxPoint, b: VfxPoint, secs: number, width = 1) {
    const core = new THREE.MeshBasicMaterial({ map: texture('soft'), color: 0xffffff, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const glow = core.clone(); glow.color.set(0x3d8bff);
    const geoCore = new THREE.BufferGeometry(), geoGlow = new THREE.BufferGeometry();
    const meshes = [new THREE.Mesh(geoGlow, glow), new THREE.Mesh(geoCore, core)];
    for (const m of meshes) this.scene.add(m);
    const long = Math.hypot(b.x - a.x, b.y - a.y) > CELL * 1.5;
    /** Appends one polyline as a quad strip (uv across the strip samples the soft texture's middle row: bright spine, faded edges). */
    const strip = (pos: number[], uv: number[], idx: number[], pts: VfxPoint[], w: number) => {
      const base = pos.length / 3;
      pts.forEach((p, i) => {
        const q = pts[Math.min(i + 1, pts.length - 1)]!, o = pts[Math.max(i - 1, 0)]!;
        const len = Math.hypot(q.x - o.x, q.y - o.y) || 1;
        const nx = -(q.y - o.y) / len, ny = (q.x - o.x) / len;
        const taper = w * (1 - (i / pts.length) * 0.5);
        pos.push(p.x + nx * taper, p.y + ny * taper, 0, p.x - nx * taper, p.y - ny * taper, 0);
        uv.push(0, 0.5, 1, 0.5);
        if (i < pts.length - 1) { const j = base + i * 2; idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
      });
    };
    const strike = () => {
      const main = this.boltPath(a, b);
      const paths = [main];
      if (long) {
        // A fork off a point partway along, angled away and shorter.
        const from = main[Math.floor(main.length * rand(0.3, 0.6))]!;
        const ang = Math.atan2(b.y - a.y, b.x - a.x) + rand(0.4, 0.9) * (Math.random() < 0.5 ? -1 : 1);
        const l = Math.hypot(b.x - a.x, b.y - a.y) * rand(0.2, 0.35);
        paths.push(this.boltPath(from, { x: from.x + Math.cos(ang) * l, y: from.y + Math.sin(ang) * l }, 4));
      }
      for (const [geo, w] of [[geoCore, 2.2 * width], [geoGlow, 11 * width]] as const) {
        const pos: number[] = [], uv: number[] = [], idx: number[] = [];
        paths.forEach((p, i) => strip(pos, uv, idx, p, i === 0 ? w : w * 0.6));
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
      }
    };
    strike();
    let t = 0, sinceStrike = 0;
    this.anims.push(dt => {
      t += dt; sinceStrike += dt;
      if (sinceStrike > 0.06) { sinceStrike = 0; strike(); }
      const k = Math.min(t / secs, 1);
      const flicker = 0.7 + Math.random() * 0.3;
      core.opacity = (1 - k * k) * flicker;
      glow.opacity = 0.7 * (1 - k) * flicker;
      if (k < 1) return true;
      for (const m of meshes) this.scene.remove(m);
      geoCore.dispose(); geoGlow.dispose(); core.dispose(); glow.dispose();
      return false;
    });
  }

  /** A burst on the spot: flash, element particles thrown out to `reach`, plus the element's ring/arcs. */
  private burst(element: VfxElement, at: VfxPoint, reach: number, scale: number) {
    const r = ELEMENTS[element];
    this.sprite('soft', r.flash, at, reach * 0.4, reach * 1.6, 0.28, 0.9);
    if (r.ring) this.sprite('ring', r.flash, at, reach * 0.3, reach * 2.1, 0.45, 0.85);
    if (r.bolt) {
      const arcs = Math.max(2, Math.round(5 * Math.sqrt(scale)));
      for (let i = 0; i < arcs; i++) {
        const ang = rand(0, Math.PI * 2), d = reach * rand(0.6, 1);
        this.bolt(at, { x: at.x + Math.cos(ang) * d, y: at.y + Math.sin(ang) * d }, 0.25, 0.6);
      }
    }
    // ×1.5: a sphere emitter spends part of each particle's speed on z, which the top-down view never shows.
    this.emitElement(element, () => new SphereEmitter({ radius: Math.max(2, reach * 0.08), thickness: 1 }), at, { reach: reach * 1.5, scale, secs: 0, sizeScale: Math.max(0.5, Math.sqrt(scale)) });
  }

  /** A projectile from → to (or an instant arc for lightning), then a small burst where it lands. */
  private missile(element: VfxElement, from: VfxPoint, to: VfxPoint, onLand: () => void) {
    const r = ELEMENTS[element];
    if (r.bolt) { this.bolt(from, to, 0.3); onLand(); return; }
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const secs = Math.max(0.12, dist / MISSILE_SPEED);
    // The trail: the element pouring out of a moving point, thrown only a little way so it reads as a streak — at
    // least one particle per 5 px of flight, so sparse elements still draw an unbroken line.
    const trail = [r.main, ...(r.accent ? [r.accent] : [])].map(spec =>
      this.emit(spec, new SphereEmitter({ radius: 3, thickness: 1 }), from, { reach: CELL * 0.22, scale: Math.max(0.6, dist / 5 / spec.count), secs, sizeScale: 0.6 }));
    const head = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: texture('soft'), color: r.flash, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }));
    head.scale.setScalar(CELL * 0.45);
    this.scene.add(head);
    let t = 0;
    this.anims.push(dt => {
      t += dt;
      const k = Math.min(t / secs, 1);
      const x = from.x + (to.x - from.x) * k, y = from.y + (to.y - from.y) * k;
      head.position.set(x, y, 1);
      for (const ps of trail) ps.emitter.position.set(x, y, 0);
      if (k < 1) return true;
      for (const ps of trail) ps.endEmit();
      this.scene.remove(head); head.geometry.dispose(); (head.material as THREE.Material).dispose();
      onLand();
      return false;
    });
  }

  cast(e: VfxCast): void {
    const reach = e.sizePx ?? CELL;
    switch (e.shape) {
      case 'missile':
        for (const to of e.to) this.missile(e.element, e.from, to, () => this.burst(e.element, to, CELL * 0.55, 0.45));
        break;
      case 'strike':
        for (const to of e.to) this.burst(e.element, to, CELL * 0.6, 0.5);
        break;
      case 'explosion':
        this.burst(e.element, e.from, Math.max(reach, CELL), Math.max(0.6, reach / (2 * CELL)));
        break;
      case 'cone': {
        if (!e.aim) return;
        const k = reach / CONE_REF_PX;
        // 2024 cone: as wide at its end as it is long → half-angle atan(1/2). Quarks scales each particle's angle by
        // its radial position on the base disc, so the authored angle is pushed past the edge to fill the template.
        this.emitElement(e.element, () => new ConeEmitter({ radius: CELL * 0.15, angle: Math.atan(0.5) * 1.35, thickness: 1 }), e.from, {
          reach, scale: k, secs: CONE_SECS, sizeScale: Math.min(1.6, Math.max(0.7, Math.sqrt(k))), lookAt: e.aim,
        });
        this.sprite('soft', ELEMENTS[e.element].flash, e.from, CELL * 0.4, CELL * 1.1, 0.3, 0.8);
        break;
      }
      case 'line': {
        if (!e.aim) return;
        const len = Math.hypot(e.aim.x - e.from.x, e.aim.y - e.from.y) || 1;
        const end = { x: e.from.x + ((e.aim.x - e.from.x) / len) * reach, y: e.from.y + ((e.aim.y - e.from.y) / len) * reach };
        if (ELEMENTS[e.element].bolt) { this.bolt(e.from, end, 0.45, 1.6); break; }
        this.missile(e.element, e.from, end, () => {});
        break;
      }
    }
    this.overlay.wake();
  }

  hit(element: VfxElement, at: VfxPoint): void {
    this.burst(element, at, CELL * 0.35, 0.2);
    this.overlay.wake();
  }

  dispose(): void {
    releaseOverlay(this.layer);
    this.batch.dispose?.();
    for (const m of this.materials.values()) m.dispose();
    disposeTextures();
  }
}

export function createCinematicVfx(getView: () => VfxView): VfxProvider {
  return new CinematicVfx(getView);
}
