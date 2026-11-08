import type { GenreTone, LandTerrain } from 'shared';

/** A town map's colours — set by the land of the town's own world-map hex. */
export interface TownPalette {
  ground: string;
  groundLight: string;
  groundDark: string;
  /** Streets, and the trodden heart of town. */
  sand: string;
  water: string;
  /** A house's roof is one of these, picked by seed — a place the party has found is drawn a little brighter. */
  roofs: string[];
  /** Red tile: loud on the map, so only now and then (RED_ROOF_ODDS) — and never a sign of what's inside. */
  red: string[];
  /** The land's own marks round the town (townMarks.ts): their body, their lit side, and their
   * strokes — tree crowns, hill humps, reed heads, rocks, dune shadows, pines; grass, reeds, drifts. */
  mark: { fill: string; light: string; line: string };
}

const SLATE_AND_TIMBER = ['#647891', '#73859a', '#5b6878', '#858b92', '#7c8189', '#8a7860', '#77684f'];
const TIMBER_AND_THATCH = ['#8a7860', '#77684f', '#6d5f49', '#9a8a68', '#5b6878', '#858b92'];
const SLATE = ['#5b6878', '#647891', '#6e747c', '#858b92', '#7c8189', '#55606c'];
const RED_TILE = ['#9c5a3e', '#a8664a'];
/** The share of roofs in red tile, where the land has any. */
export const RED_ROOF_ODDS = 0.06;

/** `snow` is for any town whose hex lies under snow (PlayerTownMap.snowy). */
export const TOWN_PALETTES: Record<LandTerrain | 'snow', TownPalette> = {
  plains: {
    ground: '#b4bf9f', groundLight: '#cdd3b2', groundDark: '#8e9e7e', sand: '#e3d7ae', water: '#8ea8a4', roofs: SLATE_AND_TIMBER, red: RED_TILE,
    mark: { fill: '#6f8a5a', light: '#93ab78', line: '#7d8f63' },
  },
  forest: {
    ground: '#9daf88', groundLight: '#b8c6a0', groundDark: '#7a8f6a', sand: '#dccfa4', water: '#86a29a', roofs: TIMBER_AND_THATCH, red: RED_TILE,
    mark: { fill: '#5d7a4c', light: '#83a06a', line: '#4a5f3c' },
  },
  hills: {
    ground: '#bdbf98', groundLight: '#d4d4b0', groundDark: '#9c9f7b', sand: '#e6d9ad', water: '#8ea8a4', roofs: SLATE_AND_TIMBER, red: RED_TILE,
    mark: { fill: '#a3a57c', light: '#c2c39b', line: '#7f8160' },
  },
  bog: {
    ground: '#a4a585', groundLight: '#bcbc9c', groundDark: '#85876a', sand: '#cfc49c', water: '#7d9184', roofs: TIMBER_AND_THATCH, red: RED_TILE,
    mark: { fill: '#6b5a44', light: '#9aa58a', line: '#6d7556' },
  },
  mountain: {
    ground: '#b8b5a6', groundLight: '#d0ccbd', groundDark: '#969384', sand: '#ddd5c0', water: '#8aa0a8', roofs: SLATE, red: RED_TILE,
    mark: { fill: '#8f8b7e', light: '#bdb8a8', line: '#5f5b52' },
  },
  snow: {
    ground: '#dfe4e8', groundLight: '#f1f4f6', groundDark: '#c2cad1', sand: '#cdc6b6', water: '#9fb6c4', roofs: SLATE, red: RED_TILE,
    mark: { fill: '#4f6b5a', light: '#ffffff', line: '#aebccb' },
  },
  desert: {
    ground: '#d9c08e', groundLight: '#e8d4a8', groundDark: '#bfa270', sand: '#efe0bc', water: '#7fa8a8', roofs: ['#c9a77a', '#b98e5e', '#d8bf94', '#a77d52', '#c4996a', '#e0cba4'], red: [],
    mark: { fill: '#c7a66f', light: '#e9d6ad', line: '#8b8a5a' },
  },
};

/** Resolve theme colours once; canvas filters would reprocess every path on every redraw. */
const toneColours = new Map<string, string>();
export function townColour(colour: string, tone: GenreTone): string {
  if (tone === 'standard') return colour;
  const key = `${tone}:${colour}`;
  const hit = toneColours.get(key);
  if (hit) return hit;
  const rgb = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
  const [saturation, brightness, degrees] = {
    grim: [0.45, 0.76, 0], horror: [0.5, 0.58, 325], whimsical: [1.5, 1.08, 8],
  }[tone];
  const grey = rgb[0]! * 0.213 + rgb[1]! * 0.715 + rgb[2]! * 0.072;
  const [r, g, b] = rgb.map(v => (grey + (v - grey) * saturation!) * brightness!);
  const angle = degrees! * Math.PI / 180, c = Math.cos(angle), h = Math.sin(angle);
  const out = [
    (0.213 + c * 0.787 - h * 0.213) * r! + (0.715 - c * 0.715 - h * 0.715) * g! + (0.072 - c * 0.072 + h * 0.928) * b!,
    (0.213 - c * 0.213 + h * 0.143) * r! + (0.715 + c * 0.285 + h * 0.140) * g! + (0.072 - c * 0.072 - h * 0.283) * b!,
    (0.213 - c * 0.213 - h * 0.787) * r! + (0.715 - c * 0.715 + h * 0.715) * g! + (0.072 + c * 0.928 + h * 0.072) * b!,
  ];
  const result = '#' + out.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  toneColours.set(key, result);
  return result;
}

/** `colour` lifted `t` of the way to white — a discovered place's roof. */
const brightColours = new Map<string, string>();
export function brighter(colour: string, t: number): string {
  const key = `${t}:${colour}`;
  const hit = brightColours.get(key);
  if (hit) return hit;
  const result = '#' + [1, 3, 5].map(i => Math.round(parseInt(colour.slice(i, i + 2), 16) * (1 - t) + 255 * t).toString(16).padStart(2, '0')).join('');
  brightColours.set(key, result);
  return result;
}

const tonePalettes = new Map<string, TownPalette>();
export function townPalette(terrain: LandTerrain | 'snow', tone: GenreTone): TownPalette {
  const base = TOWN_PALETTES[terrain];
  if (tone === 'standard') return base;
  const key = `${terrain}:${tone}`;
  let pal = tonePalettes.get(key);
  if (!pal) {
    const colour = (value: string) => townColour(value, tone);
    pal = {
      ground: colour(base.ground), groundLight: colour(base.groundLight), groundDark: colour(base.groundDark),
      sand: colour(base.sand), water: colour(base.water), roofs: base.roofs.map(colour), red: base.red.map(colour),
      mark: { fill: colour(base.mark.fill), light: colour(base.mark.light), line: colour(base.mark.line) },
    };
    tonePalettes.set(key, pal);
  }
  return pal;
}
