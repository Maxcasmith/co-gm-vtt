// First contact builds the NPC (Max, 2026-11-27): the first time anyone communicates with someone who has no NPC file —
// the party starts talking with them, the DM enters a talk with them, or the DM speaks as them — one small call reads
// the recent chat and what the DM reads of the world (world.md up to its hooks, the region and the town) and writes their
// bare record before their reply: their name (one of their own when the party only had a description), their gender,
// species and age from how the story describes them, the town they were met in, and only what the chat or notes
// already say about them.
// Someone the world's notes describe is filed under the notes' name with a short profile from them. The voice is picked
// from their gender (npcVoice.ts). Everything learned after that is added in the background (NPC_BUILD notes).
import type { GroupColor } from 'shared';
import { trackTown } from 'shared';
import { getConfig, readCampaignFile, readEntity, readManifest, readWorldMap, updateEntityMeta, updateEntityPart, writeEntityPart } from '@/storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '@/providers/index.ts';
import { groupTrack, readChatContext, sceneFor, type ChatAudience } from '@/partyGroups.ts';
import { trackHex } from '@/worldMap.ts';
import { regionContext } from '@/session-processor/entitySummaries.ts';
import { toSlug } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';
import { isPlaceholder } from '@/session-processor/npcNaming.ts';
import { asGender, npcVoice, profileGender, textGender } from '@/npcVoice.ts';
import { npcPortrait } from '@/npcPortrait.ts';

const clean = (text: string) => text.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim();

/** What the builder is asked about: the chat so far (plus the DM's reply that brings them in, when there is one), the
 * world's notes, and the town they're in. */
async function context(cid: string, tracks: GroupColor[] | null, audience: ChatAudience, reply: string | undefined) {
  const [notes, log, map] = await Promise.all([worldNotes(cid, tracks), readChatContext(cid, audience), readWorldMap(cid)]);
  const lines = log.slice(-12).map(m => `${m.senderName}: ${clean(m.text)}`);
  if (reply) lines.push(`Virtual DM: ${clean(reply)}`);
  const town = map ? trackTown(map, await groupTrack(cid, tracks)) : null;
  return { notes, chat: lines.join('\n'), town: town ? map?.locations[town]?.name : undefined };
}

/** The bare record: heading, gender, where they were met, and only what's known. */
export function bareProfile(name: string, gender: string | undefined, town: string | undefined, known: string, profile: string, species = '', age = ''): string {
  return [
    `# ${name}`, '',
    ...(gender ? [`**Gender:** ${gender}`] : []),
    ...(species ? [`**Species:** ${species}`] : []),
    ...(age ? [`**Age:** ${age}`] : []),
    ...(town ? [`**Found in:** ${town}`] : []),
    ...(known ? [`**Known:** ${known}`] : []),
    ...(profile ? ['', profile] : []),
  ].join('\n') + '\n';
}

/** Builds `who` on first contact and returns the name to talk with: theirs from the notes, the one the builder gave a
 * described stranger, or `who` as given. Free when they already have a file with a gender. A file with none (a quest
 * plan's giver, a missive's poster, written before anyone met them) is built the same way but only gets its missing
 * lines, keeping its name and everything already there. `reply` is the DM line that speaks as them, when the DM brings
 * them in. `ask` is swapped by the selfcheck. Never throws: a failed call still files a named person (their gender from
 * the chat's own words when it plainly says), and leaves a described stranger as they are. */
export async function firstMeeting(cid: string, who: string, tracks: GroupColor[] | null, audience: ChatAudience, reply?: string, ask?: (system: string, user: string) => Promise<string>): Promise<string> {
  const onFile = await readEntity(cid, 'npc', toSlug(who));
  if (onFile && profileGender(onFile)) return who;
  let ctx: Awaited<ReturnType<typeof context>> | undefined;
  try {
    ctx = await context(cid, tracks, audience, reply);
    const user = meetingInput(ctx.notes, ctx.chat, who);
    const call = ask ?? (async (system: string, content: string) => {
      const config = await getConfig();
      const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
      return provider.chat(system, [{ role: 'user', content }], { name: 'first_meeting', schema: MEETING_SCHEMA });
    });
    const raw = await call(MEETING_RULES, user);
    const got = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { found?: boolean; name?: string; gender?: string; species?: string; age?: string; known?: string; profile?: string };
    const gender = asGender(got.gender) ?? textGender(ctx.chat);
    const fields = { gender, species: got.species?.trim() ?? '', age: got.age?.trim() ?? '', town: ctx.town, known: got.known?.trim() ?? '' };
    if (onFile) { await fill(cid, who, fields); return who; }
    // A described stranger's name must be a name: "Guard" for "the guard" is still the role.
    const role = toSlug(who.replace(/^(the|a|an)\s+/i, ''));
    const given = got.name?.trim();
    // Someone already named keeps that name exactly ("Mother Haldis", never trimmed to "Haldis", which would make a second
    // record next time); only a described stranger, or one the notes name, takes the call's.
    const fresh = given && !isPlaceholder(given) && toSlug(given) !== role ? given : undefined;
    const named = isPlaceholder(who) || got.found ? fresh ?? (isPlaceholder(who) ? undefined : who) : who;
    if (!named) return who;
    const profile = got.found ? got.profile?.trim() ?? '' : '';
    await file(cid, named, gender, ctx.town, profile ? '' : fields.known, profile, fields.species, fields.age);
    return named;
  } catch (err) {
    logError('firstMeeting', err);
    if (isPlaceholder(who)) return who;
    const gender = ctx ? textGender(ctx.chat) : undefined;
    await (onFile ? fill(cid, who, { gender, species: '', age: '', town: ctx?.town, known: '' }) : file(cid, who, gender, ctx?.town, '', '')).catch(e => logError('firstMeeting:file', e));
    return who;
  }
}

