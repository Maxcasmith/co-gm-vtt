import { answerPoll, retractAnswer } from '../polls.ts';
import type { JoinContext } from './context.ts';

/** Answers to party polls (polls.ts) — always as the socket's own character. */
export function registerPollHandlers(ctx: JoinContext): void {
  ctx.socket.on('poll:vote', ({ pollId, option, payload }) => { void answerPoll(ctx.campaignId, pollId, ctx.charId, option, payload); });
  ctx.socket.on('poll:retract', ({ pollId }) => { void retractAnswer(ctx.campaignId, pollId, ctx.charId); });
}
