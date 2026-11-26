// Establishments in a campaign: rolled into real places (a location file + a map entry under the town) when the
// party looks around a town or walks into a building nobody generated. Run by the two-pass `explore` / travel `into`
// commands (actions.ts), before the narration, so the DM narrates what was rolled.
import { seededRandom, trackOf, trackTown, type GroupColor, type WorldMapState } from 'shared';
import { readEntity, readManifest, readTownMap, readWorldMap, resolveLocationSlug, updateTownMap, updateWorldMap, writeEntityPart } from '@/storage.ts';
import { getPartyGroups, groupTrack, sceneFor } from '@/partyGroups.ts';
import { entityField, hubOf, townTier } from '@/townMap.ts';
import { labelOf, randomType, renderProfile, rollEstablishment, typeOf, vibeAt, typeById } from './index.ts';

/** Unvisited places a look around offers — the street has this many doors you haven't tried. */
const FRONTAGE = 3;

interface Where { map: WorldMapState; town: string; hub: string | null; track: GroupColor }

async function where(cid: string, tracks: GroupColor[] | null): Promise<Where | null> {
  const [map, manifest, track] = await Promise.all([readWorldMap(cid), readManifest(cid), groupTrack(cid, tracks)]);
  const town = map && trackTown(map, track);
  if (!map || !town || !manifest) return null;
  const at = (await sceneFor(cid, manifest, tracks)).currentLocation ?? null;
  return { map, town, hub: hubOf(map, town, at), track };
}

const nearHub = (w: Where) => Object.entries(w.map.locations).filter(([, l]) => l.parent === w.town && l.near === w.hub);

