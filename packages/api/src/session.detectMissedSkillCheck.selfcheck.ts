// Runnable check for detectMissedSkillCheck: `tsx src/session.detectMissedSkillCheck.selfcheck.ts`
// from packages/api. No test framework in this repo — see doorUnlock.selfcheck.ts for the pattern.
import type { ChatPayload, CheckRequest } from 'shared';
import { detectMissedSkillCheck } from './session.ts';

function msg(senderName: string, text: string): ChatPayload {
  return { senderName, text, timestamp: Date.now() };
}

// Reproduces the observed miss: player explicitly asks for an Insight check, DM's own tags
// produced none — should synthesize the missing request.
const [missed] = detectMissedSkillCheck(
  [msg('Dalia', 'I want to insight check this man, does he look like trouble?')],
  [],
);
if (!missed || missed.player !== 'Dalia' || missed.skill !== 'Insight' || missed.type !== 'check') {
  throw new Error(`expected a synthesized Insight check for Dalia, got ${JSON.stringify(missed)}`);
}

// DM already emitted the tag (checkRequests non-empty for this player+skill) — must not duplicate.
const notDuplicated = detectMissedSkillCheck(
  [msg('Dalia', 'Can I make a Perception check?')],
  [{ player: 'Dalia', skill: 'Perception', type: 'check' } as CheckRequest],
);
if (notDuplicated.length) throw new Error(`expected no duplicate request, got ${JSON.stringify(notDuplicated)}`);

// No skill named — nothing to synthesize.
const noSkill = detectMissedSkillCheck([msg('Dalia', 'I approach the widow and ask about the coal yard.')], []);
if (noSkill.length) throw new Error(`expected no request without a named skill, got ${JSON.stringify(noSkill)}`);

// The DM's own narration mentions a skill+check but isn't the player asking — must be ignored
// (only player lines after the DM's last line are considered).
const dmNarrationIgnored = detectMissedSkillCheck(
  [msg('Dalia', 'I search the room.'), msg('Virtual DM', 'That would call for an Investigation check.')],
  [],
);
if (dmNarrationIgnored.length) throw new Error(`expected DM's own narration to be ignored, got ${JSON.stringify(dmNarrationIgnored)}`);

// Batched turn: Gabriel asks for a check, then Bjorn speaks before the DM replies — Gabriel's
// check must still be found, and a line from before the DM's last reply must not be.
const batched = detectMissedSkillCheck(
  [
    msg('Bjorn', 'Can I make a Perception check?'),
    msg('Virtual DM', 'You see nothing unusual.'),
    msg('Gabriel', 'I want to make an Insight check on the innkeeper.'),
    msg('System', 'Gabriel rolls 14'),
    msg('Bjorn', 'I head for the stairs.'),
  ],
  [],
);
if (batched.length !== 1 || batched[0]!.player !== 'Gabriel' || batched[0]!.skill !== 'Insight') {
  throw new Error(`expected only Gabriel's Insight check from the batch, got ${JSON.stringify(batched)}`);
}

console.log('detectMissedSkillCheck selfcheck: OK — synthesizes a missing request, skips duplicates, skips no-skill and DM-authored lines, finds checks across a batched turn.');
