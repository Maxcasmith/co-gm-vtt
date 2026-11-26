// Run with `tsx src/dmHold.selfcheck.ts` from packages/api.
import assert from 'node:assert/strict';
import type { CheckRequest } from 'shared';
import { beginTurn, endTurn, flushHold, heldTurn, holdLine, holdReply, turnsView, MAX_PLAYER_TURNS, type HeldReply } from './dmHold.ts';

function reply(sent: string[], text: string, senderName = 'Virtual DM', checkRequests: CheckRequest[] = []): HeldReply {
  return { postedAt: sent.length, text, senderName, checkRequests, send: async t => { sent.push(t); } };
}
const noLog = async () => 99;

// One turn: its reply goes out as it was, no blend, then its held line.
{
  const sent: string[] = [];
  const t = beginTurn('a', true);
  await heldTurn.run('a', async () => { assert.equal(holdLine(() => sent.push('line')), true); });
  holdReply('a', reply(sent, 'The door opens. [[CLOCK:5]]'));
  assert.equal(endTurn('a', t), true);
  let blended = false;
  await flushHold('a', async () => { blended = true; return 'x'; }, noLog);
  assert.equal(blended, false);
  assert.deepEqual(sent, ['The door opens. [[CLOCK:5]]', 'line']);
  // The hold is gone: a late line goes out at once.
  assert.equal(heldTurn.run('a', () => holdLine(() => {})), false);
}

// Three turns, one voice: not flushed until the last ends; blended once, tags stripped, checks merged.
{
  const sent: string[] = [];
  const checks: CheckRequest[][] = [];
  const turns = [beginTurn('b', true), beginTurn('b', true), beginTurn('b', false)];
  const check = { player: 'P', skill: 'Insight', type: 'check' } as CheckRequest;
  for (const [i, t] of turns.entries()) {
    holdReply('b', { ...reply(sent, `Reply ${i} [[X]]`, 'Virtual DM', [check]), send: async (t2, c) => { sent.push(t2); checks.push(c); } });
    assert.equal(endTurn('b', t), i === 2);
  }
  let gotTexts: string[] = [];
  let replaced: number[] = [];
  const at = await flushHold('b', async texts => { gotTexts = texts; return 'Blended.'; }, async ts => { replaced = ts; return 42; });
  assert.ok(gotTexts.length === 3 && gotTexts.every((t, i) => t.startsWith(`Reply ${i}`) && !t.includes('[[')));
  assert.equal(replaced.length, 3);
  assert.equal(at, 42);
  assert.deepEqual(sent, ['Blended.']);
  assert.deepEqual(checks, [[check]]);
}

// Two voices, or a failed blend: each reply in order, raw.
{
  const sent: string[] = [];
  const [t1, t2] = [beginTurn('c', true), beginTurn('c', true)];
  holdReply('c', reply(sent, 'one'));
  holdReply('c', reply(sent, 'two', 'Mira (Virtual DM)'));
  endTurn('c', t1); endTurn('c', t2);
  await flushHold('c', async () => 'never', noLog);
  assert.deepEqual(sent, ['one', 'two']);

  const sent2: string[] = [];
  const [u1, u2] = [beginTurn('d', true), beginTurn('d', true)];
  holdReply('d', reply(sent2, 'one'));
  holdReply('d', reply(sent2, 'two'));
  endTurn('d', u1); endTurn('d', u2);
  await flushHold('d', async () => { throw new Error('down'); }, noLog);
  assert.deepEqual(sent2, ['one', 'two']);
}

// Lock: only player turns still waiting count.
{
  const ts = Array.from({ length: MAX_PLAYER_TURNS }, () => beginTurn('e', true));
  beginTurn('e', false);
  assert.equal(turnsView('e').locked, true);
  endTurn('e', ts[0]!);
  assert.deepEqual(turnsView('e'), { turns: [true, false, false, false], locked: false });
}

console.log('dmHold selfcheck ok');
