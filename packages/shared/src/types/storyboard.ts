export interface StoryboardSlide {
  url: string;
  caption: string;
}

export interface CharacterStoryboard {
  characterId: string;
  slides: StoryboardSlide[];
  generatedAt: string;
}

// Dungeon-crawl worlds only — one per campaign, generated alongside the dungeon itself from the
// scenario synopsis. No characterId: it isn't owned by any one character, and StoryboardQueueEntry
// (below) doesn't need one either — the client plays entries generically without reading the name.
export interface ScenarioStoryboard {
  slides: StoryboardSlide[];
  generatedAt: string;
}

export interface StoryboardQueueEntry {
  characterId: string;
  characterName: string;
  slides: StoryboardSlide[];
  /** The character's own voice (Character.voice, picked in character creation) — their slides are read in it. */
  voice?: string;
}

export interface StoryboardQueuePayload {
  entries: StoryboardQueueEntry[];
}
