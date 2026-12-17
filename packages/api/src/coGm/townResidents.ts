// A settlement's people (docs/CO-GM.md, Settlements; Max 2026-12-11): the GM places an NPC in a building from the town
// editor, and that is their Found at — the building's place, made for a plain house (the `house` town op). Taken out,
// they're found nowhere. The NPC form shows Found at, but only placing them (here, or on a map: npcHomes.ts) moves it.
import type { TownMap } from 'shared';
import { editTown, gmTown } from './townEdit.ts';
import { readWorld } from './worldEntities.ts';
import { GmRefusal } from './refusal.ts';
import { takeFromMaps } from './npcTokens.ts';
import { setHome } from './npcHomes.ts';

export async function townResident(cid: string, slug: unknown, at: unknown, npc: unknown, here: unknown): Promise<TownMap> {
  if (typeof slug !== 'string' || !Number.isInteger(at)) throw new GmRefusal('Pick a building');
  let town = await gmTown(cid, slug);
  const b = town.buildings[at as number];
  if (!b) throw new GmRefusal('No such building');
  const person = typeof npc === 'string' ? await readWorld(cid, 'npc', npc) : null;
  if (!person) throw new GmRefusal('No such person');
  let place = b.place;
  if (!place) {
    if (here !== true) return town;
    town = await editTown(cid, slug, [{ op: 'house', at: at as number }]);
    place = town.buildings[at as number]!.place!;
  }
  if (here === true) await setHome(cid, person.slug, place);
  else if (person.form.foundAt === place) await setHome(cid, person.slug, '');
  // Indoors, they're not standing on a map as well.
  if (here !== true) return town;
  await takeFromMaps(cid, [person.slug]);
  return gmTown(cid, slug);
}
