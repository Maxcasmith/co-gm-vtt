import type { GenreTone, Terrain } from 'shared';

// The hex map's colours per campaign tone (CampaignGenre.tone) — same terrain, same marks, different
// atmosphere. Standard is the base look; grim drains and cools it; horror sinks it into bruised,
// inky dark; whimsical brightens it to storybook colours with violet shadows.

export interface TerrainPalette {
  /** Flat fill per terrain (a road hex is drawn as plains with the track over it). */
  fill: Record<Terrain, string>;
  /** Fill per terrain under snow — still told apart (darker under trees, grey over rock); shading as usual. */
  snowy: Record<Exclude<Terrain, 'water'>, string>;
  /** Sea hexes touching land. */
  shallows: string;
  /** Rivers on the land. */
  river: string;
  road: string;
  coast: string;
  /** Hill-shading tints: rgb plus alpha per shading step. */
  light: [number, number, number, number];
  dark: [number, number, number, number];
  /** Terrain marks (terrainArt.drawMarks). */
  ink: {
    peakLit: string; peakShade: string; snow: string; peakLine: string;
    hillFill: string; hillLine: string;
    tree: string; treeLine: string; treeLit: string;
    puddle: string; glint: string; reed: string; cattail: string;
    sand: string; grass: string; wave: string;
    drift: string; pine: string; duneShade: string; duneLine: string;
  };
}

const fill = (f: Omit<Record<Terrain, string>, 'road'>): Record<Terrain, string> => ({ ...f, road: f.plains });
// Desert is never cold enough to snow; it's only here to keep the lookup total.
const snowy = (f: Omit<Record<Exclude<Terrain, 'water'>, string>, 'road' | 'desert'>): Record<Exclude<Terrain, 'water'>, string> => ({ ...f, road: f.plains, desert: f.plains });