/** Roll one establishment into the town, found from the group's place. Returns its slug. */
async function establish(cid: string, w: Where, typeId: string | undefined, key: string): Promise<string> {
  const type = (typeId && typeById(typeId)) || randomType(seededRandom(`${w.map.seed}:${w.town}:${key}`));
  // A temporary street label, until PLACE_NAME supplies its real name. Proximity lives in `near`;
  // including the current place's name here made successive discoveries nest "off ... off ...".
  const base = `${labelOf(type)[0]!.toUpperCase()}${labelOf(type).slice(1)}`;
  const taken = new Set(Object.values(w.map.locations).map(l => l.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
  const slug = `${w.town}-${type.type}-${Object.keys(w.map.locations).filter(s => s.startsWith(`${w.town}-${type.type}-`)).length + 1}`;
  const tier = townTier(w.map, w.town, await readEntity(cid, 'location', w.town));
  const est = rollEstablishment(`${w.map.seed}:establishment:${slug}`, type, tier);
  await writeEntityPart(cid, 'location', slug, 'profile', renderProfile(est, name, w.town));
  const hex = w.map.locations[w.town]!.hex;
  await updateWorldMap(cid, map => {
    map.locations[slug] = { name, hex, kind: 'site', parent: w.town, known: true, revealed: true, addedInPlay: true, aliases: [], unnamed: true, ...(w.hub ? { near: w.hub } : {}) };
  });
  w.map = (await readWorldMap(cid))!;
  return slug;
}

const lineFor = async (cid: string, slug: string, name: string) => {
  const md = await readEntity(cid, 'location', slug, ['profile']);
  return `${name}: ${md?.split('\n').find(l => l && !l.startsWith('#'))?.replace(/\.$/, '') ?? 'a building'}`;
};

/** The unvisited doors around the group's place, topped up to FRONTAGE with new ones, as "- name: outside" lines.
 * Null out of town. */
async function frontage(cid: string, tracks: GroupColor[] | null): Promise<string | null> {
  const w = await where(cid, tracks);
  if (!w) return null;
  for (let i = nearHub(w).filter(([, l]) => l.visitedAt === undefined).length; i < FRONTAGE; i++) await establish(cid, w, undefined, `${w.hub}:${nearHub(w).length}`);
  const doors = nearHub(w).filter(([, l]) => l.visitedAt === undefined);
  return (await Promise.all(doors.map(([slug, l]) => lineFor(cid, slug, l.name)))).map(l => `- ${l}`).join('\n');
}

/** "I look around": the doors around them, for the DM's Game results. */
export async function explore(cid: string, tracks: GroupColor[] | null): Promise<string> {
  const doors = await frontage(cid, tracks);
  return doors
    ? `looking around, the group sees these buildings (rolled by the game — describe them from the outside only, as written; they are now places the party can go):\n${doors}`
    : 'looked around, but the group is not in a town — narrate what is plainly there';
}

/** "What shops are there?" is a question, so the classifier leaves it to the DM (gpt-oss-20b, experiments/town-explore:
 * no wording of the rules moved it off "ask") — the doors ride along with it instead, so the answer is rolled, not made up. */
export async function frontageNote(cid: string, tracks: GroupColor[] | null): Promise<string | null> {
  const doors = await frontage(cid, tracks);
  return doors && `If they're asking what buildings or shops are around, these are the ones near them (rolled by the game — name only these, from the outside, as written; the party can go into any of them):\n${doors}`;
}

/** "Where's a smithy?": the town's place of that kind, else one rolled into the town for it (away from the party, not
 * one of their doors) — so the way there is the map's, never a door the narrator makes up (briar-courts 2026-11-26: a
 * smith nobody rolled, walked into while the token stayed in the street). Its name; null out of town or not a kind. */
export async function placeOfKind(cid: string, tracks: GroupColor[] | null, what: string): Promise<string | null> {
  const w = await where(cid, tracks);
  const type = typeOf(what);
  if (!w || !type) return null;
  for (const [slug, l] of Object.entries(w.map.locations).filter(([, l]) => l.parent === w.town)) {
    if (typeOf(entityField(await readEntity(cid, 'location', slug, ['profile']), 'Kind'))?.type === type.type) return l.name;
  }
  const away = { ...w, hub: null };
  const slug = await establish(cid, away, type.type, `kind:${type.type}`);
  return away.map.locations[slug]!.name;
}

/** "I go into the corner house": an existing place it names, else a new one of the type it names (any type for "that
 * building"). Returns the place's name for the travel that follows, and a result line. */
export async function enter(cid: string, tracks: GroupColor[] | null, what: string): Promise<{ name: string; line: string } | null> {
  const w = await where(cid, tracks);
  if (!w) return null;
  const type = typeOf(what);
  // A place of the town by its own name (the classifier sometimes answers `into` for a listed place), else an unvisited
  // door already rolled here of the kind named, is the one they mean.
  const named = await resolveLocationSlug(cid, what);
  const ready = w.map.locations[named]?.parent === w.town ? [named] : nearHub(w).find(([, l]) => l.visitedAt === undefined && (!type || l.name.toLowerCase().startsWith(labelOf(type))));
  const slug = ready?.[0] ?? await establish(cid, w, type?.type, `${w.hub}:${what}:${nearHub(w).length}`);
  const name = w.map.locations[slug]!.name;
  if (!w.map.locations[slug]!.unnamed) return { name, line: `Describe stepping into ${name} from its notes` };
  return { name, line: `${name} is rolled on the establishment tables — its notes are the [CURRENT] place once they're inside. Describe stepping in and what the notes and its vibe right now say, nothing they contradict. It has no name yet: give it one in the narration and emit [[PLACE_NAME:the name]] once` };
}

/** A building of the town walked into on the town grid (townZones.ts): the place it already is, else one rolled on
 * the establishment tables for it — seeded by the building, so the same door always rolls the same — and moved in. */
export async function enterBuilding(cid: string, tracks: GroupColor[] | null, building: number): Promise<string | null> {
  const w = await where(cid, tracks);
  if (!w) return null;
  const had = (await readTownMap(cid, w.town))?.buildings[building];
  if (!had) return null;
  if (had.place && w.map.locations[had.place]) return had.place;
  const slug = await establish(cid, w, undefined, `b${building}`);
  await updateTownMap(cid, w.town, async town => {
    const b = town?.buildings[building];
    if (b) b.place = slug;
    return town;
  });
  return slug;
}

/** PLACE_NAME: the group's current place takes the DM's name if it's a stand-in. The old name stays an alias. */
export async function namePlace(cid: string, tracks: GroupColor[] | null, name: string): Promise<boolean> {
  const manifest = await readManifest(cid);
  const at = manifest && (await sceneFor(cid, manifest, tracks)).currentLocation;
  return !!at && renamePlace(cid, at, name);
}

/** A stand-in place takes its real name; the old one stays an alias. False when it already had one. */
export async function renamePlace(cid: string, at: string, name: string): Promise<boolean> {
  const old = await updateWorldMap(cid, map => {
    const l = map.locations[at];
    if (!l?.unnamed) return null;
    const was = l.name;
    l.aliases.push(was);
    l.name = name;
    delete l.unnamed;
    return was;
  });
  if (!old) return false;
  const md = await readEntity(cid, 'location', at, ['profile']);
  if (md) await writeEntityPart(cid, 'location', at, 'profile', md.replace(`# ${old}`, `# ${name}`).replace(/\nIt has no name yet[^\n]*/, ''));
  return true;
}

/** The DM's line for the mood inside the group's place right now, if its Kind is an establishment type. */
export async function vibeLine(cid: string, map: WorldMapState, slug: string, worldTimeSecs: number): Promise<string | null> {
  const type = typeOf(entityField(await readEntity(cid, 'location', slug, ['profile']), 'Kind'));
  if (!type) return null;
  const { band, vibe } = vibeAt(`${map.seed}:establishment:${slug}`, type, worldTimeSecs);
  return `Right now (${band}) at ${map.locations[slug]?.name ?? slug}: ${vibe}`;
}

/** The establishment type (its Kind: 'mystic', 'smithy') of the place `characterName`'s group is inside — undefined
 * when they're in no building. What a service the game itself charges for (weaponRunes.ts) checks before it's done. */
export async function insideKind(cid: string, characterName: string): Promise<string | undefined> {
  const slug = await insideSlug(cid, characterName);
  return slug ? entityField(await readEntity(cid, 'location', slug, ['profile']), 'Kind') ?? undefined : undefined;
}

/** The slug of the place `characterName`'s group is in, if any. */
export async function insideSlug(cid: string, characterName: string): Promise<string | undefined> {
  const [manifest, groups] = await Promise.all([readManifest(cid), getPartyGroups(cid)]);
  return (manifest && (await sceneFor(cid, manifest, [trackOf(groups, characterName)])).currentLocation) || undefined;
}
