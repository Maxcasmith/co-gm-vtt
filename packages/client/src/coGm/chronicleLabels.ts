import type { ChronicleKind } from 'shared';

/** What each kind of Chronicle page is called on screen. */
export const KIND_LABEL: Record<ChronicleKind, string> = {
  npc: 'People', faction: 'Factions', location: 'Places', nemesis: 'Nemeses', hero: 'Heroes', quest: 'Quests', session: 'Sessions',
};
