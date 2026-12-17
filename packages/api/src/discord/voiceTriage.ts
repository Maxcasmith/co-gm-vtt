import { aiAllowed, type ChatPayload } from 'shared';
import { getConfig, getWorldMeta, listCharacters, placeNameKey, readChatLog, readEntity, readQuests, readWorldMap, slugify, writeCampaignFile } from '@/storage.ts';
import { getFeatureProvider, getFeatureProviderOr, type StoryProviderAdapter } from '@/providers/index.ts';
import { processVdmResponse, type TagEffect } from '@/tag-processor.ts';
import { applyEffects } from '@/effects.ts';
import { digestNpc, ensureNpc } from '@/session-processor/npcMemory.ts';
import { planningStream } from '@/planningProgress.ts';
import { readEvents } from '@/storyEvents/store.ts';
import { eventLines } from '@/storyEvents/context.ts';
import { stripTranscript } from './strip.ts';
import { readLines, saveAggregated } from './voiceStore.ts';

// Voice triage (docs/CO-GM.md "Discord bot"). The bot's saved parts are aggregated into the lines the notes need, in
// the chat log's own shape, and saved (aggregateVoice); triage then merges those into the chat log by time, so the same
// triage as any session — and next session's recap, which reads the archived log — read them with the rest. Talk on
// the call never went through the live DM, so none of its record-keeping tags fired: the record pass writes those
// afterwards, and only those — never a reward, a quest closed (that pays XP) or the clock moved. The table's own
// controls, or the DM's own tags, settle those.

/** The aggregation step: a recorded session's lines, stripped (with Discord Recordings on) to what the notes need, saved as
 * chat log lines for triage. Run again, it aggregates again from the same saved parts. */
export async function aggregateVoice(cid: string, sessionId: string): Promise<ChatPayload[]> {
  const [config, meta, voice] = await Promise.all([getConfig(), getWorldMeta(cid), readLines(cid, sessionId)]);
  const lines = voice.length && aiAllowed(meta, 'transcriptStrip')
    ? await stripTranscript(cid, voice, getFeatureProviderOr(config, 'transcriptStrip', getFeatureProvider(config, 'sessionTriage', 'discordRecordings')))
    : voice;
  const spoken: ChatPayload[] = lines.map(l => ({ text: l.text, senderName: l.who, timestamp: l.at }));
  await saveAggregated(cid, sessionId, spoken);
  return spoken;
}

/** Merges aggregated lines into the chat log by when each was said, before triage reads it. */
export async function mergeVoice(cid: string, spoken: ChatPayload[]): Promise<void> {
  const merged = [...await readChatLog(cid), ...spoken].sort((a, b) => a.timestamp - b.timestamp);
  await writeCampaignFile(cid, 'chat.json', JSON.stringify(merged, null, 2));
}

const RECORD_EFFECTS: ReadonlySet<TagEffect['type']> = new Set([
  'scene_build', 'npc_build', 'scene_state', 'npc_state', 'npc_met', 'npc_rel',
  'quest_add', 'quest_reveal', 'quest_update', 'event_learned', 'event_add', 'event_cancel', 'rumor', 'nemesis_retire',
]);

/** The record-keeping effects only. */
export const recordsOnly = (effects: TagEffect[]) => effects.filter(e => RECORD_EFFECTS.has(e.type));

/** The lines around each time `name` (or their first name) comes up — an NPC's part of a whole session. */
export function aroundMentions(log: ChatPayload[], name: string, pad = 6, cap = 120): ChatPayload[] {
  const words = [name, name.split(/\s+/)[0]!].map(w => w.toLowerCase());
  const near = new Set<number>();
  log.forEach((m, i) => {
    const text = ` ${m.text.toLowerCase()} `;
    if (!words.some(w => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text))) return;
    for (let j = Math.max(0, i - pad); j <= Math.min(log.length - 1, i + pad); j++) near.add(j);
  });
  return [...near].sort((a, b) => a - b).slice(-cap).map(i => log[i]!);
}

interface RecordContext { transcript: string; heroes: string[]; people?: string[]; places?: string[]; quests: string[]; hooks: string[]; events: string[] }

