import type { StoryboardFilm } from './storyboardFilm.ts';

export interface StoryboardSlide {
  url: string;
  caption: string;
}

export interface CharacterStoryboard {
  characterId: string;
  /** The old slideshow; empty on a board made as a film. */
  slides: StoryboardSlide[];
  /** The board as a layered film (storyboardFilm.ts) — boards made by the director passes. */
  film?: StoryboardFilm;
  generatedAt: string;
}

// Dungeon-crawl worlds only — one per campaign, generated alongside the dungeon itself from the
// scenario synopsis. No characterId: it isn't owned by any one character, and StoryboardQueueEntry
// (below) doesn't need one either — the client plays entries generically without reading the name.
export interface ScenarioStoryboard {
  slides: StoryboardSlide[];
  film?: StoryboardFilm;
  generatedAt: string;
}

export interface StoryboardQueueEntry {
  characterId: string;
  characterName: string;
  slides: StoryboardSlide[];
  /** Played instead of the slides when present. */
  film?: StoryboardFilm;
  /** The character's own voice (Character.voice, picked in character creation) — their slides are read in it. */
  voice?: string;
  /** URL of the board's optional music track (Character.storyboardMusic or WorldMeta.storyboardMusic). */
  music?: string;
}

/** One optional uploaded track for a storyboard — a character's (character creation) or a campaign's (lobby Jukebox). */
export interface StoryboardMusic {
  url: string;
  name: string;
}

export interface StoryboardQueuePayload {
  entries: StoryboardQueueEntry[];
}
