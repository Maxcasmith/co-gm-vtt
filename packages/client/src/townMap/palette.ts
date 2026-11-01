import type { LandTerrain } from 'shared';

/** A town map's colours — set by the land of the town's own world-map hex. */
export interface TownPalette {
  ground: string;
  groundLight: string;
  groundDark: string;
  /** Streets, and the trodden heart of town. */
  sand: string;
  water: string;
  /** A house's roof is one of these, picked by seed. Named places are always terracotta. */
  roofs: string[];
}

const SLATE_AND_TIMBER = ['#647891', '#73859a', '#5b6878', '#858b92', '#7c8189', '#8a7860', '#77684f'];
const TIMBER_AND_THATCH = ['#8a7860', '#77684f', '#6d5f49', '#9a8a68', '#5b6878', '#858b92'];
const SLATE = ['#5b6878', '#647891', '#6e747c', '#858b92', '#7c8189', '#55606c'];

/** `snow` is for any town whose hex lies under snow (PlayerTownMap.snowy). */
export const TOWN_PALETTES: Record<LandTerrain | 'snow', TownPalette> = {
  plains: {
    ground: '#b4bf9f', groundLight: '#cdd3b2', groundDark: '#8e9e7e', sand: '#e3d7ae', water: '#8ea8a4', roofs: SLATE_AND_TIMBER,
  },
  forest: {
    ground: '#9daf88', groundLight: '#b8c6a0', groundDark: '#7a8f6a', sand: '#dccfa4', water: '#86a29a', roofs: TIMBER_AND_THATCH,
  },
  hills: {
    ground: '#bdbf98', groundLight: '#d4d4b0', groundDark: '#9c9f7b', sand: '#e6d9ad', water: '#8ea8a4', roofs: SLATE_AND_TIMBER,
  },
  bog: {
    ground: '#a4a585', groundLight: '#bcbc9c', groundDark: '#85876a', sand: '#cfc49c', water: '#7d9184', roofs: TIMBER_AND_THATCH,
  },
  mountain: {
    ground: '#b8b5a6', groundLight: '#d0ccbd', groundDark: '#969384', sand: '#ddd5c0', water: '#8aa0a8', roofs: SLATE,
  },
  snow: {
    ground: '#dfe4e8', groundLight: '#f1f4f6', groundDark: '#c2cad1', sand: '#cdc6b6', water: '#9fb6c4', roofs: SLATE,
  },
  desert: {
    ground: '#d9c08e', groundLight: '#e8d4a8', groundDark: '#bfa270', sand: '#efe0bc', water: '#7fa8a8', roofs: ['#c9a77a', '#b98e5e', '#d8bf94', '#a77d52', '#c4996a', '#e0cba4'],
  },
};
