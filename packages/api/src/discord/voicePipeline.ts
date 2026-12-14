import { processSession, type ProcessResult } from '@/session-processor/index.ts';
import { appendNote } from '@/storage.ts';
import { io, campaignRoom } from '@/state.ts';
import { emitQuests } from '@/quests/questLog.ts';
import { logError } from '@/logger.ts';
import { aggregateVoice } from './voiceTriage.ts';
import { isRecorded, readAggregated, removeSession } from './voiceStore.ts';

// A recorded session after its end (docs/CO-GM.md "Discord bot"): aggregate the bot's saved parts, triage them with the
// session's chat, clean the files up. Outside development the bot's END OF SCRIPT mark runs all three in a row; in
// development nothing runs by itself and each step is run by hand (routes.ts dev routes, voiceDev.ts), so a recording
// can be aggregated again and again against different models.

const DEV = () => process.env.NODE_ENV === 'development';

/** How long a recorded session's end waits for the bot's END mark before triage runs on whatever parts came. */
export const END_WAIT_MS = 30 * 60 * 1000;

/** Tells the table what session-end triage did: the System line, the Virtual DM's notes, the quest log. */
export async function reportSession(cid: string, result: ProcessResult): Promise<void> {
  const names = [...(result.updated ?? []), ...(result.created ?? []), ...(result.cascaded ?? [])];
  const text = result.skipped
    ? 'Session ended — no chat to process.'
    : `Session ended — notes updated: ${names.join(', ') || 'nothing new'}`;
  io.to(campaignRoom(cid)).emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
  await emitQuests(cid);
  for (const noteText of result.notes ?? []) {
    try {
      const payload = { text: noteText, authorName: 'Virtual DM', timestamp: Date.now() };
      await appendNote(cid, payload);
      io.to(campaignRoom(cid)).emit('note:added', payload);
    } catch (err) { logError('discord/voicePipeline:note', err); }
  }
}

export const aggregate = (cid: string, sessionId: string) => aggregateVoice(cid, sessionId);

/** Triage reads the aggregated lines with the session's chat, the same triage as a session with no call. */
export async function triage(cid: string, sessionId: string): Promise<ProcessResult> {
  const lines = await readAggregated(cid, sessionId);
  if (!lines) throw new Error(`Session ${sessionId} isn't aggregated yet`);
  const result = await processSession(cid, lines);
  await reportSession(cid, result);
  return result;
}

export const cleanup = (cid: string, sessionId: string) => removeSession(cid, sessionId);

const fallbacks = new Map<string, NodeJS.Timeout>();
const running = new Set<string>();
const keyOf = (cid: string, sessionId: string) => `${cid}/${sessionId}`;

/** Aggregate, triage, clean up: once per session, however many times it's asked. */
async function runAll(cid: string, sessionId: string): Promise<void> {
  const key = keyOf(cid, sessionId);
  clearTimeout(fallbacks.get(key));
  fallbacks.delete(key);
  if (running.has(key) || !(await isRecorded(cid, sessionId))) return;
  running.add(key);
  try {
    await aggregate(cid, sessionId);
    await triage(cid, sessionId);
    await cleanup(cid, sessionId);
  } catch (err) {
    logError('discord/voicePipeline', err);
  } finally {
    running.delete(key);
  }
}

/** endSession: a recorded session's triage waits for the bot's END mark; true when this session is one. */
export async function holdForVoice(cid: string, sessionId: string): Promise<boolean> {
  if (!(await isRecorded(cid, sessionId))) return false;
  if (DEV()) return true;
  // shortcut: the fallback lives in memory, so a restart mid-wait leaves the session's files until the bot's END comes
  // (Laterbase "Co-GM Discord bot").
  fallbacks.set(keyOf(cid, sessionId), setTimeout(() => void runAll(cid, sessionId), END_WAIT_MS));
  return true;
}

/** The bot's END OF SCRIPT mark is saved: outside development, the session goes on to triage now. */
export async function onEndMark(cid: string, sessionId: string): Promise<void> {
  if (DEV()) return;
  await runAll(cid, sessionId);
}

/** Tests: forget every fallback timer. */
export function clearVoiceFallbacks(): void {
  for (const t of fallbacks.values()) clearTimeout(t);
  fallbacks.clear();
}
