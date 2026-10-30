// Party polls: the game asks, the online party answers (Max, 2026-10-29). Only the server opens one — the DM's call
// (the answer to a puzzle) or a system that needs everyone's say (the rest vote). Who counts is whoever is online right
// now, re-read on every answer, join and disconnect, so someone dropping out never leaves a poll waiting on them.
import { randomUUID } from 'node:crypto';
import type { Poll, PollClosed, PollRule } from 'shared';
import { io, campaignRoom, playerSocketIds, pendingPolls as open } from './state.ts';
import { getHouseRules, listCharacters } from './storage.ts';

export interface PollSpec {
  kind: string;
  question: string;
  options: string[];
  rule: PollRule;
  /** Seconds before it cancels. Unset: the campaign's pollTimeoutSecs. null: never. */
  timeoutSecs?: number | null;
}

export interface PollResult {
  outcome: PollClosed['outcome'];
  winner?: string;
  /** Every answer by character id, with its form — read by an `all` poll's owner (the rest vote's choices). */
  answers: Map<string, { option: string; payload?: unknown }>;
}

export interface OpenPoll { poll: Poll; answers: PollResult['answers']; done: (r: PollResult) => void; timer?: ReturnType<typeof setTimeout> }

const onlineIds = async (cid: string) => (await listCharacters(cid)).filter(c => playerSocketIds.has(c.id)).map(c => c.id);

function tally(p: OpenPoll): Record<string, number> {
  const t = Object.fromEntries(p.poll.options.map(o => [o, 0]));
  for (const a of p.answers.values()) t[a.option] = (t[a.option] ?? 0) + 1;
  return t;
}

function close(cid: string, p: OpenPoll, outcome: PollClosed['outcome'], winner?: string): void {
  clearTimeout(p.timer);
  open.get(cid)?.delete(p.poll.id);
  io.to(campaignRoom(cid)).emit('poll:closed', { id: p.poll.id, kind: p.poll.kind, outcome, ...(winner ? { winner } : {}) });
  p.done({ outcome, ...(winner ? { winner } : {}), answers: p.answers });
}

/** Re-reads who's online, then closes the poll if it's settled, or tells everyone where it stands. */
async function settle(cid: string, p: OpenPoll): Promise<void> {
  const eligible = await onlineIds(cid);
  if (!open.get(cid)?.has(p.poll.id)) return; // closed while listing
  p.poll.eligible = eligible;
  p.poll.voters = [...p.answers.keys()];
  p.poll.tally = tally(p);
  if (!eligible.length) return close(cid, p, 'cancelled');
  const counted = eligible.filter(id => p.answers.has(id));
  if (p.poll.rule === 'all') {
    if (counted.length === eligible.length) return close(cid, p, 'decided');
  } else {
    const votes = Object.fromEntries(p.poll.options.map(o => [o, counted.filter(id => p.answers.get(id)!.option === o).length]));
    const winner = p.poll.options.find(o => votes[o]! > eligible.length / 2);
    if (winner) return close(cid, p, 'decided', winner);
    // Everyone answered and nobody holds a majority (a tie): nothing more can change it.
    if (counted.length === eligible.length) return close(cid, p, 'cancelled');
  }
  io.to(campaignRoom(cid)).emit('poll:update', p.poll);
}

/** Opens a poll for the campaign's online party; resolves when it's decided or cancelled. */
export async function openPoll(cid: string, spec: PollSpec): Promise<PollResult> {
  const secs = spec.timeoutSecs === undefined ? (await getHouseRules(cid)).pollTimeoutSecs : spec.timeoutSecs;
  return new Promise(resolve => {
    const p: OpenPoll = {
      poll: { id: randomUUID(), kind: spec.kind, question: spec.question, options: spec.options, rule: spec.rule, expiresAt: secs === null ? null : Date.now() + secs * 1000, eligible: [], voters: [], tally: {} },
      answers: new Map(),
      done: resolve,
    };
    if (secs !== null) p.timer = setTimeout(() => close(cid, p, 'cancelled'), secs * 1000);
    if (!open.has(cid)) open.set(cid, new Map());
    open.get(cid)!.set(p.poll.id, p);
    void onlineIds(cid).then(eligible => {
      p.poll.eligible = eligible;
      p.poll.tally = tally(p);
      io.to(campaignRoom(cid)).emit('poll:open', p.poll);
      if (!eligible.length) close(cid, p, 'cancelled');
    });
  });
}

/** The campaign's open poll of this kind, if any — so a second ask joins the first instead of opening another. */
export const openPollOf = (cid: string, kind: string): Poll | undefined =>
  [...open.get(cid)?.values() ?? []].find(p => p.poll.kind === kind)?.poll;

export async function answerPoll(cid: string, pollId: string, charId: string, option: string, payload?: unknown): Promise<void> {
  const p = open.get(cid)?.get(pollId);
  if (!p || !p.poll.options.includes(option)) return;
  p.answers.set(charId, { option, ...(payload !== undefined ? { payload } : {}) });
  await settle(cid, p);
}

export async function retractAnswer(cid: string, pollId: string, charId: string): Promise<void> {
  const p = open.get(cid)?.get(pollId);
  if (p?.answers.delete(charId)) await settle(cid, p);
}

/** Someone joined or left: every open poll re-counts who's online. */
export async function recountPolls(cid: string): Promise<void> {
  for (const p of [...open.get(cid)?.values() ?? []]) await settle(cid, p);
}
