import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { acquireOverlay, releaseOverlay, type OverlayLayer } from '../overlay.ts';
import type { DiceProvider, DieThrow, VfxView } from '../types.ts';
import { dieSolid, faceLabels, labelFor, norm, type DieSolid, type V3 } from './geometry.ts';

/** On-screen size of one world unit, CSS px — dice are ~1.2 units across. */
const UNIT_PX = 46;
const FOV = 32;
const STEP = 1 / 60;
/** Hard stop for a die that never quite settles (one balanced on another): it just ends where it is. */
const MAX_STEPS = 60 * 3.5;
const HOLD_SECS = 1.2;
const FADE_SECS = 0.5;
/** Circumradius per die, world units — the small solids drawn a bit bigger so they read the same size. */
const RADIUS: Record<DieThrow['sides'], number> = { 4: 0.85, 6: 0.72, 8: 0.75, 10: 0.72, 12: 0.72, 20: 0.75, 100: 0.72 };
/** The d20 reads as the check die; every damage die is the crimson set. */
const STYLE = {
  d20: { body: '#f1e6cf', ink: '#2a1e14' },
  other: { body: '#8b1e2a', ink: '#f3d27a' },
};

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
// `!` on array reads in this file: indices are loop-bounded by the same per-die arrays (frames, meshes, labels), and
// getContext('2d') on a fresh canvas element never returns null.

interface ThrowState {
  group: THREE.Group;
  meshes: THREE.Mesh[];
  shadows: THREE.Mesh[];
  /** Per die: frames × [x, y, z, qx, qy, qz, qw]. */
  frames: Float32Array[];
  frameCount: number;
  t: number;
  materials: THREE.Material[];
  textures: THREE.Texture[];
  geometries: THREE.BufferGeometry[];
}

/** Index of the face (d4: vertex) pointing most straight up for a body orientation. */
function upIndex(solid: DieSolid, sides: DieThrow['sides'], q: CANNON.Quaternion): number {
  const up = new CANNON.Vec3();
  const candidates: V3[] = sides === 4
    ? solid.vertices
    : solid.faces.map(f => norm(f.reduce<V3>((a, i) => [a[0] + solid.vertices[i]![0], a[1] + solid.vertices[i]![1], a[2] + solid.vertices[i]![2]], [0, 0, 0])));
  let best = 0, bestZ = -Infinity;
  candidates.forEach((v, i) => {
    q.vmult(new CANNON.Vec3(...v), up);
    if (up.z > bestZ) { bestZ = up.z; best = i; }
  });
  return best;
}

/** One face's number texture. d4 faces carry the three corner vertices' labels, each by its corner (the up corner is the roll). */
function faceTexture(labels: string[], corners: [number, number][] | null, style: { body: string; ink: string }, sides: number): THREE.CanvasTexture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d')!;
  g.fillStyle = style.body;
  g.fillRect(0, 0, S, S);
  g.fillStyle = style.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const write = (text: string, x: number, y: number, size: number, rot: number) => {
    g.save();
    g.translate(x, y); g.rotate(rot);
    g.font = `bold ${size}px Georgia, serif`;
    g.fillText(text, 0, 0);
    // 6 and 9 look alike upside down — underline them.
    if ((text === '6' || text === '9') && sides > 4) g.fillRect(-size * 0.25, size * 0.42, size * 0.5, size * 0.07);
    g.restore();
  };
  if (corners) {
    corners.forEach(([u, v], i) => {
      // Canvas y runs down, texture v up (CanvasTexture.flipY): a corner's canvas y is (1 − v).
      const x = 64 + (u * S - 64) * 0.55, y = 64 + ((1 - v) * S - 64) * 0.55;
      write(labels[i]!, x, y, 30, Math.atan2(y - 64, x - 64) + Math.PI / 2);
    });
  } else {
    const size = sides >= 20 ? 44 : sides >= 10 ? 48 : 60;
    write(labels[0]!, 64, 64, labels[0]!.length > 1 ? size * 0.8 : size, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** The die's mesh: each logical face its own material (its number), uv-projected flat onto its plane. */
function dieMesh(solid: DieSolid, sides: DieThrow['sides'], labels: string[], radius: number, st: ThrowState): THREE.Mesh {
  const style = sides === 20 ? STYLE.d20 : STYLE.other;
  const pos: number[] = [], uv: number[] = [], nrm: number[] = [];
  const geo = new THREE.BufferGeometry();
  const materials: THREE.Material[] = [];
  let start = 0;
  solid.faces.forEach((face, fi) => {
    const pts = face.map(i => solid.vertices[i]!);
    const c = pts.reduce<V3>((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length], [0, 0, 0]);
    const n = norm(c);
    // Face basis: "up" toward the first vertex for the d4's corner numbers; any stable axis otherwise.
    const u = norm([pts[0]![0] - c[0], pts[0]![1] - c[1], pts[0]![2] - c[2]]);
    const w: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const ext = Math.max(...pts.map(p => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])));
    const toUv = (p: V3): [number, number] => {
      const d: V3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
      return [0.5 + (d[0] * w[0] + d[1] * w[1] + d[2] * w[2]) / (2 * ext), 0.5 - (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (2 * ext)];
    };
    const uvs = pts.map(toUv);
    for (let i = 1; i < pts.length - 1; i++) {
      for (const k of [0, i, i + 1]) {
        pos.push(pts[k]![0] * radius, pts[k]![1] * radius, pts[k]![2] * radius);
        nrm.push(...n);
        uv.push(uvs[k]![0], uvs[k]![1]);
      }
    }
    const count = (pts.length - 2) * 3;
    geo.addGroup(start, count, fi);
    start += count;
    const tex = sides === 4
      ? faceTexture(face.map(i => labels[i]!), uvs, style, sides)
      : faceTexture([labels[fi]!], null, style, sides);
    // Opaque until the fade (update() flips it): transparent dice would depth-sort face against face.
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.38, metalness: 0.05 });
    materials.push(mat);
    st.textures.push(tex);
    st.materials.push(mat);
  });
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  st.geometries.push(geo);
  return new THREE.Mesh(geo, materials);
}