export const PALETTES: Record<GenreTone, TerrainPalette> = {
  standard: {
    fill: fill({ plains: '#6f8f4e', beach: '#d8c690', hills: '#8a8a52', forest: '#3f6b3a', bog: '#556b4f', mountain: '#7d7468', water: '#3d6f96', desert: '#d4b674' }),
    snowy: snowy({ plains: '#dfe5e6', hills: '#d6d8d0', forest: '#b9c6c0', bog: '#c8d0cc', mountain: '#c9c6c4', beach: '#e6e4dc' }),
    shallows: '#4b81a6', river: '#4a7fa8', road: '#c8ad7f', coast: 'rgba(28,24,18,0.6)',
    light: [255, 244, 214, 0.075], dark: [18, 14, 10, 0.1],
    ink: {
      peakLit: '#a99f8f', peakShade: '#5b5348', snow: '#ece8df', peakLine: '#352f28',
      hillFill: '#9d9b5f', hillLine: '#57542f',
      tree: '#2e5429', treeLine: '#1c3519', treeLit: '#4e7c43',
      puddle: '#3a5753', glint: 'rgba(196,222,218,0.45)', reed: '#33442c', cattail: '#4a3826',
      sand: 'rgba(140,118,78,0.55)', grass: 'rgba(52,74,36,0.55)', wave: 'rgba(225,238,248,0.35)',
      drift: 'rgba(112,134,160,0.65)', pine: '#34493f', duneShade: 'rgba(160,118,58,0.45)', duneLine: '#a1804b',
    },
  },
  // War-worn and cold: greens drained to moss and ash, grey sea, deeper shadow, pale cold light.
  grim: {
    fill: fill({ plains: '#5f6b4b', beach: '#a59c82', hills: '#6c6a4f', forest: '#33473a', bog: '#4a5246', mountain: '#5f5b57', water: '#344f5e', desert: '#ae9c79' }),
    snowy: snowy({ plains: '#c3c8ca', hills: '#babdb8', forest: '#9ea8a5', bog: '#adb4b1', mountain: '#aeaba9', beach: '#c8c6bf' }),
    shallows: '#43616e', river: '#476a7a', road: '#8f8270', coast: 'rgba(12,12,14,0.7)',
    light: [214, 222, 230, 0.06], dark: [8, 10, 14, 0.13],
    ink: {
      peakLit: '#8a8681', peakShade: '#3e3a37', snow: '#c4c8cb', peakLine: '#26231f',
      hillFill: '#7c7a5c', hillLine: '#3f3d2c',
      tree: '#24352a', treeLine: '#141f18', treeLit: '#3b5042',
      puddle: '#2d3a37', glint: 'rgba(170,184,188,0.35)', reed: '#2a3226', cattail: '#3a2f24',
      sand: 'rgba(104,96,78,0.55)', grass: 'rgba(36,44,30,0.6)', wave: 'rgba(188,198,204,0.25)',
      drift: 'rgba(84,96,108,0.6)', pine: '#26312c', duneShade: 'rgba(108,88,58,0.45)', duneLine: '#7a684b',
    },
  },
  // Wrong and rotting: sickly olive, black-green woods, bruised violet stone, ink-black sea, bog
  // pools gone the colour of old blood, light that comes in pale and grey-violet.
  horror: {
    fill: fill({ plains: '#4f5a3b', beach: '#8c8268', hills: '#5a5141', forest: '#1f2d24', bog: '#3c4834', mountain: '#4b4147', water: '#272c3a', desert: '#978264' }),
    snowy: snowy({ plains: '#a9a6aa', hills: '#a19d9c', forest: '#858a88', bog: '#959a94', mountain: '#958e93', beach: '#ada9a4' }),
    shallows: '#35374a', river: '#3a3550', road: '#6e604c', coast: 'rgba(4,2,6,0.8)',
    light: [196, 186, 206, 0.05], dark: [6, 2, 8, 0.16],
    ink: {
      peakLit: '#6e6168', peakShade: '#292126', snow: '#a3999a', peakLine: '#150f12',
      hillFill: '#6a5e49', hillLine: '#2f281e',
      tree: '#131e17', treeLine: '#080d0a', treeLit: '#2a3a2c',
      puddle: '#45201d', glint: 'rgba(176,74,66,0.45)', reed: '#22271b', cattail: '#2a1912',
      sand: 'rgba(86,76,62,0.6)', grass: 'rgba(28,34,20,0.65)', wave: 'rgba(146,146,170,0.2)',
      drift: 'rgba(68,58,74,0.6)', pine: '#181d19', duneShade: 'rgba(84,50,40,0.5)', duneLine: '#5b4736',
    },
  },
  // Storybook: bright meadow greens, butter sand, lavender peaks, clear blue sea, minty bogs, violet
  // shadows and warm light.
  whimsical: {
    fill: fill({ plains: '#7fbf58', beach: '#f0dc9c', hills: '#b3c065', forest: '#3d9655', bog: '#62a088', mountain: '#9f91b5', water: '#4b9fd6', desert: '#f0cc82' }),
    snowy: snowy({ plains: '#eef5fb', hills: '#e8eff0', forest: '#cfe3e4', bog: '#dcecef', mountain: '#e3def0', beach: '#f6f3ec' }),
    shallows: '#72c0e6', river: '#4fa8e0', road: '#e6c587', coast: 'rgba(52,36,78,0.55)',
    light: [255, 250, 228, 0.09], dark: [48, 24, 72, 0.08],
    ink: {
      peakLit: '#d2c6e4', peakShade: '#76669a', snow: '#ffffff', peakLine: '#4a3d66',
      hillFill: '#cbd67c', hillLine: '#7c883a',
      tree: '#2e7a45', treeLine: '#1d5530', treeLit: '#6cc27a',
      puddle: '#3d8c98', glint: 'rgba(255,255,255,0.6)', reed: '#3b6a39', cattail: '#a3623a',
      sand: 'rgba(198,156,98,0.6)', grass: 'rgba(56,118,40,0.55)', wave: 'rgba(255,255,255,0.5)',
      drift: 'rgba(132,164,218,0.75)', pine: '#2c7553', duneShade: 'rgba(226,146,78,0.45)', duneLine: '#cc9157',
    },
  },
};
