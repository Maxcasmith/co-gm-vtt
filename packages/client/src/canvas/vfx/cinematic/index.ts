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
import { ELEMENTS, HEAL, type ParticleSpec } from './elements.ts';
import { disposeTextures, texture, type TexKind } from './textures.ts';

/** Projectile speed, map px/s — fast enough to read as a bolt, slow enough to see it travel. */
const MISSILE_SPEED = 14 * CELL;
/** How long a cone keeps pouring out. */
const CONE_SECS = 0.5;
/** Burning Hands' 15 ft — the cone size the recipes' counts are tuned for. */
const CONE_REF_PX = 3 * CELL;

/** Choreographies per shape — one is picked per cast so repeats stay fresh; the element (colour, texture, motion) never changes. */
const VARIANTS = 5;

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
/** A path's point at 0..1: here the straight run a → b. */
const straight = (a: VfxPoint, b: VfxPoint) => (k: number): VfxPoint => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
/** a → b's length and its unit direction / left-hand normal. */
const axis = (a: VfxPoint, b: VfxPoint) => {
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
  return { d, ux, uy, nx: -uy, ny: ux };
};
const pathLength = (path: (k: number) => VfxPoint) => {
  let len = 0, p = path(0);
  for (let i = 1; i <= 16; i++) { const q = path(i / 16); len += Math.hypot(q.x - p.x, q.y - p.y); p = q; }
  return len;
};
// `!` on array reads in this file: every index is bounded by the array it reads (a path's own length).
const qcolor = (hex: number) => new QV3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
/** A 0..1 bezier ramp from `a` to `b`. */
const ramp = (a: number, b: number) => new PiecewiseBezier([[new Bezier(a, a + (b - a) / 3, a + (2 * (b - a)) / 3, b), 0]]);

/** A short-lived non-particle visual (flash, ring, bolt): stepped every frame until it returns false. */
type Anim = (dt: number) => boolean;

/**
 * The "cinematic" VFX module: three.quarks particle systems + a few procedural meshes on the shared overlay, in map
 * pixel space. Every element is a recipe (elements.ts) and every shape a set of VARIANTS builders here, so any element
 * plays on any shape in any variant — 10 × 5 × 5 effects from 10 recipes and 25 builders.
 */
class CinematicVfx implements VfxProvider {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(0, 1, 0, 1, -1000, 1000);
  private batch = new BatchedRenderer();
  private anims: Anim[] = [];
  /** performance.now() until which particles may still be alive — the layer stays busy until then. */
  private busyUntil = 0;
  private materials = new Map<string, THREE.MeshBasicMaterial>();
  /** The variant each shape played last, so the next cast of it differs. */
  private lastVariant: Partial<Record<VfxCast['shape'], number>> = {};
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
    // Swapped out first: an anim that spawns others (a missile landing, a delayed burst) pushes them onto the fresh list.
    const running = this.anims;
    this.anims = [];
    this.anims.push(...running.filter(a => a(dt)));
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
   * for that long, 0 = a single burst. `inward` flies them back toward the emitter's centre instead (a gathering).
   * `fill` sets the speed so the average particle (its mean speed, mean life and drag) dies at `reach` whatever the
   * element's own pace — a cone must reach its template's edge even for slow, draggy cold.
   */
  private emit(spec: ParticleSpec, shape: EmitterShape, at: VfxPoint, o: { reach: number; scale: number; secs: number; sizeScale?: number; lookAt?: VfxPoint; inward?: boolean; fill?: boolean }) {
    const meanLife = (spec.life[0] + spec.life[1]) / 2, meanSpeed = (spec.speed[0] + spec.speed[1]) / 2, drag = (1 + (spec.slow ?? 1)) / 2;
    // ×1.3 on fill: a cone emitter's spread spends part of each particle's speed on z, which the top-down view never shows.
    const speedPerLife = (o.inward ? -o.reach : o.reach) / (o.fill ? (meanSpeed * meanLife * drag) / 1.3 : spec.life[1]);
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

  /**
   * A lightning arc through `via` (two points = straight; more bend it), plus a forked branch on long arcs: a hot core
   * strip inside a wide glow, re-struck every few frames, then fading.
   */
  private bolt(via: VfxPoint[], secs: number, width = 1) {
    const a = via[0]!, b = via[via.length - 1]!;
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
      const main = via.slice(1).flatMap((q, i) => this.boltPath(via[i]!, q).slice(i ? 1 : 0));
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

  /** Runs `fn` after `secs` (now, for 0) — staggers the beats of a variant. */
  private after(secs: number, fn: () => void) {
    if (secs <= 0) { fn(); return; }
    let t = 0;
    this.anims.push(dt => { t += dt; if (t < secs) return true; fn(); return false; });
  }

  /** The element's particles thrown out from a point to `reach` — a burst with no flash. */
  private puff(element: VfxElement, at: VfxPoint, reach: number, scale: number) {
    // ×1.5: a sphere emitter spends part of each particle's speed on z, which the top-down view never shows.
    this.emitElement(element, () => new SphereEmitter({ radius: Math.max(2, reach * 0.08), thickness: 1 }), at, { reach: reach * 1.5, scale, secs: 0, sizeScale: Math.max(0.5, Math.sqrt(scale)) });
  }

  /** The element's particles drawn in from a ring of `reach` to the point — a gathering before a release. */
  private implode(element: VfxElement, at: VfxPoint, reach: number, scale: number) {
    this.emitElement(element, () => new SphereEmitter({ radius: reach, thickness: 0.15 }), at, { reach, scale, secs: 0.15, sizeScale: Math.max(0.5, Math.sqrt(scale)), inward: true });
    this.sprite('soft', ELEMENTS[element].flash, at, reach * 1.4, reach * 0.3, 0.3, 0.6);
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
        this.bolt([at, { x: at.x + Math.cos(ang) * d, y: at.y + Math.sin(ang) * d }], 0.25, 0.6);
      }
    }
    this.puff(element, at, reach, scale);
  }

