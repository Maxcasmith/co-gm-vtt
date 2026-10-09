import * as THREE from 'three';
import type { VfxView } from './types.ts';

/** One thing the overlay draws: its own scene + camera, ticked every frame until `update` returns false. */
export interface OverlayLayer {
  scene: THREE.Scene;
  camera: THREE.Camera;
  /** Advance by dt seconds; false = nothing left to draw this frame (the layer stays registered, just idle). */
  update(dt: number, view: VfxView, width: number, height: number): boolean;
}

/**
 * The one transparent WebGL canvas both lazy modules (cinematic effects, 3D dice) draw through — shared so turning both
 * on still means one GL context and one copy of three. Fixed over the viewport, never takes pointer events, and runs
 * its rAF loop only while some layer reports work: an idle map costs nothing.
 */
class Overlay {
  private renderer: THREE.WebGLRenderer;
  private layers = new Set<OverlayLayer>();
  private raf: number | null = null;
  private last = 0;
  private getView: () => VfxView;

  constructor(getView: () => VfxView) {
    this.getView = getView;
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0, 0);
    this.renderer.autoClear = false;
    this.renderer.domElement.className = 'vfx-overlay';
    document.body.appendChild(this.renderer.domElement);
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  private resize = () => { this.renderer.setSize(window.innerWidth, window.innerHeight, false); }; // false: .vfx-overlay CSS sizes the element

  add(layer: OverlayLayer) { this.layers.add(layer); }
  remove(layer: OverlayLayer) { this.layers.delete(layer); }
  get size() { return this.layers.size; }

  /** Call after queueing work on a layer — starts the loop if it was idle. */
  wake() {
    if (this.raf !== null) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    // Clamp: a backgrounded tab resumes with a huge dt that would teleport every particle.
    const dt = Math.min((now - this.last) / 1000, 1 / 20);
    this.last = now;
    const view = this.getView();
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.clear();
    let busy = false;
    for (const layer of this.layers) {
      if (!layer.update(dt, view, w, h)) continue;
      busy = true;
      this.renderer.render(layer.scene, layer.camera);
    }
    this.raf = busy ? requestAnimationFrame(this.tick) : null;
  };

  dispose() {
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

let shared: Overlay | null = null;

/** The shared overlay, created on first use. Pair every acquire with a release; the last release tears it down. */
export function acquireOverlay(getView: () => VfxView, layer: OverlayLayer): Overlay {
  shared ??= new Overlay(getView);
  shared.add(layer);
  return shared;
}

export function releaseOverlay(layer: OverlayLayer) {
  if (!shared) return;
  shared.remove(layer);
  if (shared.size === 0) { shared.dispose(); shared = null; }
}

/** Orthographic camera in map pixels (zoom 1, y down): the visible map rect for this view — pan/zoom live here, not on the scene. */
export function fitMapCamera(camera: THREE.OrthographicCamera, view: VfxView, w: number, h: number) {
  camera.left = -view.panX / view.zoom;
  camera.right = (w - view.panX) / view.zoom;
  camera.top = -view.panY / view.zoom;
  camera.bottom = (h - view.panY) / view.zoom;
  camera.updateProjectionMatrix();
}
