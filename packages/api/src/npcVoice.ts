// An NPC's own TTS voice: the DM narration workflow lists Masculine and Feminine voice names (AI Workflows page). The
// NPC's gender is decided when they're built on first contact (session-processor/firstMeeting.ts) or by the DM's
// [[NPC_BUILD:Name|Gender:…]]; the voice is then picked from that gender's list by their name — the same name always
// gets the same voice — and kept in their meta.json.
import type { AppConfig } from 'shared';
import { readEntity, readEntityMeta, updateEntityMeta, updateEntityPart } from './storage.ts';
import { toSlug } from './combat/dice.ts';

export type Gender = 'Male' | 'Female';

/** The voice names an NPC of `gender` can get from the workflow reading DM lines aloud — empty when there's none. */
export function npcVoiceList(config: AppConfig, gender: Gender): string[] {
  const w = config.workflows.find(w => w.type === 'audio' && w.enabled && w.features.includes('dmNarration'));
  if (w?.type !== 'audio' || !w.voices[0] || w.voices[0].provider === 'browser') return [];
  return ((gender === 'Male' ? w.npcVoices?.male : w.npcVoices?.female) ?? []).filter(v => v.trim());
}

/** Gender from the NPC's profile line ("**Gender:** Female"); undefined when unwritten or neither. */
export function profileGender(md: string): Gender | undefined {
  const g = md.match(/\*\*Gender:\*\*\s*(male|female)\b/i)?.[1]?.toLowerCase();
  return g === 'male' ? 'Male' : g === 'female' ? 'Female' : undefined;
}

/** A model's or tag's word for a gender ("female", "Masculine") as one; undefined for anything else. */
export function asGender(word: string | undefined): Gender | undefined {
  const g = word?.trim().toLowerCase();
  return g === 'male' || g === 'masculine' ? 'Male' : g === 'female' || g === 'feminine' ? 'Female' : undefined;
}

/** The gender the narration plainly gives — pronouns and words like "woman", "lad", outside the quoted speech — or
 * undefined when it doesn't. Only the builder's fallback when its model call fails. */
export function textGender(text: string): Gender | undefined {
  const told = text.replace(/["“][^"”]*["”]/g, ' ');
  const count = (re: RegExp) => told.match(re)?.length ?? 0;
  const she = count(/\b(she|her|hers|herself|woman|women|lady|ladies|girl|lass|mother|grandmother|granny|grandma|widow|wife|daughter|sister|aunt|niece|queen|princess|duchess|baroness|countess|madam|madame|mistress|matron|maid|maiden|crone|hag|nun|priestess|abbess|goodwife|dame)\b/gi);
  const he = count(/\b(he|him|his|himself|man|men|gentleman|boy|lad|father|grandfather|grandpa|widower|husband|son|brother|uncle|nephew|king|prince|duke|baron|count|sir|lord|master|monk|priest|abbot|goodman)\b/gi);
  return she > he ? 'Female' : he > she ? 'Male' : undefined;
}

/** The voice from `list` for this NPC: fixed by their slug, so the same name always gets the same voice. */
export function pickVoice(list: string[], slug: string): string | undefined {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list.length ? list[h % list.length] : undefined;
}

/** Writes `gender` into the NPC's profile when it has none yet. A gender already on file always wins. */
export async function fileGender(cid: string, slug: string, gender: Gender): Promise<void> {
  await updateEntityPart(cid, 'npc', slug, 'profile', md => profileGender(md) ? md : `${md.trimEnd()}\n\n**Gender:** ${gender}\n`);
}

/** The voice `npcName` speaks in, picked and saved the first time. Only an NPC whose file has a gender gets one;
 * otherwise (not built yet) the narrator reads the line. A saved voice no longer on the list is picked again. */
export async function npcVoice(cid: string, npcName: string, config: AppConfig): Promise<string | undefined> {
  if (!npcVoiceList(config, 'Male').length && !npcVoiceList(config, 'Female').length) return undefined;
  const slug = toSlug(npcName);
  const gender = profileGender(await readEntity(cid, 'npc', slug, ['profile']) ?? '');
  const list = gender ? npcVoiceList(config, gender) : [];
  if (!list.length) return undefined;
  const kept = (await readEntityMeta(cid, 'npc', slug)).voice;
  if (kept && list.includes(kept)) return kept;
  const picked = pickVoice(list, slug)!;
  await updateEntityMeta(cid, 'npc', slug, m => { m.voice = picked; });
  return picked;
}
