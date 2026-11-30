// The soundtrack: the admin's global playlist sets each category's songs; a game may copy a category and edit its own
// (api/jukebox.ts). The client picks the category from what's on screen (client/src/JukeboxOverlay.tsx) — except
// 'storyboard', which plays under any board that has no track of its own (client/src/StoryboardOverlay.tsx).
export const MUSIC_CATEGORIES = ['battle', 'boss', 'exploration', 'dungeon', 'town', 'downtime', 'storyboard'] as const;
export type MusicCategory = (typeof MUSIC_CATEGORIES)[number];

export const MUSIC_CATEGORY_LABELS: Record<MusicCategory, string> = {
  battle: 'Battle', boss: 'Boss', exploration: 'Exploration', dungeon: 'Dungeon', town: 'Town', downtime: 'Downtime', storyboard: 'Storyboard',
};

/** One uploaded track. `url` is where the client plays it from (global and game songs live in different places). */
export interface Song { id: string; name: string; url: string }

export type Playlist = Partial<Record<MusicCategory, Song[]>>;

/** A game's effective playlist: `overridden` lists the categories it copied from the global defaults and edited. */
export interface GamePlaylist { playlist: Playlist; overridden: MusicCategory[] }

export const isMusicCategory = (c: unknown): c is MusicCategory => MUSIC_CATEGORIES.includes(c as MusicCategory);
