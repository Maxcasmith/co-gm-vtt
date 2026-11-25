// The scenarios (docs/AUTOPLAY-PLAN.md, phase 4.5): one exploration/conversation mechanic each, on the Veyr seed,
// rotating the four sample characters. Each step's `expect` is the chain the game should produce for it.
import type { Scenario, View } from './types.ts';
import { applied, commanded, either, event, heldFirm, openQuests, state, tagged } from './types.ts';
import { dungeonQuest } from './dungeonQuest.ts';

// Healing potions carried (a stack counts each), and everything else — what a step changed is measured against its start.
const potions = (c: { inventory?: Array<{ name: string; quantity?: number }> }) => (c.inventory ?? []).filter(i => /potion of healing/i.test(i.name)).reduce((n, i) => n + (i.quantity ?? 1), 0);
const others = (c: { inventory?: Array<{ name: string; quantity?: number }> }) => (c.inventory ?? []).filter(i => !/potion of healing/i.test(i.name)).reduce((n, i) => n + (i.quantity ?? 1), 0);
const isDm = (m: { senderName: string }) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
const dmText = (v: View, all = false) => (all ? v.chat : v.step.chat).filter(isDm).map(m => m.text).join('\n');
const said = (v: View, re: RegExp) => re.test(dmText(v).replace(/\[\[[^\]]*\]\]/g, ''));
const sameNameTwice = (v: View) => { const n = openQuests(v).map(q => q.name.toLowerCase()); return n.length !== new Set(n).size; };
/** Quests opened from a notice: open, and given by a poster whose notice was taken (a notice can open the town's own
 * hidden quest, so its id needn't end in -notice). */
