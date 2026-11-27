// An NPC's portrait: a face from the face sets (npcFaces.ts) matching their species and gender, worn as their token on
// the town map (eventFigures.ts) the way a player wears theirs. Picked once, when the NPC is made and their species and
// gender are known (world gen, first contact, a missive's poster…), fixed by their slug like their voice (npcVoice.ts),
// and kept in their meta.json. Never picked before the story says who they are — the 2026-11-04 lesson: a face chosen
// first fixed a race and gender the narrator then followed. Dungeon NPCs get theirs at dungeon build (withNpcFaces).
import type { NpcFaceGender, NpcFaceMap } from 'shared';
import { SPECIES } from 'shared';
import { readEntity, readEntityMeta, updateEntityMeta } from './storage.ts';
import { faceUrl, readFaceMap } from './npcFaces.ts';
import { profileGender } from './npcVoice.ts';
import { logError } from './logger.ts';

/** "**Race:** Half-Elf" / "**Species:** human" — the words, '' when unwritten. */
export const profileRace = (md: string): string => md.match(/\*\*(?:Race|Species):\*\*\s*([^|\n]+)/i)?.[1]?.trim() ?? '';

/** The face for someone whose profile says `race` and `gender`, fixed by `slug`: the species the words name (the longest
 * match, so "Half-Orc" is an Orc), a lineage the words name if any set has it, else any of that species' sets. Undefined
 * when the words name no species with faces. */
export function choosePortrait(map: NpcFaceMap, race: string, gender: NpcFaceGender, slug: string): string | undefined {
  const words = race.toLowerCase();
  const species = [...SPECIES].sort((a, b) => b.length - a.length).find(s => new RegExp(`\\b${s.toLowerCase()}\\b`).test(words));
  const sets = species ? map[species]?.[gender] ?? [] : [];
  if (!species || !sets.length) return undefined;
  const named = sets.filter(s => s.subspecies && words.includes(s.subspecies.toLowerCase()));
  const pool = (named.length ? named : sets).flatMap(s => s.faces.map(f => faceUrl(species, gender, s.id, f)));
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pool.length ? pool[h % pool.length] : undefined;
}

/** `slug`'s portrait, picked and saved the first time their file gives a species and a gender. Never throws. */
export async function npcPortrait(cid: string, slug: string, faces?: NpcFaceMap): Promise<string | undefined> {
  try {
    const kept = (await readEntityMeta(cid, 'npc', slug)).portrait;
    if (kept) return kept;
    const md = (await readEntity(cid, 'npc', slug, ['profile'])) ?? '';
    const gender = profileGender(md);
    const face = gender && choosePortrait(faces ?? await readFaceMap(), profileRace(md), gender, slug);
    if (face) await updateEntityMeta(cid, 'npc', slug, m => { m.portrait = face; });
    return face || undefined;
  } catch (err) {
    logError('npcPortrait', err);
    return undefined;
  }
}
