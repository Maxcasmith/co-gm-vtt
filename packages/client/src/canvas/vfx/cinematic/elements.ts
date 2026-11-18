import type { VfxElement } from 'shared';
import type { TexKind } from './textures.ts';

/** One particle layer of an element. Sizes are map px at zoom 1; speeds are relative, so one recipe fits every shape. */
export interface ParticleSpec {
  tex: TexKind;
  /** 'add' glows (fire, light, energy); 'normal' reads as matter (smoke, gas, droplets) and can darken the map. */
  blend: 'add' | 'normal';
  /** Colour over life: [hex, 0..1]. */
  color: [number, number][];
  /** Alpha over life: [alpha, 0..1]. */
  alpha: [number, number][];
  /** Lifetime range, seconds. */
  life: [number, number];
  size: [number, number];
  /** Size multiplier reached at end of life. */
  grow: number;
  /** Speed as a fraction of the shape's reach per lifetime — 1 = a particle just reaches the edge of the area as it dies. */
  speed: [number, number];
  /** Particles per emission at shape scale 1. */
  count: number;
  /** Stretched along velocity (rays, streaks): the length factor. */
  stretch?: number;
  /** Wobble amplitude, px — the licking of a flame, the drift of gas (quarks Noise offsets position by up to this). */
  noise?: number;
  /** Random spin, rad/s either way. */
  spin?: number;
  /** Fraction of the start speed left at end of life (drag). Default 1. */
  slow?: number;
}

export interface ElementRecipe {
  /** The flash at the centre of a burst / on a hit token. */
  flash: number;
  main: ParticleSpec;
  accent?: ParticleSpec;
  /** An expanding shockwave ring on bursts (thunder, force, psychic). */
  ring?: boolean;
  /** Arcs of lightning instead of a projectile, and around bursts. */
  bolt?: boolean;
}

/** Healing — not a damage element, so not in ELEMENTS: green sparks and soft motes rising off the healed token. */
export const HEAL: ElementRecipe = {
  flash: 0x7dff9a,
  main: {
    tex: 'spark', blend: 'add',
    color: [[0xeaffef, 0], [0x7dff9a, 0.4], [0x22b04a, 1]],
    alpha: [[0, 0], [1, 0.15], [0, 1]],
    life: [0.6, 1], size: [3, 6], grow: 0.8, speed: [0.7, 1.1], count: 40, noise: 6, slow: 0.4,
  },
  accent: {
    tex: 'soft', blend: 'add',
    color: [[0xc8ffd4, 0], [0x32cd32, 0.5], [0x0d5a22, 1]],
    alpha: [[0, 0], [0.5, 0.2], [0, 1]],
    life: [0.5, 0.8], size: [12, 20], grow: 1.4, speed: [0.4, 0.7], count: 14, noise: 4, slow: 0.5,
  },
};