let shadowTex: THREE.Texture | null = null;
function shadowTexture() {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, '#000000aa'); grad.addColorStop(1, '#00000000');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return (shadowTex = new THREE.CanvasTexture(c));
}

/**
 * 3D dice that land on the server's numbers. Each throw is simulated to rest invisibly first (cannon-es), the face
 * that ends up on top is relabelled with the wanted value (swapping labels with the face that had it), then the
 * recorded motion is played back — so the physics is real and the result is always the server's.
 */
class Dice3d implements DiceProvider {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  private throws: ThrowState[] = [];
  private layer: OverlayLayer;
  private overlay: ReturnType<typeof acquireOverlay>;
  private w = window.innerWidth;
  private h = window.innerHeight;

  constructor(getView: () => VfxView) {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3a3a, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(-4, 6, 12);
    this.scene.add(sun);
    this.fitCamera(this.w, this.h);
    this.layer = { scene: this.scene, camera: this.camera, update: (dt, _view, w, h) => this.update(dt, w, h) };
    this.overlay = acquireOverlay(getView, this.layer);
  }

  /** Camera straight down at the table (z = 0), height chosen so one unit is UNIT_PX on screen. */
  private fitCamera(w: number, h: number) {
    this.w = w; this.h = h;
    this.camera.aspect = w / h;
    this.camera.position.set(0, 0, h / (2 * UNIT_PX * Math.tan(((FOV / 2) * Math.PI) / 180)));
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  /** Half the table's visible size, world units. */
  private get half() { return { x: this.w / UNIT_PX / 2, y: this.h / UNIT_PX / 2 }; }

  roll(dice: DieThrow[]): void {
    if (!dice.length) return;
    const st: ThrowState = { group: new THREE.Group(), meshes: [], shadows: [], frames: [], frameCount: 0, t: 0, materials: [], textures: [], geometries: [] };
    const { x: hx, y: hy } = this.half;

    // ── Simulate ──
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, 0, -45) });
    world.allowSleep = true;
    const table = new CANNON.Material(), dieMat = new CANNON.Material();
    world.addContactMaterial(new CANNON.ContactMaterial(table, dieMat, { friction: 0.35, restitution: 0.45 }));
    world.addContactMaterial(new CANNON.ContactMaterial(dieMat, dieMat, { friction: 0.2, restitution: 0.4 }));
    const wall = (normal: CANNON.Vec3, at: CANNON.Vec3) => {
      const b = new CANNON.Body({ mass: 0, material: table, shape: new CANNON.Plane() });
      b.quaternion.setFromVectors(new CANNON.Vec3(0, 0, 1), normal);
      b.position.copy(at);
      world.addBody(b);
    };
    // The floor plus walls just inside the visible middle of the screen, so the dice settle over the map's centre.
    const bx = Math.min(hx * 0.7, 9), by = Math.min(hy * 0.7, 6);
    wall(new CANNON.Vec3(0, 0, 1), new CANNON.Vec3(0, 0, 0));
    wall(new CANNON.Vec3(-1, 0, 0), new CANNON.Vec3(bx, 0, 0));
    wall(new CANNON.Vec3(1, 0, 0), new CANNON.Vec3(-bx, 0, 0));
    wall(new CANNON.Vec3(0, -1, 0), new CANNON.Vec3(0, by, 0));
    wall(new CANNON.Vec3(0, 1, 0), new CANNON.Vec3(0, -by, 0));

    const bodies = dice.map((d, i) => {
      const solid = dieSolid(d.sides);
      const r = RADIUS[d.sides];
      const shape = new CANNON.ConvexPolyhedron({
        vertices: solid.vertices.map(v => new CANNON.Vec3(v[0] * r, v[1] * r, v[2] * r)),
        faces: solid.faces,
      });
      const body = new CANNON.Body({ mass: 1, material: dieMat, shape, sleepSpeedLimit: 0.5, sleepTimeLimit: 0.25, linearDamping: 0.1, angularDamping: 0.1 });
      // Thrown in from the lower right, fanned out, tumbling.
      body.position.set(bx - 0.8 - (i % 3) * 1.2, -by + 0.8 + Math.floor(i / 3) * 1.2, rand(2, 3.5));
      body.velocity.set(rand(-16, -11), rand(7, 11), rand(-1, 2));
      body.angularVelocity.set(rand(-18, 18), rand(-18, 18), rand(-18, 18));
      body.quaternion.setFromEuler(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3));
      world.addBody(body);
      return body;
    });
    const rec = bodies.map(() => [] as number[]);
    let steps = 0;
    do {
      world.step(STEP);
      bodies.forEach((b, i) => rec[i]!.push(b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w));
      steps++;
    } while (steps < MAX_STEPS && bodies.some(b => b.sleepState !== CANNON.Body.SLEEPING));
    st.frames = rec.map(r => Float32Array.from(r));
    st.frameCount = steps;

    // ── Relabel so the top face shows the server's value, then build the meshes ──
    dice.forEach((d, i) => {
      const solid = dieSolid(d.sides);
      const labels = faceLabels(d.sides);
      const up = upIndex(solid, d.sides, bodies[i]!.quaternion);
      const want = labels.indexOf(labelFor(d.sides, d.value));
      if (want >= 0 && want !== up) [labels[up], labels[want]] = [labels[want]!, labels[up]!];
      const mesh = dieMesh(solid, d.sides, labels, RADIUS[d.sides], st);
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }));
      st.geometries.push(shadow.geometry);
      st.materials.push(shadow.material as THREE.Material);
      st.meshes.push(mesh); st.shadows.push(shadow);
      st.group.add(shadow, mesh);
    });
    this.scene.add(st.group);
    this.throws.push(st);
    this.place(st);
    this.overlay.wake();
  }

  /** Puts every die of a throw at its recorded pose for the throw's current time. */
  private place(st: ThrowState) {
    const f = Math.min(Math.floor(st.t / STEP), st.frameCount - 1);
    st.meshes.forEach((m, i) => {
      const a = st.frames[i]!, o = f * 7;
      m.position.set(a[o]!, a[o + 1]!, a[o + 2]!);
      m.quaternion.set(a[o + 3]!, a[o + 4]!, a[o + 5]!, a[o + 6]!);
      const s = st.shadows[i]!;
      const lift = Math.max(0, a[o + 2]!);
      s.position.set(a[o]! + lift * 0.25, a[o + 1]! - lift * 0.25, 0.01);
      s.scale.setScalar(1.9 + lift * 0.4);
    });
  }

  private update(dt: number, w: number, h: number): boolean {
    if (w !== this.w || h !== this.h) this.fitCamera(w, h);
    this.throws = this.throws.filter(st => {
      st.t += dt;
      this.place(st);
      const rollSecs = st.frameCount * STEP;
      const fade = (st.t - rollSecs - HOLD_SECS) / FADE_SECS;
      if (fade > 0) for (const m of st.materials) {
        if (!m.transparent) { m.transparent = true; m.needsUpdate = true; }
        m.opacity = Math.max(0, 1 - fade);
      }
      if (fade < 1) return true;
      this.scene.remove(st.group);
      for (const x of st.geometries) x.dispose();
      for (const x of st.materials) x.dispose();
      for (const x of st.textures) x.dispose();
      return false;
    });
    return this.throws.length > 0;
  }

  dispose(): void {
    for (const st of this.throws) { st.t = Infinity; }
    this.update(0, this.w, this.h);
    releaseOverlay(this.layer);
  }
}

export function createDice3d(getView: () => VfxView): DiceProvider {
  return new Dice3d(getView);
}