  /**
   * Something flying along `path` (0..1 → point) for `secs`: a glowing head with the element streaming off it — or,
   * for lightning, an instant arc through `arcPts` points of the path. `onLand` runs as it arrives.
   */
  private travel(element: VfxElement, path: (k: number) => VfxPoint, o: { secs: number; head?: number; width?: number; arcPts?: number }, onLand?: () => void) {
    const r = ELEMENTS[element];
    if (r.bolt) {
      const n = o.arcPts ?? 2;
      this.bolt(Array.from({ length: n }, (_, i) => path(i / (n - 1))), 0.3, o.width ?? 1);
      onLand?.();
      return;
    }
    const dist = pathLength(path);
    const from = path(0);
    // The trail: the element pouring out of a moving point, thrown only a little way so it reads as a streak — at
    // least one particle per 5 px of flight, so sparse elements still draw an unbroken line.
    const trail = [r.main, ...(r.accent ? [r.accent] : [])].map(spec =>
      this.emit(spec, new SphereEmitter({ radius: 3, thickness: 1 }), from, { reach: CELL * 0.22, scale: Math.max(0.6, dist / 5 / spec.count), secs: o.secs, sizeScale: 0.6 * (o.head ?? 1) }));
    const head = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: texture('soft'), color: r.flash, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }));
    head.scale.setScalar(CELL * 0.45 * (o.head ?? 1));
    head.position.set(from.x, from.y, 1);
    this.scene.add(head);
    let t = 0;
    this.anims.push(dt => {
      t += dt;
      const k = Math.min(t / o.secs, 1);
      const p = path(k);
      head.position.set(p.x, p.y, 1);
      for (const ps of trail) ps.emitter.position.set(p.x, p.y, 0);
      if (k < 1) return true;
      for (const ps of trail) ps.endEmit();
      this.scene.remove(head); head.geometry.dispose(); (head.material as THREE.Material).dispose();
      onLand?.();
      return false;
    });
  }

  /** Two strands wound round a → b, meeting at both ends (sin envelope) — a helix seen from above. */
  private helix(element: VfxElement, a: VfxPoint, b: VfxPoint, secs: number, onLand?: () => void) {
    const { nx, ny } = axis(a, b);
    const line = straight(a, b);
    for (const side of [1, -1]) {
      this.travel(element, k => {
        const p = line(k), off = side * Math.sin(k * Math.PI * 3) * Math.sin(k * Math.PI) * CELL * 0.45;
        return { x: p.x + nx * off, y: p.y + ny * off };
      }, { secs, head: 0.7, width: 0.7, arcPts: 9 }, side === 1 ? onLand : undefined);
    }
  }

  /** Gathers at `from`, then fires fast and heavy at `to`. */
  private charged(element: VfxElement, from: VfxPoint, to: VfxPoint, onLand?: () => void) {
    this.implode(element, from, CELL * 0.9, 0.25);
    const secs = Math.max(0.08, axis(from, to).d / (MISSILE_SPEED * 1.7));
    this.after(0.3, () => this.travel(element, straight(from, to), { secs, head: 1.3, width: 1.6 }, onLand));
  }

  /** The variant to play: random, but never the one this shape just played. */
  private variant(shape: VfxCast['shape']): number {
    const prev = this.lastVariant[shape];
    let v = Math.floor(Math.random() * (prev === undefined ? VARIANTS : VARIANTS - 1));
    if (prev !== undefined && v >= prev) v++;
    this.lastVariant[shape] = v;
    return v;
  }

  /** Comet · volley · lob · helix · charged shot — each lands in a burst on the target. */
  private missile(element: VfxElement, from: VfxPoint, to: VfxPoint, v: number) {
    const { d, nx, ny } = axis(from, to);
    const secs = Math.max(0.12, d / MISSILE_SPEED);
    const land = (reach: number, scale: number) => () => this.burst(element, to, reach, scale);
    switch (v) {
      case 0: this.travel(element, straight(from, to), { secs }, land(CELL * 0.55, 0.45)); break;
      case 1:
        // Three smaller shots from beside the caster, converging on the target one after another.
        for (let i = 0; i < 3; i++) {
          const off = (i - 1) * CELL * 0.6;
          const start = { x: from.x + nx * off, y: from.y + ny * off };
          this.after(i * 0.12, () => this.travel(element, straight(start, to), { secs, head: 0.6, width: 0.6 }, land(CELL * 0.35, 0.22)));
        }
        break;
      case 2: {
        // A lob: bowed out to one side, a touch slower, landing heavier.
        const bow = d * 0.3 * (Math.random() < 0.5 ? -1 : 1);
        const c = { x: (from.x + to.x) / 2 + nx * bow, y: (from.y + to.y) / 2 + ny * bow };
        const path = (k: number) => ({
          x: (1 - k) * (1 - k) * from.x + 2 * (1 - k) * k * c.x + k * k * to.x,
          y: (1 - k) * (1 - k) * from.y + 2 * (1 - k) * k * c.y + k * k * to.y,
        });
        this.travel(element, path, { secs: secs * 1.25, arcPts: 6 }, land(CELL * 0.7, 0.55));
        break;
      }
      case 3: this.helix(element, from, to, secs * 1.15, land(CELL * 0.55, 0.45)); break;
      default:
        this.charged(element, from, to, () => {
          this.burst(element, to, CELL * 0.75, 0.6);
          this.sprite('ring', ELEMENTS[element].flash, to, CELL * 0.3, CELL * 1.8, 0.4, 0.8);
        });
    }
  }

  /** Bloom · pincer · implosion · triple pop · shockwave — on the target, no projectile from the caster. */
  private strike(element: VfxElement, at: VfxPoint, v: number) {
    const flash = ELEMENTS[element].flash;
    switch (v) {
      case 0: this.burst(element, at, CELL * 0.6, 0.5); break;
      case 1:
      {
        // A pincer: three short streaks closing on the target from around it, then a burst.
        const spin = rand(0, Math.PI * 2);
        for (let i = 0; i < 3; i++) {
          const ang = spin + (i * Math.PI * 2) / 3;
          const start = { x: at.x + Math.cos(ang) * CELL * 1.1, y: at.y + Math.sin(ang) * CELL * 1.1 };
          this.travel(element, straight(start, at), { secs: 0.2, head: 0.5, width: 0.6 }, i === 0 ? () => this.burst(element, at, CELL * 0.5, 0.35) : undefined);
        }
        break;
      }
      case 2:
        this.implode(element, at, CELL * 0.9, 0.4);
        this.after(0.3, () => this.burst(element, at, CELL * 0.4, 0.25));
        break;
      case 3:
        for (let i = 0; i < 3; i++) {
          const p = { x: at.x + rand(-0.35, 0.35) * CELL, y: at.y + rand(-0.35, 0.35) * CELL };
          this.after(i * 0.09, () => this.burst(element, p, CELL * 0.35, 0.22));
        }
        break;
      default:
        this.sprite('soft', flash, at, CELL * 0.3, CELL * 0.9, 0.25, 0.9);
        for (let i = 0; i < 2; i++) this.after(i * 0.12, () => this.sprite('ring', flash, at, CELL * 0.3, CELL * 1.7, 0.45, 0.85));
        this.puff(element, at, CELL * 0.5, 0.3);
    }
  }

  /** Blast · implode-then-blast · ripples · cluster · spiral bloom — centred on `at`, filling `reach`. */
  private explosion(element: VfxElement, at: VfxPoint, reach: number, v: number) {
    const R = Math.max(reach, CELL), s = Math.max(0.6, reach / (2 * CELL));
    switch (v) {
      case 0: this.burst(element, at, R, s); break;
      case 1:
        this.implode(element, at, R * 0.7, s * 0.4);
        this.after(0.35, () => this.burst(element, at, R, s));
        break;
      case 2:
        // Rolling waves, each reaching further.
        for (let i = 1; i <= 3; i++) this.after((i - 1) * 0.13, () => this.burst(element, at, (R * i) / 3, s * 0.45));
        break;
      case 3: {
        // A bombardment of smaller bursts scattered over the area.
        const n = Math.round(4 + 3 * Math.sqrt(s));
        for (let i = 0; i < n; i++) {
          const ang = rand(0, Math.PI * 2), d = R * 0.7 * Math.sqrt(Math.random());
          const p = { x: at.x + Math.cos(ang) * d, y: at.y + Math.sin(ang) * d };
          this.after(rand(0, 0.4), () => this.burst(element, p, R * 0.4, s * 0.25));
        }
        break;
      }
      default: {
        // Three arms spiralling out from the centre, then the area fills.
        this.sprite('soft', ELEMENTS[element].flash, at, R * 0.2, R * 0.8, 0.3, 0.8);
        const spin = rand(0, Math.PI * 2), dir = Math.random() < 0.5 ? -1 : 1;
        for (let j = 0; j < 3; j++) {
          const a0 = spin + (j * Math.PI * 2) / 3;
          this.travel(element, k => ({ x: at.x + R * 0.9 * k * Math.cos(a0 + dir * k * Math.PI * 1.6), y: at.y + R * 0.9 * k * Math.sin(a0 + dir * k * Math.PI * 1.6) }), { secs: 0.45, head: 0.6, width: 0.7, arcPts: 7 });
        }
        this.after(0.45, () => {
          this.puff(element, at, R, s * 0.3);
          this.sprite('ring', ELEMENTS[element].flash, at, R * 0.3, R * 2, 0.45, 0.7);
        });
      }
    }
  }

  /** Gush · pulses · sweep · fan · wavefront — from the apex `from` toward `aim`, `reach` long. */
  private cone(element: VfxElement, from: VfxPoint, aim: VfxPoint, reach: number, v: number) {
    const k = reach / CONE_REF_PX;
    const sizeScale = Math.min(1.6, Math.max(0.7, Math.sqrt(k)));
    // 2024 cone: as wide at its end as it is long → half-angle atan(1/2).
    const half = Math.atan(0.5), a0 = Math.atan2(aim.y - from.y, aim.x - from.x);
    const toward = (ang: number, d: number) => ({ x: from.x + Math.cos(a0 + ang) * d, y: from.y + Math.sin(a0 + ang) * d });
    const pour = (angle: number, lookAt: VfxPoint, scale: number, secs: number) =>
      this.emitElement(element, () => new ConeEmitter({ radius: CELL * 0.15, angle, thickness: 1 }), from, { reach, scale, secs, sizeScale, lookAt, fill: true });
    this.sprite('soft', ELEMENTS[element].flash, from, CELL * 0.4, CELL * 1.1, 0.3, 0.8);
    switch (v) {
      // Quarks scales each particle's angle by its radial position on the base disc, so the authored angle is pushed
      // past the edge (×1.35) to fill the template.
      case 0: pour(half * 1.35, aim, k, CONE_SECS); break;
      case 1:
        for (let i = 0; i < 3; i++) this.after(i * 0.16, () => pour(half * 1.35, aim, k * 0.45, 0));
        break;
      case 2: {
        // A narrow jet swept from one edge of the cone to the other.
        const secs = CONE_SECS * 1.2, dir = Math.random() < 0.5 ? -1 : 1;
        const systems = pour(half * 0.35, toward(-dir * half, reach), k, secs);
        let t = 0;
        this.anims.push(dt => {
          t += dt;
          const f = Math.min(t / secs, 1);
          const p = toward(dir * half * (2 * f - 1), reach);
          for (const ps of systems) ps.emitter.lookAt(p.x, p.y, 0);
          return f < 1;
        });
        break;
      }
      case 3:
        // A fan: streaks thrown from the apex to points spread across the cone's far edge, landing in small puffs.
        for (let i = 0; i < 5; i++) {
          const end = toward(-half * 0.9 + (half * 1.8 * i) / 4, reach * rand(0.85, 1));
          this.after(rand(0, 0.12), () => this.travel(element, straight(from, end), { secs: Math.max(0.12, reach / MISSILE_SPEED) * 1.3, head: 0.5, width: 0.6 },
            () => this.puff(element, end, CELL * 0.35, k * 0.08)));
        }
        break;
      default:
        // A wavefront: arcs of small puffs rolling out across the cone's width at each distance.
        for (let i = 1; i <= 5; i++) {
          const d = (reach * i) / 5, n = Math.max(2, Math.round(d / (CELL * 0.45)));
          this.after((i - 1) * 0.08, () => {
            for (let j = 0; j < n; j++) this.puff(element, toward(-half + (2 * half * j) / (n - 1), d), CELL * 0.35, k * 0.07);
          });
        }
    }
  }

  /** Stream · flare · fuse · helix · lance — from `from` to `end`. */
  private line(element: VfxElement, from: VfxPoint, end: VfxPoint, v: number) {
    const { d } = axis(from, end);
    const n = Math.max(2, Math.round(d / (CELL * 0.5)));
    const along = straight(from, end);
    switch (v) {
      case 0: this.travel(element, along, { secs: Math.max(0.12, d / MISSILE_SPEED), width: 1.6 }); break;
      case 1:
        // The whole line flares at once.
        for (let i = 0; i < n; i++) {
          const p = along(i / (n - 1));
          this.puff(element, p, CELL * 0.35, 0.1);
          this.sprite('soft', ELEMENTS[element].flash, p, CELL * 0.3, CELL * 0.9, 0.3, 0.7);
        }
        if (ELEMENTS[element].bolt) this.bolt([from, end], 0.35, 1.2);
        break;
      case 2:
        // A fuse: bursts racing from the caster to the end.
        for (let i = 0; i < n; i++) this.after((0.35 * i) / (n - 1), () => this.burst(element, along(i / (n - 1)), CELL * 0.3, 0.15));
        break;
      case 3: this.helix(element, from, end, Math.max(0.15, (d / MISSILE_SPEED) * 1.15)); break;
      default: this.charged(element, from, end, () => this.burst(element, end, CELL * 0.6, 0.45));
    }
  }

  cast(e: VfxCast): void {
    const v = this.variant(e.shape);
    switch (e.shape) {
      case 'missile': for (const to of e.to) this.missile(e.element, e.from, to, v); break;
      case 'strike': for (const to of e.to) this.strike(e.element, to, v); break;
      case 'explosion': this.explosion(e.element, e.from, e.sizePx ?? CELL, v); break;
      case 'cone': if (e.aim) this.cone(e.element, e.from, e.aim, e.sizePx ?? CELL, v); break;
      case 'line': {
        if (!e.aim) return;
        const reach = e.sizePx ?? CELL;
        const { ux, uy } = axis(e.from, e.aim);
        this.line(e.element, e.from, { x: e.from.x + ux * reach, y: e.from.y + uy * reach }, v);
        break;
      }
    }
    this.overlay.wake();
  }

  hit(element: VfxElement, at: VfxPoint): void {
    this.burst(element, at, CELL * 0.35, 0.2);
    this.overlay.wake();
  }

  heal(at: VfxPoint): void {
    this.sprite('soft', HEAL.flash, at, CELL * 0.4, CELL * 1.2, 0.5, 0.6);
    this.sprite('ring', HEAL.flash, at, CELL * 0.3, CELL * 1.4, 0.6, 0.5);
    // A narrow cone aimed up the screen (-y), its base disc spread across the token: motes pour upward off it.
    const up = { x: at.x, y: at.y - CELL };
    for (const spec of [HEAL.main, HEAL.accent!]) {
      this.emit(spec, new ConeEmitter({ radius: CELL * 0.35, angle: 0.25, thickness: 1 }), at, { reach: CELL * 0.9, scale: 1, secs: 0.4, lookAt: up });
    }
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
