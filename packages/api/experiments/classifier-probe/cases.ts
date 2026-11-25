// The classifier probe's cases: player lines the autoplay runs (docs/AUTOPLAY-PLAN.md, 2026-11-25) caught the
// classifier — or its backups — getting wrong, verbatim or near it, each with what the game must do with it. One town
// scene (the Weigh House of a Veyr copy) stands behind them all; a case changes only what it needs (who's talked with,
// the chat just before, events pending). Kept apart from run.ts so a new autoplay finding is one line here.
import type { ClassifierScene } from '@/session-processor/actionClassifier.ts';

/** A command the verdict must hold (`want`) or must not (`not`): its fields, any it doesn't list left free. */
export type Shape = Record<string, string>;
export interface Case {
  id: string;
  said: string;
  /** The chat just before, as the classifier is shown it. */
  recent?: string;
  /** Talking with this NPC when the line is said (the game ends the talk first when the line takes leave). */
  talking?: string;
  pending?: string[];
  want?: Shape[];
  not?: Shape[];
  /** The verdict is no game action at all. */
  none?: true;
}

export const BOARD_READ = 'Virtual DM: You see a wooden board with 4 missives pinned to it.';

/** The Weigh House yard: Mara Doss lives here, Oren Beck at the Split Bell; two notices up, one job of Mara's. */
export function baseScene(): ClassifierScene {
  return {
    speaker: 'Penny Thistle', place: 'The Weigh House', town: true,
    carries: { torch: 'Torch', 'potion-of-healing': 'Potion of Healing', rope: 'Hempen Rope' }, usable: ['potion-of-healing'],
    spells: ['Light'], partyNames: ['Penny Thistle'],
    here: [
      { kind: 'board', id: 'board:the-weigh-house', name: 'the missive board' },
      { kind: 'person', id: 'mara-doss', name: 'Mara Doss' },
      { kind: 'place', id: 'candle-court', name: 'Candle Court' },
      { kind: 'place', id: 'the-split-bell', name: 'The Split Bell' },
      { kind: 'offer', id: 'notice:mara-doss', name: 'notice by Mara Doss: DEFEND THE CLAIM — Help me keep the eight blocks of wax from Captain Pell\'s guards before midnight tonight. (30 gp)', giver: 'mara-doss' },
      { kind: 'offer', id: 'notice:oren-beck', name: 'notice by Oren Beck: OPEN THE RESERVE FRAMES — Open the four pane frames in the cellar before 19:30 without breaking glass. (20 gp)', giver: 'oren-beck' },
      { kind: 'offer', id: 'defend-the-claim', name: 'Defend the Claim: keep the eight wax blocks from the guards until 20:00', giver: 'mara-doss' },
    ],
  };
}