/** The builder's message: the world's notes, the recent chat, and what the party calls them (the probe sends the same). */
export const meetingInput = (notes: string, chat: string, who: string) =>
  `${notes ? `${notes}\n\n` : ''}## Recent chat\n${chat}\n\n## The one they're talking with\n"${who}"`;

/** Adds what a record written before contact is missing — gender, species, age, town, what's known — and picks their
 * voice. Never replaces a line that's there (a generated profile's inline Race and Found at count). */
async function fill(cid: string, name: string, f: { gender: string | undefined; species: string; age: string; town: string | undefined; known: string }): Promise<void> {
  const slug = toSlug(name);
  await updateEntityPart(cid, 'npc', slug, 'profile', md => {
    const add = [
      !profileGender(md) && f.gender ? `**Gender:** ${f.gender}` : '',
      !/\*\*(Species|Race):\*\*\s*[^|\s]/.test(md) && f.species ? `**Species:** ${f.species}` : '',
      !/\*\*Age:\*\*/.test(md) && f.age ? `**Age:** ${f.age}` : '',
      !/\*\*Found (in|at):\*\*/.test(md) && f.town ? `**Found in:** ${f.town}` : '',
      !/\*\*Known:\*\*/.test(md) && f.known ? `**Known:** ${f.known}` : '',
    ].filter(Boolean);
    if (!add.length) return md;
    return `${md.trim() ? md.trimEnd() : `# ${name}`}\n\n${add.join('\n')}\n`;
  });
  await npcVoice(cid, name, await getConfig());
  await npcPortrait(cid, slug);
  console.log(`[npc] filled in ${name} on first contact (${f.gender ?? 'gender unknown'})`);
}

/** Writes the record unless one already exists under that name, and picks their voice. */
async function file(cid: string, name: string, gender: string | undefined, town: string | undefined, known: string, profile: string, species = '', age = ''): Promise<void> {
  const slug = toSlug(name);
  if (await readEntity(cid, 'npc', slug)) return;
  await writeEntityPart(cid, 'npc', slug, 'profile', bareProfile(name, gender, town, known, profile, species, age));
  // Met in Common, before they had a file: they speak it from now on (npcLanguages.ts, EntityMeta.speaksCommon).
  await updateEntityMeta(cid, 'npc', slug, m => { m.speaksCommon = true; });
  await npcVoice(cid, name, await getConfig());
  await npcPortrait(cid, slug);
  console.log(`[npc] built ${name} on first contact (${gender ?? 'gender unknown'}${town ? `, ${town}` : ''})`);
}

/** What the DM reads of the world here: world.md up to its hooks, then the region and town (regionContext). */
export async function worldNotes(cid: string, tracks: GroupColor[] | null): Promise<string> {
  const world = ((await readCampaignFile(cid, 'world.md')) ?? '').split(/^## Hooks/m)[0]!.trim().slice(0, 3000);
  const map = await readWorldMap(cid);
  const manifest = await readManifest(cid);
  const local = map && manifest ? await regionContext(cid, map, trackHex(map, await groupTrack(cid, tracks)), (await sceneFor(cid, manifest, tracks)).currentLocation) : [];
  return [world && `## The world\n${world}`, ...local.map(l => l.slice(0, 4000))].filter(Boolean).join('\n\n');
}

export const MEETING_RULES = `A tabletop RPG party is meeting someone for the first time. You get the world's notes for where they are, the recent chat, and what the party calls that one. Write their bare record from what is already known.
- name: their name. The one the chat or the notes already give them; when they have none yet (the party only described them — a guard, a stable hand, a carter), give them a plain, fitting personal name of their own for this world. A name is what people call them, never their job, title or a description: not "Clerk", not "Miller".
- gender: Male or Female. Read it from how the chat and the notes describe them — he or she, man or woman, a word like widow, lad or matron, their name. Only when nothing says, pick one that fits.
- species: their people only, as one or two words — the kind of being they are, never their job or title. The one the chat or the notes give; only when nothing says, pick one that fits this world and where they are.
- age: how old they look, as a few plain words (young, in their middle years, old). Read it from how they're described — grey hair, a child, wrinkled hands; only when nothing says, pick one that fits.
- known: one short line of what the chat or the notes say they are and where — their trade, their place — using only facts the text states. Never add a direction, a detail of the place, a reason or a guess the text does not state; when a fact is only implied, leave it out. "" when nothing says.
- found: true only when the notes clearly describe this one. A role the notes never pin to anyone (a guard, a stable hand, a carter) is false.
- profile: when found, 3 to 5 short plain lines, only from the notes, nothing added: who they are; what they want from the people here right now, as one concrete thing; what else they would take instead, if the notes say; how they speak. "" when found is false.
Answer as JSON.`;

export const MEETING_SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean' }, name: { type: 'string' }, gender: { type: 'string', enum: ['Male', 'Female'] },
    species: { type: 'string' }, age: { type: 'string' }, known: { type: 'string' }, profile: { type: 'string' },
  },
  required: ['found', 'name', 'gender', 'species', 'age', 'known', 'profile'],
  additionalProperties: false,
};
