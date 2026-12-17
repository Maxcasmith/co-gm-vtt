import type { ChronicleKind } from 'shared';

/** What each kind on file is called on screen: many, and one. */
export const KIND_LABEL: Record<ChronicleKind, string> = {
  npc: 'People', faction: 'Factions', location: 'Places', nemesis: 'Nemeses', hero: 'Heroes', quest: 'Quests', session: 'Sessions',
};
export const KIND_ONE: Record<ChronicleKind, string> = {
  npc: 'Person', faction: 'Faction', location: 'Place', nemesis: 'Nemesis', hero: 'Hero', quest: 'Quest', session: 'Session',
};