export function buildRecordPrompt({ transcript, heroes, people = [], places = [], quests, hooks, events }: RecordContext): string {
  const list = (xs: string[]) => xs.length ? xs.map(x => x.startsWith('- ') ? x : `- ${x}`).join('\n') : '(none)';
  return `You keep the records of a tabletop roleplaying campaign. This session was played aloud, so nothing was written down as it happened. Read the session log and write the record tags below for everything that happened in it — the same tags the game's narrator writes during play.

Heroes: ${heroes.join(', ') || '(none)'}
People already on file:
${list(people)}
Places already on file:
${list(places)}
Open quests (id: name):
${list(quests)}
Quests the party has not found yet (id: name):
${list(hooks)}
World events (id: when — what):
${list(events)}

Tags, one per line:
[[NPC_MET:NPC Name|Hero, Hero]] — a hero spoke with this person. One per person, listing every hero who was there.
[[NPC_REL:NPC Name|Hero Name|+10|short reason]] — what a hero said or did changed how this person feels about them: ±5 a nudge, ±10 to ±20 a real moment.
[[NPC_BUILD:NPC Name|Male or Female:what was learned about them]] — who they are, what they look like, what they do or want.
[[NPC_STATE:NPC Name:where they are and what they are doing when the session ends]]
[[SCENE_BUILD:Place Name:physical details described]]
[[SCENE_STATE:Place Name:who is there and what is going on when the session ends]]
[[QUEST_ADD:quest-id|Quest Name|what the party took on]] — a quest from the not-found list the party took up. Use its id.
[[QUEST_UPDATE:quest-id|what happened on it, one sentence]] — progress on an open quest, including finishing or failing it.
[[QUEST_REVEAL:quest-id]] — the giver told the party the real job behind a posted notice.
[[RUMOR:Place Name:where it lies, if said]] — someone told the party about a place.
[[EVENT_ADD:HH:MM|day|Place or person name|what will be true there then]] — someone fixed a time; day 0 is the session's own day.
[[EVENT_CANCEL:event-id]] — the party stopped a listed event.
[[EVENT_LEARNED:event-id]] — the party found out when and where a listed event happens.
[[NEMESIS_RETIRE:Nemesis Name]] — a nemesis is gone from the story for good.

Write a tag only for what the log shows happened in the story. A person or place on file above is written with that exact name, even where the log calls them something else; anyone or anywhere else, the name as said. Ids only from the lists above. No other tags, no other text.

Session log:
${transcript}`;
}

/** The name to give the record pass for a file, so a tag written with it lands on that file: its own name when that
 * maps back to the file (an NPC by its exact slug, a place loosely as every location write does), else the slug's words. */
export function fileName(type: 'npc' | 'location', slug: string, content: string | null): string {
  const own = content?.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? content?.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const fits = own && (type === 'npc' ? slugify(own) === slug : placeNameKey(own) === placeNameKey(slug));
  return fits ? own : slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export type OnFile = { type: 'npc' | 'location'; slug: string };

/** Writes the record tags the session's talk earned. `onFile`: the people and places this session already has files for
 * (named in it, or written by triage just before), so the tags land on those, not on new files under another name. NPC
 * memory is read from the lines around each NPC, not the last minutes of the log (npcMemory.ts digestNpc), and is
 * written before the log is archived. */
export async function recordVoice(cid: string, transcript: string, provider: StoryProviderAdapter, onFile: OnFile[] = []): Promise<void> {
  const [heroes, open, hooks, events, map] = await Promise.all([
    listCharacters(cid), readQuests(cid, ['open']), readQuests(cid, ['undiscovered']), readEvents(cid), readWorldMap(cid),
  ]);
  const unique = [...new Map(onFile.map(f => [`${f.type}:${f.slug}`, f])).values()];
  const named = await Promise.all(unique.map(async f => ({ ...f, name: fileName(f.type, f.slug, await readEntity(cid, f.type, f.slug)) })));
  const prompt = buildRecordPrompt({
    transcript,
    heroes: heroes.map(c => c.name),
    people: named.filter(f => f.type === 'npc').map(f => f.name),
    places: named.filter(f => f.type === 'location').map(f => f.name),
    quests: open.map(q => `${q.id}: ${q.name}`),
    hooks: hooks.map(q => `${q.id}: ${q.name}`),
    events: eventLines(events, map),
  });
  const raw = await planningStream(cid, 'voiceRecords', 'Writing up the call', provider, prompt);
  const kept = recordsOnly((await processVdmResponse(raw, provider)).effects);
  await applyEffects(cid, kept.filter(e => e.type !== 'npc_met'), 'all');
  const log = await readChatLog(cid);
  const names = new Set(heroes.map(c => c.name));
  for (const met of kept) {
    if (met.type !== 'npc_met') continue;
    const slug = await ensureNpc(cid, met.npcName, 'all');
    await digestNpc(cid, slug, met.npcName, met.participants.filter(p => names.has(p)), 'all', aroundMentions(log, met.npcName));
  }
}
