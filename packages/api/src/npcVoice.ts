// An NPC's own TTS voice: the DM narration workflow lists Male and Female voice names (AI Workflows page), and an
// NPC the DM speaks as is handed one of its gender at random, once, kept in its meta.json.
import type { AppConfig } from 'shared';
import { readEntity, readEntityMeta, updateEntityMeta, updateEntityPart } from './storage.ts';
import { ensureNpc } from './session-processor/npcMemory.ts';

type Gender = 'Male' | 'Female';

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

// shortcut: counts pronouns in the narration around their words, so a reply that mostly describes someone else can guess
// wrong; upgrade to a model call if stubs are mis-gendered often.
/** A stub's gender from how the reply refers to them outside the quoted speech; a coin flip when it doesn't say. */
export function guessGender(reply: string, roll: () => number = Math.random): Gender {
  const told = reply.replace(/["“][^"”]*["”]/g, ' ');
  const count = (re: RegExp) => told.match(re)?.length ?? 0;
  const she = count(/\b(she|her|hers|herself)\b/gi);
  const he = count(/\b(he|him|his|himself)\b/gi);
  return she > he ? 'Female' : he > she ? 'Male' : roll() < 0.5 ? 'Male' : 'Female';
}

/** The voice `npcName` speaks in, picking and saving one the first time. A stub with no gender gets one from `reply`,
 * written into its profile so the DM keeps to it too. Undefined = the narrator reads it. */
export async function npcVoice(cid: string, npcName: string, reply: string, config: AppConfig, roll: () => number = Math.random): Promise<string | undefined> {
  if (!npcVoiceList(config, 'Male').length && !npcVoiceList(config, 'Female').length) return undefined;
  const slug = await ensureNpc(cid, npcName);
  let gender = profileGender(await readEntity(cid, 'npc', slug, ['profile']) ?? '');
  if (!gender) {
    const guessed = guessGender(reply, roll);
    await updateEntityPart(cid, 'npc', slug, 'profile', md => `${md.trimEnd()}\n\n**Gender:** ${guessed}\n`);
    gender = guessed;
  }
  const list = npcVoiceList(config, gender);
  if (!list.length) return undefined;
  const kept = (await readEntityMeta(cid, 'npc', slug)).voice;
  if (kept && list.includes(kept)) return kept;
  const picked = list[Math.floor(roll() * list.length)]!;
  await updateEntityMeta(cid, 'npc', slug, m => { m.voice = picked; });
  return picked;
}
