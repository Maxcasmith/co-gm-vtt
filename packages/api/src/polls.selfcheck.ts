// `LLM_STUB=1 tsx src/polls.selfcheck.ts` from packages/api. Party polls (polls.ts): majority decides early, a tie or
// a timeout cancels, `all` waits for everyone online, and someone leaving is no longer waited on.
import assert from 'node:assert';
import { deleteCampaign, writeCharacter } from './storage.ts';
import { playerSocketIds } from './state.ts';
import { answerPoll, openPoll, openPollOf, recountPolls, retractAnswer } from './polls.ts';
import { leaveVote } from './dungeon/exitRoute.ts';

const SLUG = '__selfcheck-polls__';
const ids = ['ava', 'bo', 'cy'];
const tick = () => new Promise(r => setTimeout(r, 20));

async function main() {
  for (const id of ids) { await writeCharacter(SLUG, id, { id, name: id, campaignId: SLUG, inventory: [] } as never); playerSocketIds.set(id, `sock-${id}`); }

  // Majority: two of three say yes — decided without waiting for the third.
  const yes = openPoll(SLUG, { kind: 'answer', question: 'Tell us?', options: ['Yes', 'No'], rule: 'majority' });
  await tick();
  const id1 = openPollOf(SLUG, 'answer')!.id;
  await answerPoll(SLUG, id1, 'ava', 'Yes');
  await answerPoll(SLUG, id1, 'bo', 'No');
  await retractAnswer(SLUG, id1, 'bo');
  await answerPoll(SLUG, id1, 'bo', 'Yes');
  assert.deepStrictEqual(await yes.then(r => [r.outcome, r.winner]), ['decided', 'Yes']);

  // A tie with everyone answered cancels (cy offline: two eligible, one each way).
  playerSocketIds.delete('cy');
  const tie = openPoll(SLUG, { kind: 'answer', question: 'Tell us?', options: ['Yes', 'No'], rule: 'majority' });
  await tick();
  const id2 = openPollOf(SLUG, 'answer')!.id;
  await answerPoll(SLUG, id2, 'ava', 'Yes');
  await answerPoll(SLUG, id2, 'bo', 'No');
  assert.strictEqual((await tie).outcome, 'cancelled');

  // Timeout cancels.
  const late = openPoll(SLUG, { kind: 'answer', question: 'Tell us?', options: ['Yes', 'No'], rule: 'majority', timeoutSecs: 0.05 });
  assert.strictEqual((await late).outcome, 'cancelled');

  // all: waits for everyone online; bo leaving settles it on ava's answer, payload kept.
  const rest = openPoll(SLUG, { kind: 'rest', question: 'Rest', options: ['answer'], rule: 'all', timeoutSecs: null });
  await tick();
  const id3 = openPollOf(SLUG, 'rest')!.id;
  await answerPoll(SLUG, id3, 'ava', 'answer', { resting: true });
  assert.ok(openPollOf(SLUG, 'rest'), 'still waiting on bo');
  playerSocketIds.delete('bo');
  await recountPolls(SLUG);
  const r = await rest;
  assert.strictEqual(r.outcome, 'decided');
  assert.deepStrictEqual(r.answers.get('ava')?.payload, { resting: true });

  // Leaving a dungeon (ava alone online): the first ask opens the vote, a second is ignored, No closes it without
  // leaving, and the next ask opens a fresh one — whose Yes leaves, once.
  let left = 0;
  const leave = async () => { left++; };
  assert.match(leaveVote(SLUG, 'all', leave), /voting/);
  await tick();
  assert.match(leaveVote(SLUG, 'all', leave), /already open/);
  await answerPoll(SLUG, openPollOf(SLUG, 'dungeon-leave')!.id, 'ava', 'No');
  await tick();
  assert.ok(!openPollOf(SLUG, 'dungeon-leave') && left === 0, 'No: stays, vote reset');
  assert.match(leaveVote(SLUG, 'all', leave), /voting/);
  await tick();
  await answerPoll(SLUG, openPollOf(SLUG, 'dungeon-leave')!.id, 'ava', 'Yes');
  await tick();
  assert.strictEqual(left, 1, 'Yes: leaves');

  // Leaving a town: its own poll kind, named in the question.
  assert.match(leaveVote(SLUG, 'all', leave, { kind: 'town-leave', name: 'Ashford' }), /leaving Ashford/);
  await tick();
  assert.strictEqual(openPollOf(SLUG, 'town-leave')?.question, 'Leave Ashford?');
  await answerPoll(SLUG, openPollOf(SLUG, 'town-leave')!.id, 'ava', 'Yes');
  await tick();
  assert.strictEqual(left, 2, 'town Yes: leaves');
}

main()
  .then(() => console.log('polls selfcheck: OK — majority decides early, ties and timeouts cancel, `all` waits for everyone online and stops waiting on who left, a dungeon leave vote opens once and resets on No, a town leave vote leaves on Yes.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => { for (const id of ids) playerSocketIds.delete(id); await deleteCampaign(SLUG); process.exit(); });
