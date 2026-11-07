// The first time the party talks with someone who has no NPC file, one small call reads what the world's notes say
// (world.md, the region and the town — what the DM already reads) and asks whether they describe this one. If they do,
// the NPC is filed under the name the notes give, with a short profile from the notes: who they are, what they want
// right now, what they'd take instead, how they talk — so the DM plays them from the notes, not from scraps (Max,
// 2026-11-06: a creature named only in the world's lore was improvised and argued against its own request). Someone the
// notes don't describe ("the stable hand") is left as before: nothing decided up front, their bio fills in from the
// narration (npcNaming.ts).
import type { GroupColor } from 'shared';
import { getConfig, readCampaignFile, readEntity, readManifest, readWorldMap, writeEntityPart } from '@/storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '@/providers/index.ts';
import { groupTrack, readChatContext, sceneFor, type ChatAudience } from '@/partyGroups.ts';
import { trackHex } from '@/worldMap.ts';
import { regionContext } from '@/session-processor/entitySummaries.ts';
import { toSlug } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';
import { markSpeaksCommon } from '@/session-processor/npcMemory.ts';

/** Names already asked about and not found in the notes — never asked twice in a process. */
const notInNotes = new Set<string>();

/** The name to talk with: the notes' name for this one (filed with a profile) or, when the notes don't describe them,
 * the name as given. Free when they already have a file. */
export async function firstMeeting(cid: string, who: string, tracks: GroupColor[] | null, audience: ChatAudience): Promise<string> {
  const key = `${cid}:${toSlug(who)}`;
  if (notInNotes.has(key) || await readEntity(cid, 'npc', toSlug(who))) return who;
  try {
    const notes = await worldNotes(cid, tracks);
    if (!notes) return who;
    const chat = (await readChatContext(cid, audience)).slice(-4).map(m => `${m.senderName}: ${m.text.replace(/\[\[[^\]]*\]\]/g, '').trim()}`).join('\n');
    const config = await getConfig();
    const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
    const raw = await provider.chat(MEETING_RULES, [{ role: 'user', content: `${notes}\n\n## Recent chat\n${chat}\n\n## The one they're talking with\n"${who}"` }], { name: 'first_meeting', schema: MEETING_SCHEMA });
    const got = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { found?: boolean; name?: string; profile?: string };
    const name = got.found && got.name?.trim() ? got.name.trim() : null;
    if (!name || !got.profile?.trim()) { notInNotes.add(key); return who; }
    // Already filed under the notes' name (a townsperson called by their job): talk with that one, write nothing.
    if (!(await readEntity(cid, 'npc', toSlug(name)))) {
      await writeEntityPart(cid, 'npc', toSlug(name), 'profile', `# ${name}\n\n${got.profile.trim()}\n`);
      await markSpeaksCommon(cid, toSlug(name));
      console.log(`[talk] ${who} is ${name}, from the world's notes`);
    }
    return name;
  } catch (err) {
    logError('firstMeeting', err);
    return who;
  }
}

/** What the DM reads of the world here: world.md up to its hooks, then the region and town (regionContext). */
export async function worldNotes(cid: string, tracks: GroupColor[] | null): Promise<string> {
  const world = ((await readCampaignFile(cid, 'world.md')) ?? '').split(/^## Hooks/m)[0]!.trim().slice(0, 3000);
  const map = await readWorldMap(cid);
  const manifest = await readManifest(cid);
  const local = map && manifest ? await regionContext(cid, map, trackHex(map, await groupTrack(cid, tracks)), (await sceneFor(cid, manifest, tracks)).currentLocation) : [];
  return [world && `## The world\n${world}`, ...local.map(l => l.slice(0, 4000))].filter(Boolean).join('\n\n');
}

export const MEETING_RULES = `A tabletop RPG party has just started talking with someone. You get the world's notes for where they are, the recent chat, and what the party calls that one. Decide whether the notes describe this one — by name, or by what they are and where they are (the notes may name someone the chat only describes).
- found: true only when the notes clearly describe this one. A role the notes never pin to anyone (a guard, a stable hand, a carter) is false.
- name: their name exactly as the notes give it; "" when found is false.
- profile: 3 to 5 short plain lines, only from the notes, nothing added: who they are; what they want from the people here right now, as one concrete thing; what else they would take instead, if the notes say; how they speak. "" when found is false.
Answer as JSON.`;

export const MEETING_SCHEMA = {
  type: 'object',
  properties: { found: { type: 'boolean' }, name: { type: 'string' }, profile: { type: 'string' } },
  required: ['found', 'name', 'profile'],
  additionalProperties: false,
};