// One clearly separated hue per element (see the VFX section of packages/api/storage/spells/CLAUDE-README.md).
export const ELEMENTS: Record<VfxElement, ElementRecipe> = {
  fire: {
    flash: 0xff8a2a,
    main: {
      tex: 'flame', blend: 'add',
      color: [[0xffc260, 0], [0xff9a30, 0.2], [0xff6a1a, 0.45], [0xb02a08, 0.75], [0x300600, 1]],
      alpha: [[0.4, 0], [0.45, 0.3], [0, 1]],
      life: [0.35, 0.55], size: [20, 36], grow: 2.4, speed: [0.95, 1.3], count: 320, noise: 12, spin: 2,
    },
    accent: {
      tex: 'spark', blend: 'add',
      color: [[0xffe6a0, 0], [0xff7a1a, 0.6], [0x801000, 1]],
      alpha: [[1, 0], [0, 1]],
      life: [0.5, 0.9], size: [2, 4], grow: 0.6, speed: [0.9, 1.4], count: 30, noise: 18, slow: 0.4,
    },
  },
  cold: {
    flash: 0xbff4ff,
    main: {
      tex: 'soft', blend: 'add',
      color: [[0xffffff, 0], [0xbff4ff, 0.3], [0x7fe8ff, 0.6], [0x1a4f80, 1]],
      alpha: [[0.6, 0], [0.35, 0.5], [0, 1]],
      life: [0.45, 0.7], size: [18, 32], grow: 1.8, speed: [0.6, 1], count: 90, noise: 6, slow: 0.5,
    },
    accent: {
      tex: 'shard', blend: 'normal',
      color: [[0xffffff, 0], [0xc8f6ff, 0.5], [0x7fe8ff, 1]],
      alpha: [[1, 0], [1, 0.7], [0, 1]],
      life: [0.4, 0.7], size: [7, 13], grow: 0.8, speed: [0.8, 1.1], count: 36, spin: 6, slow: 0.2,
    },
  },
  lightning: {
    flash: 0xcfe0ff,
    bolt: true,
    main: {
      tex: 'spark', blend: 'add',
      color: [[0xffffff, 0], [0x9cc4ff, 0.4], [0x3d8bff, 1]],
      alpha: [[1, 0], [0, 1]],
      life: [0.12, 0.3], size: [3, 6], grow: 0.5, speed: [0.8, 1.6], count: 60, stretch: 3, slow: 0.3,
    },
    accent: {
      tex: 'soft', blend: 'add',
      color: [[0xdfeaff, 0], [0x3d8bff, 1]],
      alpha: [[0.7, 0], [0, 1]],
      life: [0.1, 0.2], size: [24, 40], grow: 1.4, speed: [0, 0.2], count: 8,
    },
  },
  radiant: {
    flash: 0xfff1b0,
    main: {
      tex: 'streak', blend: 'add',
      color: [[0xffffff, 0], [0xfff1a8, 0.3], [0xffd84a, 0.7], [0xff9d00, 1]],
      alpha: [[1, 0], [0.8, 0.4], [0, 1]],
      life: [0.3, 0.5], size: [6, 11], grow: 1, speed: [0.8, 1.1], count: 110, stretch: 4, slow: 0.3,
    },
    accent: {
      tex: 'spark', blend: 'add',
      color: [[0xfffbe6, 0], [0xffd84a, 1]],
      alpha: [[0, 0], [1, 0.2], [0, 1]],
      life: [0.6, 1.1], size: [3, 6], grow: 1, speed: [0.2, 0.5], count: 30, noise: 6,
    },
  },
  poison: {
    flash: 0x8fe070,
    main: {
      tex: 'smoke', blend: 'normal',
      color: [[0xa8e890, 0], [0x4caf50, 0.4], [0x2d6b2f, 1]],
      alpha: [[0, 0], [0.55, 0.2], [0.35, 0.6], [0, 1]],
      life: [0.7, 1.1], size: [20, 34], grow: 2, speed: [0.5, 0.9], count: 50, noise: 8, spin: 0.8, slow: 0.3,
    },
    accent: {
      tex: 'spark', blend: 'add',
      color: [[0xd8ffb0, 0], [0x7cd650, 1]],
      alpha: [[1, 0], [0, 1]],
      life: [0.4, 0.8], size: [3, 5], grow: 1, speed: [0.5, 1], count: 20, noise: 10,
    },
  },
  necrotic: {
    flash: 0x7a3fb0,
    main: {
      tex: 'smoke', blend: 'normal',
      color: [[0x8a5cb8, 0], [0x5b2a86, 0.3], [0x2a0f45, 0.7], [0x0a0012, 1]],
      alpha: [[0, 0], [0.7, 0.2], [0.5, 0.6], [0, 1]],
      life: [0.6, 1], size: [18, 30], grow: 1.6, speed: [0.5, 0.9], count: 60, noise: 12, spin: 1.5, slow: 0.3,
    },
    accent: {
      tex: 'spark', blend: 'add',
      color: [[0xd9b3ff, 0], [0x8c4fd0, 0.5], [0x3a1060, 1]],
      alpha: [[1, 0], [0, 1]],
      life: [0.4, 0.8], size: [3, 6], grow: 1, speed: [0.7, 1.2], count: 30, stretch: 2, noise: 16,
    },
  },
  thunder: {
    flash: 0xe6eeff,
    ring: true,
    main: {
      tex: 'smoke', blend: 'normal',
      color: [[0xd5deec, 0], [0x9fb4d9, 0.4], [0x5a6a85, 1]],
      alpha: [[0.6, 0], [0.3, 0.5], [0, 1]],
      life: [0.5, 0.8], size: [16, 28], grow: 2, speed: [0.8, 1.1], count: 60, slow: 0.15,
    },
    accent: {
      tex: 'streak', blend: 'add',
      color: [[0xffffff, 0], [0x9fb4d9, 1]],
      alpha: [[0.9, 0], [0, 1]],
      life: [0.15, 0.3], size: [4, 7], grow: 1, speed: [1, 1.3], count: 30, stretch: 4,
    },
  },
  force: {
    flash: 0xb4acff,
    ring: true,
    main: {
      tex: 'shard', blend: 'add',
      color: [[0xffffff, 0], [0xb4acff, 0.3], [0x6a5cff, 0.7], [0x2a1f9e, 1]],
      alpha: [[1, 0], [0.8, 0.5], [0, 1]],
      life: [0.3, 0.5], size: [6, 11], grow: 0.7, speed: [0.85, 1.05], count: 40, spin: 4, slow: 0.4,
    },
    accent: {
      tex: 'soft', blend: 'add',
      color: [[0xe8e4ff, 0], [0x6a5cff, 1]],
      alpha: [[0.5, 0], [0, 1]],
      life: [0.25, 0.4], size: [20, 34], grow: 1.5, speed: [0.3, 0.6], count: 16,
    },
  },
  acid: {
    flash: 0xd4ff3a,
    main: {
      tex: 'spark', blend: 'add',
      color: [[0xf6ffb0, 0], [0xd4ff3a, 0.4], [0x7fa000, 1]],
      alpha: [[1, 0], [0.9, 0.6], [0, 1]],
      life: [0.35, 0.6], size: [5, 9], grow: 0.7, speed: [0.8, 1.1], count: 60, stretch: 1.5, slow: 0.1,
    },
    accent: {
      tex: 'smoke', blend: 'normal',
      color: [[0xe8ff9a, 0], [0x9ab82a, 1]],
      alpha: [[0, 0], [0.45, 0.3], [0, 1]],
      life: [0.6, 1], size: [14, 24], grow: 1.6, speed: [0.2, 0.5], count: 24, noise: 10,
    },
  },
  psychic: {
    flash: 0xff3fd2,
    ring: true,
    main: {
      tex: 'shard', blend: 'add',
      color: [[0xffe0f8, 0], [0xff7ae3, 0.3], [0xff3fd2, 0.6], [0x6a0a5a, 1]],
      alpha: [[1, 0], [0.7, 0.5], [0, 1]],
      life: [0.35, 0.6], size: [6, 12], grow: 1, speed: [0.7, 1.05], count: 40, spin: 8, noise: 12,
    },
    accent: {
      tex: 'soft', blend: 'add',
      color: [[0xffb3ef, 0], [0xb02a9a, 1]],
      alpha: [[0.5, 0], [0, 1]],
      life: [0.4, 0.6], size: [20, 36], grow: 2, speed: [0.1, 0.4], count: 14, noise: 10,
    },
  },
};
