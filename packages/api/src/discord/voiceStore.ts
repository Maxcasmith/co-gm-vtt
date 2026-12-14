import path from 'node:path';
import type { ChatPayload, VoiceLine } from 'shared';
import { campaignDir, readCampaignFile, writeCampaignFile } from '@/storage.ts';
import { getTextStore } from '@/storage/index.ts';

// A recorded session's files (docs/CO-GM.md "Discord bot"), in campaigns/<game>/voice/<session>/: the bot's start mark,
// its parts as it sends them, its END OF SCRIPT mark (how many parts there were), and the aggregated lines triage reads.
// Files, not memory, so a restart between the session's end and its triage loses nothing. Play state: a saved adventure
// drops the folder (adventures/storage.ts); outside development it's removed once triage is done (voicePipeline.ts).

/** A session id as it may appear in a path: what sessionStart.ts makes, never `..` or a slash. */
export const SESSION_ID = /^[\w-]{1,80}$/;

const dirOf = (sessionId: string) => path.join('voice', sessionId);
const partName = (n: number) => `part-${String(n).padStart(4, '0')}.json`;
const read = async <T>(cid: string, sessionId: string, file: string): Promise<T | null> => {
  const raw = await readCampaignFile(cid, path.join(dirOf(sessionId), file));
  return raw === null ? null : JSON.parse(raw) as T;
};
const write = (cid: string, sessionId: string, file: string, value: unknown) =>
  writeCampaignFile(cid, path.join(dirOf(sessionId), file), JSON.stringify(value, null, 2));

export const markStarted = (cid: string, sessionId: string) => write(cid, sessionId, 'started.json', { startedAt: Date.now() });
export const isRecorded = async (cid: string, sessionId: string) => (await read(cid, sessionId, 'started.json')) !== null;

/** Part `n` (from 1). Sent again (a retry), it's the same part written over. */
export const savePart = (cid: string, sessionId: string, n: number, lines: VoiceLine[]) => write(cid, sessionId, partName(n), lines);

export const markEnded = (cid: string, sessionId: string, parts: number) => write(cid, sessionId, 'end.json', { parts, endedAt: Date.now() });
export const endOf = (cid: string, sessionId: string) => read<{ parts: number }>(cid, sessionId, 'end.json');

const partNumbers = async (cid: string, sessionId: string) =>
  (await getTextStore().list(path.join(campaignDir(cid), dirOf(sessionId))))
    .map(f => /^part-(\d+)\.json$/.exec(f)?.[1]).filter((n): n is string => !!n).map(Number);

/** The highest part saved so far (0 for none): a bot restarted mid-session carries on after it. */
export const lastPart = async (cid: string, sessionId: string) => Math.max(0, ...await partNumbers(cid, sessionId));

/** Parts 1..`parts` not saved yet. */
export async function missingParts(cid: string, sessionId: string, parts: number): Promise<number[]> {
  const have = new Set(await partNumbers(cid, sessionId));
  return Array.from({ length: parts }, (_, i) => i + 1).filter(n => !have.has(n));
}

/** Every saved part's lines, by when each was said: clips finish transcribing out of order, across parts too. */
export async function readLines(cid: string, sessionId: string): Promise<VoiceLine[]> {
  const parts = await Promise.all((await partNumbers(cid, sessionId)).map(n => read<VoiceLine[]>(cid, sessionId, partName(n))));
  return parts.flatMap(p => p ?? []).sort((a, b) => a.at - b.at);
}

/** The lines the notes need, in the chat log's own shape: what triage reads. */
export const saveAggregated = (cid: string, sessionId: string, lines: ChatPayload[]) => write(cid, sessionId, 'aggregated.json', lines);
export const readAggregated = (cid: string, sessionId: string) => read<ChatPayload[]>(cid, sessionId, 'aggregated.json');

export const removeSession = (cid: string, sessionId: string) => getTextStore().deletePrefix(path.join(campaignDir(cid), dirOf(sessionId)));

export interface VoiceSessionStatus { sessionId: string; parts: number; ended: boolean; aggregated: boolean }

/** Each recorded session still on disk and how far it has got. */
export async function listSessions(cid: string): Promise<VoiceSessionStatus[]> {
  const ids = (await getTextStore().list(path.join(campaignDir(cid), 'voice'))).filter(id => SESSION_ID.test(id));
  return Promise.all(ids.map(async sessionId => ({
    sessionId,
    parts: (await partNumbers(cid, sessionId)).length,
    ended: (await endOf(cid, sessionId)) !== null,
    aggregated: (await readAggregated(cid, sessionId)) !== null,
  })));
}
