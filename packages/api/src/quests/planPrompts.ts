// The Planning VDM's quest prompts (quests/plan.ts): the truth first, then the five parts written from it, then —
// after the climax — what the quest turns into. General on purpose: no quest, place or person from a test or a game
// (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS"); the examples are placeholders.
import { CLEAR_PROSE } from '@/clearProse.ts';
import { QUEST_SHAPES, type QuestPlan, type QuestShape, type QuestSize } from './planTypes.ts';

const SIZES: Record<QuestSize, string> = {
  small: 'small — a favour: one honest problem the party can settle in a scene or two. Nobody need be behind it.',
  medium: 'medium — something is hidden: the giver does not know the answer, and it takes asking around and following a trail to find it. It ends without a dungeon.',
  large: 'large — the trail leads to a dangerous place, the site, where it comes to a head as a dungeon.',
};

/** The rough shape of a quest (Max, 2026-11-09): one goal each, so every pass after the truth stays inside it. */
const SHAPES: Record<QuestShape, string> = {
  hunt: 'hunt — track down one creature or person and kill, capture or drive it off. Done when it is dealt with.',
  rescue: 'rescue — bring back someone who was taken, lost or trapped. Done when they are safe.',
  recover: 'recover — get back ONE thing that was stolen, lost or hidden. One thing only: never a list, never a second thing to get once it is found. Done when it is in the right hands.',
  escort: 'escort — get someone or something through danger to where it must go. The danger on the way is why the party is needed, and that danger is what is hidden: who or what waits on the road, and why. Done when it arrives.',
  mystery: 'mystery — find out who or what did it, and why. Done when the answer is known and acted on.',
  defend: 'defend — hold a place or person against a threat that is coming. What is hidden is the threat: who is coming, why, and when. Done when the threat is broken or turned away.',
  settle: 'settle — end a feud, stand-off or bargain between two sides. Done when one way or another it stops.',
};
const ONE_STORY = 'The quest is a story in itself: one goal from the hook to the end. Never stack a second shape inside it — the truth gives the party one job, not two. No step in it opens another errand.';

/** What a party is for (Max, 2026-11-06): players hate pushing the world along by doing everyone's job. Shared by every
 * prompt that writes what someone asks of the party — worldgen quests, quest plans, the live narrator. */
export const PARTY_JOB = `The party is asked for what the one asking can't do for themselves: it is dangerous, it needs an outsider, it takes a skill or power they lack, it means facing someone they can't face or going somewhere they can't go. Never their own work or an errand: fetching, carrying, delivering, counting, measuring, keeping records, signing papers, rounding up their own neighbours, or taking messages between people. Those jobs belong to the people whose work they are.`;

export interface PremiseInput {
  quest: { name: string; description: string; reward?: string };
  giver: string;
  town: string;
  size: QuestSize;
  twist: boolean;
  level: number;
  sites: Array<{ name: string; brief: string }>;
  payCapGp: number;
}

export function premisePrompt(p: PremiseInput): string {
  return `${CLEAR_PROSE}

You are the Planning VDM of a tabletop RPG. The party has just taken on a quest. Write its truth: what really happened behind it, before anyone tells the party anything. Everything the party will later find is written from this truth afterwards, so make it concrete — who did what, to whom, where, and why.

## The quest, as the party heard it
${p.quest.name} — ${p.quest.description}${p.quest.reward ? `\nReward already promised: ${p.quest.reward}` : ''}

## Who asked
${p.giver || '(someone in town — no notes yet)'}

## Where they asked
${p.town || '(no notes on the town yet)'}

## Size
${SIZES[p.size]}
${p.twist ? 'It turns on a twist: someone the party will trust or rely on — the giver themselves, or someone the party will go to for help — is not what they seem. It is part of the truth, so write it into the truth: who, and what they hide.' : 'No twist: once uncovered, the truth is what it looks like.'}

## Shape
Pick the one this quest as the party heard it already is, by what the giver wants at the end: someone back is rescue, something back is recover, an answer is mystery, a creature or person dealt with is hunt. ${ONE_STORY}
${QUEST_SHAPES.map(k => `- ${SHAPES[k]}`).join('\n')}

## The party
Average level ${p.level}.
${p.size === 'large' ? `
## Sites near the town
Pick the one where this comes to a head and use its name exactly — or, only if none fits, invent a new one.
${p.sites.map(s => `- ${s.name}: ${s.brief}`).join('\n') || '(none — invent one)'}
` : ''}
## Rules
- ${p.size === 'small' ? 'Keep it small and honest.' : 'The giver must NOT know the answer — otherwise the quest is over in one conversation.'}
- An escort or defend quest looks ahead: its truth is the danger still to come — who or what is waiting or coming, why, and where — not a crime already done. Nothing in it has been stolen, lost or taken yet.
- ${PARTY_JOB}
- Stakes the party can see or be told: what gets worse, for whom, if nobody acts.
- The reward is what this giver could really pay: a poor giver offers little. "offer" is what they say first; "canPay" is the most they could ever scrape together, never more than ${p.payCapGp} gp and never more than double the offer. Write amounts as a number and a coin: "15 gp", "40 sp".
- One clear chain: who did what, to whom, where, and why — something a player could retell in two sentences once they've solved it. No schemes inside schemes.
- Named people, a real place, a reason. Never a stock plot told vaguely.
- The truth must not repeat the quest's own wording — it says what is really behind it.

Return ONLY JSON:
{
  "shape": "${QUEST_SHAPES.join(' | ')}",
  "truth": "3-5 sentences: what really happened (or, for escort and defend, what really waits ahead), who is behind it, where the answer is",
  "giverBelieves": "1 sentence: what the giver thinks happened (escort and defend: what they think lies ahead) about this same problem — wrong or incomplete, never the answer, never a different problem",${p.twist ? `\n  "twistWho": "the giver — or the name of the person the party will go to for help",\n  "twist": "1 sentence: what they really are or did, as told in the truth",` : ''}
  "stakes": "1 sentence",
  "wants": "1 sentence: what the giver asks the party to do — the part only the party can do",
  "offer": "<n> gp",
  "canPay": "<n> gp",
  ${p.size === 'large' ? '"site": { "name": "<site name>", "brief": "1-2 sentences: what is there now", "hint": "for a new site only: direction and distance from the town" },\n  ' : ''}"villain": { "name": "<name>", "what": "what they are and what they want", "canFight": true }
}
"villain" is null when nobody is behind it.`;
}