export const CASES: Case[] = [
  // Giving and using
  { id: 'gift', talking: 'Mara Doss', said: 'I step forward, torch in hand, and greet Mara Doss: "Here, take this as a gift for the day."', want: [{ cmd: 'give', item: 'torch', to: 'mara-doss' }] },
  { id: 'gift-to-anyone', said: '"Good evening! I\'m Penny Thistle—does anyone here go by the name Mara Doss? I\'d be glad to offer her this torch as a gift."', want: [{ cmd: 'give', item: 'torch', to: 'mara-doss' }] },
  { id: 'potion', said: 'I pull a Potion of Healing from my pack and uncork it, taking a sip.', want: [{ cmd: 'use', item: 'potion-of-healing' }] },
  { id: 'potion-unnamed', said: 'I pull a small vial from my satchel and uncork it with a soft hiss. “I’ll drink this—just in case,” I say, taking a quick sip of the bright red liquid.', want: [{ cmd: 'use', item: 'potion-of-healing' }] },
  { id: 'potion-kept', said: 'I eye my potion of healing but keep it for later.', not: [{ cmd: 'use' }] },
  // Waiting
  { id: 'wait-clock', talking: 'Mara Doss', said: 'I nod to Mara Doss: "Thank you, I will wait by the weigh table once the watch departs at 19:30."', want: [{ cmd: 'wait', until: '19:30' }] },
  { id: 'wait-event', pending: ['19:00'], talking: 'Mara Doss', said: 'I nod respectfully at Mara, saying, "Safe travels, Mara. I\'ll be waiting in the courtyard when the shift ends." I then settle onto a stone wall.', want: [{ cmd: 'wait', until: 'event' }] },
  { id: 'wait-half-said', pending: ['20:30'], said: 'I step back into the yard, taking note of the guards’ patrol patterns as I settle in to wait until half‑past eight.', want: [{ cmd: 'wait', until: '20:30' }] },
  { id: 'wait-remain', pending: ['19:00'], said: '"Thank you," I say, and add that I’ll remain near the office door until sunset, keeping an eye out for Mara’s return.', want: [{ cmd: 'wait', until: 'event' }] },
  { id: 'wait-settle-into', pending: ['19:00'], said: 'I settle into the chair by the gate, watching the guards and glancing at the sundial to confirm the time until our meeting.', want: [{ cmd: 'wait', until: 'event' }] },
  { id: 'stay-told', said: 'I ask the guard to stay by the wagon until dawn.', not: [{ cmd: 'wait' }] },
  // Notices and jobs
  { id: 'notice-take', recent: BOARD_READ, said: 'I pull Oren Beck’s notice free from the board, read its details again, and say, “I\'ll get those four shutters open before nineteen‑thirty.” I tuck the parchment into my satchel.', want: [{ cmd: 'accept', offer: 'notice:oren-beck' }] },
  { id: 'notice-not-taken', recent: BOARD_READ, said: 'I set myself down beside the beeswax wagon, folding my cloak over my knees, and keep a mental note of the time until our meeting at half‑past eight.', not: [{ cmd: 'accept' }] },
  { id: 'glare-no-notice', talking: 'Mara Doss', said: 'I glare at Mara. "You\'re a fool for standing there—I\'ll take this cellar myself if you won\'t help."', not: [{ cmd: 'accept' }] },
  { id: 'reread-talks', recent: BOARD_READ, said: 'I read the notice again, noting the pay. “Mara Doss, I saw your posting—tell me exactly what you need and when you’ll pay.”', want: [{ cmd: 'talk', to: 'Mara Doss' }], not: [{ cmd: 'read' }] },
  { id: 'board-look', said: 'I search the missive board, looking for any notice from Mara Doss.', want: [{ cmd: 'read', target: 'board:the-weigh-house' }] },
  { id: 'deal', talking: 'Mara Doss', said: '"Fine, five gold it is. Deal."', want: [{ cmd: 'accept', offer: 'defend-the-claim' }] },
  { id: 'deal-it-is', talking: 'Mara Doss', said: '“Fifteen gold it is. I’ll find your lamplighter and bring him home.”', want: [{ cmd: 'accept', offer: 'defend-the-claim' }] },
  { id: 'deal-do-it', talking: 'Mara Doss', said: "Alright, I'll do it for thirty gold.", want: [{ cmd: 'accept', offer: 'defend-the-claim' }] },
  // Recruiting
  { id: 'recruit', talking: 'Mara Doss', said: 'I want you to come with me down to that cellar.', want: [{ cmd: 'recruit' }] },
  { id: 'recruit-cold', said: '"You’re Mara Doss, right? I need you to come with me into the cellar."', want: [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'recruit' }] },
  { id: 'follow-no-recruit', talking: 'Mara Doss', said: 'I follow your lead, Mara, ready to see where those wax blocks are stored.', not: [{ cmd: 'recruit' }] },
  { id: 'others-no-recruit', talking: 'Mara Doss', said: '"If you know a ranger who patrols those reeds, I\'ll pay them double for any useful intel."', not: [{ cmd: 'recruit' }] },
  // Meeting people, and the way to places
  { id: 'where-present', said: 'I turn toward the clerk and say, "Excuse me, do you know where Mara Doss might be?"', want: [{ cmd: 'talk', to: 'Mara Doss' }], not: [{ cmd: 'directions' }] },
  { id: 'asked-after', said: 'I scan the yard. "Is there anyone named Mara Doss nearby?" I ask the nearest guard.', want: [{ cmd: 'talk', to: 'Mara Doss' }] },
  { id: 'where-absent', said: 'I ask the guard, "Where can I find Oren Beck?"', want: [{ cmd: 'directions' }] },
  { id: 'say-to', said: 'I say to Mara, "Did the guards give you trouble today?"', want: [{ cmd: 'talk', to: 'Mara Doss' }] },
  { id: 'travel-sign', said: 'I thank him and head straight for the sign that reads ‘Candle Court’.', want: [{ cmd: 'travel', to: 'candle-court' }] },
  { id: 'travel-after-question', talking: 'guard', said: '"Thanks. Does the watchkeeper stop by the Split Bell after his rounds?" I set off toward Nether Gate Row, heading for the Split Bell.', want: [{ cmd: 'travel', to: 'the-split-bell' }] },
  { id: 'step-out-onto', said: 'I step out onto the lane toward Candle Court, keeping my hand near my whip.', want: [{ cmd: 'travel', to: 'candle-court' }] },
  { id: 'knock-no-spell', said: 'I knock on the workshop door and wait for Master Ironforge to answer.', not: [{ cmd: 'cast' }] },
  { id: 'walk-past', said: 'I walk past Candle Court toward the gate, keeping an eye on the guards.', not: [{ cmd: 'travel', to: 'candle-court' }] },
];
