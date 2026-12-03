import type { AiGroup } from 'shared';

/** What each AI switch is called and does, for the GM (create journey, GM bar). Order: how often a GM reaches for it. */
export const AI_GROUP_LABELS: { group: AiGroup; label: string; description: string }[] = [
  { group: 'narration', label: 'Narration', description: 'The VDM answers players in chat, describes scenes and rules on what they try.' },
  { group: 'combatNarration', label: 'Combat Narration', description: 'Each blow, spell and fall is told in a line or two.' },
  { group: 'voices', label: 'Voices', description: 'Narration and NPC lines are read aloud.' },
  { group: 'recaps', label: 'Recaps', description: 'A recap of last time opens each session; storyboard captions.' },
  { group: 'triage', label: 'Session Notes', description: 'After a session, what happened is filed into NPCs, places and factions.' },
  { group: 'world', label: 'World Building', description: 'New quests, lore, nemeses and the world moving on while the party rests.' },
  { group: 'dungeons', label: 'Dungeons', description: 'Dungeons, encounters and puzzles built for you, and run as you play them.' },
  { group: 'images', label: 'Images', description: 'Portraits, tiles, props, item icons and cover art painted for you.' },
  { group: 'characterHelpers', label: 'Character Helpers', description: 'Players get backstory and build suggestions when making characters.' },
];