export interface PhasesInput {
  quest: { name: string; description: string };
  plan: Pick<QuestPlan, 'size' | 'shape' | 'twist' | 'truth' | 'stakes' | 'wants' | 'site' | 'villain'> & { twistWho?: string; twistText?: string };
  giverName?: string;
  townName: string;
  /** People and places already in the town, to reuse before inventing. */
  known: string[];
}

export type PhasePart = 'leads' | 'setback' | 'resolution';

/** One part of the adventure, written from the truth — the hook and leads, then the setback, then the resolution, each
 * its own small call (a 20b asked for all three at once fixes one gap and breaks another). They share this opening,
 * so a provider's prefix cache carries it from one to the next; what earlier parts wrote comes after it. */
export function phasesPrompt(p: PhasesInput, part: PhasePart = 'leads', before: { leads?: Array<{ kind: string; who: string; where: string; tells: string }>; setback?: string } = {}): string {
  const { plan } = p;
  const head = `${CLEAR_PROSE}

You are the Planning VDM of a tabletop RPG. You wrote this quest's truth; now you write what the party meets on the way to it, one part at a time. Every piece comes from the truth: something it left behind, someone who saw it, someone who knows.

## The quest, as the party heard it
${p.quest.name} — ${p.quest.description}

## The truth (DM eyes only)
${plan.truth}
Stakes: ${plan.stakes}
The giver wants: ${plan.wants}
${plan.site ? `Where it comes to a head (a dungeon): ${plan.site.name} — ${plan.site.brief}\n` : ''}${plan.villain ? `Behind it: ${plan.villain.name} — ${plan.villain.what}\n` : ''}${plan.twistWho ? `The twist: ${plan.twistWho} — ${plan.twistText}\n` : ''}The giver: ${p.giverName || 'the one who asked'}

## Already in ${p.townName || 'the town'} — reuse these before inventing anyone or anywhere
${p.known.map(k => `- ${k}`).join('\n') || '(nothing yet)'}

## Size
${SIZES[plan.size]}
${plan.shape ? `\n## Shape\n${SHAPES[plan.shape]} ${ONE_STORY}\n` : ''}${before.leads?.length ? `\n## The leads you wrote\n${before.leads.map(l => `- ${l.kind}: ${l.who}, at ${l.where} — ${l.tells}`).join('\n')}\n` : ''}${before.setback ? `\n## The setback you wrote\n${before.setback}\n` : ''}`;
  if (part === 'leads') return `${head}
## Write now: the hook${plan.size === 'small' ? '' : ' and the leads'}
- hook: 1-2 sentences — a thing in the town the party can see for themselves right now that shows something is wrong: damage, an absence, a sign, something out of place. Never a person running in with news.
${plan.size === 'small' ? '- leads: [] — a small quest needs none.' : `- leads: 2 or 3, each a DIFFERENT kind — one of each at most:
  - "trace": something left behind — marks, a dropped object, a record, a change in a place. Its "who" is a thing, never a person.
  - "witness": someone who saw part of it.
  - "informant": someone who knows more, and wants something for it or hides something. What they want is paid there and then — coin, a promise, a secret, a favour owed later. They never ask the party to fetch, find, bring or retrieve anything first: that would be a second quest.
${plan.twistWho && !/giver/i.test(plan.twistWho) ? `  ${plan.twistWho} is one of the leads — the one the party will trust. What they tell the party is true, and leaves out what they hide.\n` : ''}  Each names who or what holds it, where it is (a place name — reuse one above when it fits; a witness or informant is somewhere the party can reach first${plan.site ? `, never ${plan.site.name} itself` : ''}), and what the party learns from it. Any one lead must be enough to move the party on: never one clue the whole quest hangs on. A lead is something the party finds out — never a task they run for someone (gather people, fetch supplies, carry word).${plan.site ? ` At least two leads must lead the party to ${plan.site.name}: their "tells" is a full sentence of what the party learns, with ${plan.site.name} named inside it.` : ''}
  "inTown" is true for a place inside ${p.townName || 'the town'}; for a place outside it, "hint" gives direction and distance from the town ("<direction>, <distance>").`}

Return ONLY JSON:
{ "hook": "...", "leads": [{ "kind": "trace | witness | informant", "who": "...", "where": "...", "inTown": true, "hint": "", "tells": "a full sentence: what the party learns from it" }] }`;
  if (part === 'setback') return `${head}
## Write now: the setback
${plan.twistWho ? `- clue: the twist above is already decided. Write one thing — 1 or 2 sentences — the party can find or notice BEFORE it is revealed, that points at the twist's person and makes the reveal fair once it comes: a detail that fits them, not a note that names them. Not the twist itself.\n` : ''}- choice: a dilemma the party faces once the truth is in their hands — who pays, who goes free, what is given up. Ask it as a question ("Do you … or …?", "Who …?"), with two or three options, each with a real cost. No option is free, none is plainly right, and every one is something a decent person could choose. Never tactics (how to get in, how to fight, how to confront someone).

Return ONLY JSON:
{ ${plan.twistWho ? '"clue": "...", ' : ''}"choice": { "question": "...", "options": [{ "choice": "...", "cost": "..." }] } }`;
  return `${head}
## Write now: the resolution
- next: what is left to do AFTER the problem itself is solved${plan.site ? ` (after ${plan.site.name})` : ''} — bringing someone or something back, telling someone, paying a price, keeping a promise. One short closing scene with one action in it — never a new journey, a new job, or a second task. A short name for the quest log, written as a task ("<verb> <who or what> <where>"), and one sentence. Not the problem again.
- Name people exactly as they are written above.
- remembered: one sentence — what changes in the town because of what the party did: a person, a custom, a place, a debt. Specific, never just praise.
- looseEnd: something left unfinished in the truth itself that could become a later quest — who else was in on it, where what was taken went, what they were working toward. Never simply revenge. A name, one sentence, and whether it only happens if the one behind it goes free.

Return ONLY JSON:
{ "next": { "name": "...", "description": "..." }, "remembered": "...", "looseEnd": { "name": "...", "description": "...", "needsVillainFree": true } }`;
}

export interface OutcomeInput {
  quest: { name: string; description: string };
  plan: QuestPlan;
  /** Each strand of the dungeon and how it ended — absent outside a dungeon. */
  threads: Array<{ name: string; outcome: string }>;
  abandoned: boolean;
  chat: string;
  canChain: boolean;
}

/** After the climax (or at the sign-off of a quest with no dungeon): what happened, read from the play itself. */
export function outcomePrompt(p: OutcomeInput): string {
  const { plan } = p;
  return `${CLEAR_PROSE}

You keep a tabletop RPG's quest log. ${p.threads.length ? `The party has just come out of ${plan.site?.name ?? 'the dungeon'}.` : 'The party has dealt with this quest.'} Read how it actually went — below — and decide what the quest is now. What happened in play beats what was planned.

## The quest
${p.quest.name} — ${p.quest.description}

## The plan (DM eyes only)
Truth: ${plan.truth}
Planned next step: ${plan.resolution.next.name} — ${plan.resolution.next.description}
${plan.setback ? `The hard choice: ${plan.setback.choice.question} Options: ${plan.setback.choice.options.map(o => o.choice).join(' / ')}\n` : ''}${plan.villain ? `Behind it: ${plan.villain.name}\n` : ''}${p.threads.length ? `
## How each strand inside ended
${p.threads.map(t => `- ${t.name}: ${t.outcome || 'unresolved'}`).join('\n')}
` : ''}${p.abandoned ? '\nThe party walked out before it was done.\n' : ''}
## The last of the play
${p.chat || '(nothing recorded)'}

## Write
- name: the quest's name now, for the quest log, as a task. ${p.abandoned ? 'They left it unfinished: keep the quest\'s goal, and say what is worse now.' : 'Use the planned next step unless play made it wrong.'}
- description: one sentence, plain — what they have to do now.
- log: one sentence — what the party did.
- choice: which option of the hard choice they took, copied word for word, or null if it never came up.
- villainEscaped: true if the one behind it got away or was let go, false if they were killed, captured or turned, null if they were never met.
- goTo: ${p.canChain ? 'only if play showed the problem carries on somewhere else that must be faced as a new dungeon: { "name", "hint" (direction and distance from here), "brief" }. Otherwise null.' : 'null.'}

Return ONLY JSON:
{ "name": "...", "description": "...", "log": "...", "choice": null, "villainEscaped": null, "goTo": null }`;
}