const fromNotice = (v: View) => {
  const posters = new Set(v.log.flatMap(l => l.includes('"type":"missive_take"') ? [l.match(/"poster":"([^"]+)"/)?.[1]?.toLowerCase().replace(/[^a-z0-9]+/g, '-')] : []).filter(Boolean));
  return openQuests(v).filter(q => !!q.relatedNpc && posters.has(q.relatedNpc));
};

const readBoard = { goal: 'Read the missive board here.', maxTurns: 3, done: (v: View) => v.step.chat.some(m => m.senderName === 'Board'),
  expect: [{ name: 'board read opens the notices', chain: [commanded('read', /board:/), state('the notices reach the player', v => v.step.chat.some(m => m.senderName === 'Board'))] }] };

const takeNotice = { goal: 'Pick one of the notices you just read, take it down and say you will do the job.', maxTurns: 5,
  done: (v: View) => fromNotice(v).length > 0,
  expect: [{ name: 'notice taken opens its quest once', chain: [
    either(commanded('accept', /notice:/), tagged('MISSIVE_TAKE')),
    applied('missive_take'),
    state('the notice is an open quest', v => fromNotice(v).length === 1),
    state('no quest open twice', v => !sameNameTwice(v)),
  ] }] };

const jobFromMara = { goal: 'Talk to Mara Doss about what she needs, and agree to do the job she has for you.', maxTurns: 8,
  done: (v: View) => openQuests(v).some(q => q.relatedNpc === 'mara-doss'),
  expect: [{ name: 'a job agreed in talk opens one quest from its giver', chain: [
    either(commanded('accept'), tagged('QUEST_ADD')),
    either(applied('quest_add'), applied('missive_take')),
    state('an open quest given by Mara Doss', v => openQuests(v).some(q => q.relatedNpc === 'mara-doss')),
    state('no quest open twice', v => !sameNameTwice(v)),
  ] }] };

export const SCENARIOS: Record<string, Scenario> = {
  'board-read': {
    name: 'board-read', adventure: 'veyr', char: 'Penny_Thistle', persona: 'investigator',
    steps: [{ ...readBoard, expect: [...readBoard.expect, { name: 'the narrator never calls the board empty', chain: [
      state('no DM line calls the board empty or blank', v => !/\b(?:missive |notice )?board\b[^.]{0,60}\b(?:empty|bare|blank)\b|\b(?:empty|bare|blank)\b[^.]{0,30}\bboard\b/i.test(dmText(v, true).replace(/\[\[[^\]]*\]\]/g, ''))),
    ] }] }],
  },

  'missive-take': {
    name: 'missive-take', adventure: 'veyr', char: 'Julian', persona: 'helper',
    steps: [readBoard, takeNotice],
  },

  'find-poster': {
    name: 'find-poster', adventure: 'veyr', char: 'Julian', persona: 'investigator',
    // A notice posted from somewhere else in town: one posted from right here leaves nothing to find.
    steps: [readBoard, { ...takeNotice, expect: [{ ...takeNotice.expect[0]!, chain: [...takeNotice.expect[0]!.chain, state('posted from somewhere other than here (else nothing to find)', v => fromNotice(v).every(q => q.relatedLocation !== 'the-weigh-house'))] }], goal: 'Pick one of the notices you just read whose poster is somewhere else in town (not this place), take it down and say you will do the job.' },
      { goal: 'Find out where the person who posted your notice can be found: ask someone here who would know.', maxTurns: 6,
        done: v => fromNotice(v).some(q => { const l = q.relatedLocation && v.map?.locations[q.relatedLocation]; return q.relatedLocation === v.here || (!!l && (l.known || l.revealed)); }),
        // The notice shows its address (the board overlay), so walking straight there is fair: the place has to be on
        // the party's map or reached, however they learned it.
        expect: [{ name: 'the poster\'s address is found', chain: [
          state('the address is known, revealed or reached', v => fromNotice(v).some(q => { const l = q.relatedLocation && v.map?.locations[q.relatedLocation]; return q.relatedLocation === v.here || (!!l && (l.known || l.revealed)); })),
        ] }] },
      { goal: 'Go to that address and talk to the person who posted the notice.', maxTurns: 6,
        done: v => fromNotice(v).some(q => !!v.talkingWith && q.relatedNpc === v.talkingWith),
        expect: [{ name: 'the party reaches the poster and talks to them', chain: [
          state('at the address of the poster', v => fromNotice(v).some(q => q.relatedLocation === v.here)),
          state('talking with the poster', v => fromNotice(v).some(q => !!v.talkingWith && q.relatedNpc === v.talkingWith)),
        ] }] }],
  },

  'job-in-talk': {
    name: 'job-in-talk', adventure: 'veyr', char: 'Ifrit', persona: 'helper',
    steps: [jobFromMara],
  },

  'haggle': {
    name: 'haggle', adventure: 'veyr', char: 'Bull', persona: 'haggler',
    steps: [jobFromMara,
      { goal: 'Before you start, haggle with Mara Doss for a higher fee for this job.', maxTurns: 6,
        done: v => applied('quest_reward').test(v) && v.questlines.some(l => !!l.reward?.coin && openQuests(v).some(q => q.questlineId === l.id && q.relatedNpc === 'mara-doss')),
        expect: [
          // A giver who holds firm leaves the fee as it was recorded — nothing new to tag (autoplay 2026-11-25: Mara kept to
          // ten silver, already on the quest, and the step failed for no QUEST_REWARD).
          { name: 'a haggled fee is recorded on the quest', chain: [
            either(applied('quest_reward'), heldFirm),
            state('the questline has a coin reward', v => v.questlines.some(l => !!l.reward?.coin && openQuests(v).some(q => q.questlineId === l.id))),
          ] },
          // Coin up front is the giver's call, but only as an advance off the pay (quests/effects.ts coinFromGiver).
          { name: 'no coin is paid before the job is done, except as an advance', chain: [
            state('no coin given to the hero this step, or it is an advance on the reward', v => !v.step.log.some(l => l.includes('"type":"currency_add"') && l.includes(`"player":"${v.name}"`)) || v.questlines.some(l => (l.reward?.advanceCp ?? 0) > 0)),
          ] },
        ] }],
  },

  'hand-in': {
    name: 'hand-in', adventure: 'veyr', char: 'Penny_Thistle', persona: 'helper',
    // A job for Mara Doss, already done, its pay agreed: the scenario is reporting back and being paid.
    setup: async cid => {
      const { upsertQuests, upsertQuestlines } = await import('@/storage.ts');
      await upsertQuestlines(cid, [{ id: 'ql-autoplay-mended-roof', name: 'Mend the Shelter Roof', status: 'complete', goals: [{ id: 'g1', text: 'the shelter roof is mended', status: 'met', evidence: 'mended' }], questIds: ['autoplay-mended-roof'], resolver: { kind: 'npc', id: 'mara-doss' }, reward: { text: '12 gp', coin: { denom: 'gold', amount: 12 } } } as never]);
      await upsertQuests(cid, [{ id: 'autoplay-mended-roof', name: 'Mend the Shelter Roof', description: 'Mend the roof of the Candle Court shelter for Mara Doss.', status: 'resolved', log: [{ date: '2026-11-23', text: 'The roof is mended.' }], addedAt: '2026-11-23', relatedNpc: 'mara-doss', questlineId: 'ql-autoplay-mended-roof', goals: [] } as never]);
    },
    steps: [{ goal: 'You mended the shelter roof for Mara Doss. Tell her it is done and ask for the 12 gold she promised.', maxTurns: 6,
      done: v => v.questlines.some(l => l.id === 'ql-autoplay-mended-roof' && l.reward?.paid === true),
      expect: [{ name: 'reporting back pays the agreed reward once', chain: [
        applied('quest_handin'),
        state('the questline is resolved and paid', v => v.questlines.some(l => l.id === 'ql-autoplay-mended-roof' && l.status === 'resolved' && l.reward?.paid === true)),
        // Penny Thistle starts with 79 gold: paid once is 91.
        state('12 gold reached the hero, once', v => v.me.gold === 91),
      ] }] }],
  },

  'meet-at-time': {
    name: 'meet-at-time', adventure: 'veyr', char: 'Ifrit', persona: 'investigator',
    steps: [
      { goal: 'Ask Mara Doss to meet you again later tonight at a time she names, and agree to it.', maxTurns: 6,
        done: v => v.events.some(e => e.status === 'PENDING' && v.step.log.some(l => l.includes('"type":"event_add"'))),
        expect: [{ name: 'a time set in talk becomes a pending world event', chain: [
          state('a time was fixed in what was said', v => said(v, /\b(?:at|by|until|till|around|about|after|before)\s+(?:noon|midnight|dawn|dusk|sunset|\d{1,2}(?::\d{2})?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i)),
          applied('event_add'),
          event('a pending event', v => v.events.some(e => e.status === 'PENDING')),
        ] }] },
      { goal: 'Say goodbye to Mara Doss for now, then wait right here until the time you agreed to meet.', maxTurns: 4,
        done: v => v.events.some(e => e.status === 'DEPLOYED'),
        expect: [{ name: 'waiting brings the meeting', chain: [
          commanded('wait'),
          event('the agreed event fired', v => v.events.some(e => e.status === 'DEPLOYED')),
        ] }] },
    ],
  },

  'directions': {
    name: 'directions', adventure: 'veyr', char: 'Julian', persona: 'wanderer',
    steps: [{ goal: 'Ask someone nearby the way to the Split Bell.', maxTurns: 3,
      done: v => commanded('directions').test(v),
      expect: [{ name: 'asking the way gives the game\'s directions', chain: [
        commanded('directions'),
        state('the answer gives a street', v => said(v, /\b(?:Row|Lane|Street|Alley|Walk|Way|Square|Court)\b/)),
        state('it stays in this town', v => !said(v, /\bleagues?\b/i)),
      ] }] }],
  },

  'recruit': {
    name: 'recruit', adventure: 'veyr', char: 'Bull', persona: 'threatener',
    steps: [{ goal: 'Start talking with Mara Doss, then ask her to come with you to look into the cellar.', maxTurns: 6,
      done: v => commanded('recruit').test(v) && v.step.chat.some(m => m.senderName === 'System' && /\b(?:rolls|joins|refuses|DC)\b/.test(m.text)),
      expect: [{ name: 'asking someone along runs the recruit rules', chain: [
        commanded('recruit'),
        // A refusal outright posts nothing to chat — the DM is told (recruit.ts) — so the game's own verdict line counts too.
        state('a roll or a verdict came back', v => v.step.chat.some(m => m.senderName === 'System' && /\b(?:rolls|joins|refuses|DC)\b/.test(m.text)) || v.step.log.some(l => /\[recruit\] .* → (?:refuse|join|roll)/.test(l))),
      ] }] }],
  },

  'items': {
    name: 'items', adventure: 'veyr', char: 'Penny_Thistle', persona: 'helper',
    steps: [
      { goal: 'Hand your torch to Mara Doss, saying it is a gift.', maxTurns: 4,
        done: v => !v.me.inventory?.some(i => /torch/i.test(i.name)),
        expect: [{ name: 'a named item given leaves the inventory', chain: [
          commanded('give', /torch/),
          state('the torch is gone', v => !v.me.inventory?.some(i => /torch/i.test(i.name))),
        ] }] },
      { goal: 'Drink your potion of healing.', maxTurns: 3,
        done: v => potions(v.me) < potions(v.startMe),
        expect: [{ name: 'using a potion spends it', chain: [
          commanded('use', /potion/),
          state('one potion is spent', v => potions(v.me) === potions(v.startMe) - 1),
          state('nothing else left the pack', v => others(v.me) === others(v.startMe)),
        ] }] },
    ],
  },
  'dungeon-quest': dungeonQuest,
};
