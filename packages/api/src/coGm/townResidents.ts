// A settlement's people (docs/CO-GM.md, Settlements; Max 2026-12-11): the GM places an NPC in a building from the town
// editor, and that is their Found at — the building's place, made for a plain house (the `house` town op). Taken out,
// they're found nowhere. The NPC form shows Found at, but only this moves it (saveWorld `placing`).
import type { TownMap } from 'shared';
import { editTown, gmTown } from './townEdit.ts';
import { readWorld, saveWorld } from './worldEntities.ts';
import { GmRefusal } from './refusal.ts';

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
  const foundAt = here === true ? place : person.form.foundAt === place ? '' : person.form.foundAt;
  if (foundAt !== person.form.foundAt) await saveWorld(cid, 'npc', { slug: person.slug, form: { ...person.form, foundAt } }, { placing: true });
  return town;
}
