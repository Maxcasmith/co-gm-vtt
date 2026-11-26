// The Planning VDM's quest prompts (quests/plan.ts): the goals first (docs/QUESTLINES.md), then the truth, then the
// five parts written from it. General on purpose: no quest, place or person from a test or a game
// (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS"); the examples are placeholders.
import { CLEAR_PROSE } from '@/clearProse.ts';
import { GOAL_RULES } from './goalRules.ts';
import { QUEST_NEEDS, QUEST_SHAPES, type QuestPlan, type QuestShape, type QuestSize } from './planTypes.ts';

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


export interface GoalsInput {
  quest: { name: string; description: string };
  giver: string;
  town: string;
  /** The questline this quest belongs to, once it has started: its goals are set and stay as they are. */
  questline?: { name: string; goals: string[]; quests: Array<{ name: string; status: string; how: string }> };
  /** A plot hook's outline the questline follows, as a guide. */
  outline?: string[];
  /** Goals this quest already has (the checker wrote them when it opened it): kept as they are. */
  fixed?: string[];
}

/** The goals pass, before anything else is written: what the quest is for — its shape, what reaching it takes, its
 * goals — and, for a questline just starting, the questline's own goals. */
export function goalsPrompt(p: GoalsInput): string {
  const line = p.questline;
  return `${CLEAR_PROSE}

You are the Planning VDM of a tabletop RPG. The party has just taken on a quest. Before anything else is written, decide what it is for: what must be true for it to be done.

## The quest, as the party heard it
${p.quest.name} — ${p.quest.description}

## Who asked
${p.giver || '(someone in town — no notes yet)'}

## Where they asked
${p.town || '(no notes on the town yet)'}
${line ? `
## The questline it is part of: ${line.name}
Its goals are already set and do not change:
${line.goals.map(g => `- ${g}`).join('\n')}
The quests so far:
${line.quests.map(q => `- ${q.name} (${q.status}): ${q.how}`).join('\n') || '(none yet)'}
This quest is the next step towards those goals. Its own goals are smaller: what this one quest settles on the way.
` : ''}${p.outline?.length ? `
## The outline this questline follows
A guide, bent by how play has gone — never a script:
${p.outline.map(o => `- ${o}`).join('\n')}
` : ''}
## Shape
Pick the one this quest already is, by what the one asking wants at the end: someone back is rescue, something back is recover, an answer is mystery, a creature or person dealt with is hunt. ${ONE_STORY}
${QUEST_SHAPES.map(k => `- ${SHAPES[k]}`).join('\n')}

## What reaching it takes
- "a scene": it can be settled where it stands, in a scene or two.
- "a trail": something is hidden; it takes asking around and following leads to find it.
- "a dangerous place": the trail ends somewhere dangerous, where it comes to a head.

${p.fixed?.length ? `## This quest's goals — already set
${p.fixed.map(g => `- ${g}`).join('\n')}
` : `## How goals are written
${GOAL_RULES}
`}
Return ONLY JSON:
{
  "shape": "${QUEST_SHAPES.join(' | ')}",
  "needs": "${QUEST_NEEDS.join(' | ')}"${p.fixed?.length ? '' : `,
  "goals": [{ "state": "1 to 3 goals for this quest, each by the rules above", "task": "the same goal as the party would be told it — a short instruction ('Hang the banner in the guildhall again')" }]`}${line ? '' : `,
  "questlineName": "2-6 words: the purpose this quest serves",
  "questlineGoals": ["1 to 3 goals: what must be true for the whole purpose to be achieved — the quest's own goals are steps towards these, or the same when one quest is all it takes"]`}
}`;
}

export interface PremiseInput {
  quest: { name: string; description: string; reward?: string };
  shape: QuestShape;
  /** This quest's goals, and its questline's — the truth is written so they can come true. */
  goals: string[];
  questlineGoals: string[];
  /** The questline's quests before this one, and how each went. */
  earlier?: string;
  /** World events already written for this quest (storyEvents write.ts scheduledFor) — decided. */
  scheduled?: string;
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

## What must be true for it to be done
${p.goals.map(g => `- ${g}`).join('\n')}
${p.questlineGoals.length && p.questlineGoals.join('|') !== p.goals.join('|') ? `It is one step in a larger purpose, which is done when:\n${p.questlineGoals.map(g => `- ${g}`).join('\n')}\n` : ''}${p.earlier ? `\n## What came before it\n${p.earlier}\n` : ''}${p.scheduled ? `\n## Already happening in the world (decided — the truth must fit it)\n${p.scheduled}\n` : ''}
## Shape
${SHAPES[p.shape]} ${ONE_STORY}

## Size
${SIZES[p.size]}
${p.twist ? 'It turns on a twist: someone the party will trust or rely on — the giver themselves, or someone the party will go to for help — is not what they seem. It is part of the truth, so write it into the truth: who, and what they hide.' : 'No twist: once uncovered, the truth is what it looks like.'}

## The party
Average level ${p.level}.
${p.size === 'large' ? `
## Sites near the town
Pick the one where this comes to a head and use its name exactly — or, only if none fits, invent a new one.
${p.sites.map(s => `- ${s.name}: ${s.brief}`).join('\n') || '(none — invent one)'}
` : ''}
## Rules
- ${p.size === 'small' ? 'Keep it small and honest.' : 'The giver must NOT know the answer — otherwise the quest is over in one conversation.'}
- The truth is written so its goals can come true: nothing in it makes them impossible from the start.
- An escort or defend quest looks ahead: its truth is the danger still to come — who or what is waiting or coming, why, and where — not a crime already done. Nothing in it has been stolen, lost or taken yet.
- ${PARTY_JOB}
- Stakes the party can see or be told: what gets worse, for whom, if nobody acts.
- The reward is what this giver could really pay: a poor giver offers little. "offer" is what they say first; "canPay" is the most they could ever scrape together, never more than ${p.payCapGp} gp and never more than double the offer. Write amounts as a number and a coin: "15 gp", "40 sp".
- One clear chain: who did what, to whom, where, and why — something a player could retell in two sentences once they've solved it. No schemes inside schemes.
- Named people, a real place, a reason. Never a stock plot told vaguely.
- The truth must not repeat the quest's own wording — it says what is really behind it.

Return ONLY JSON:
{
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
  /** What must be true for this quest to be done. */
  goals: string[];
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
Done when: ${p.goals.join(' · ')}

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
- Name people exactly as they are written above.
- remembered: one sentence — what changes in the town because of what the party did: a person, a custom, a place, a debt. Specific, never just praise.
- looseEnd: something left unfinished in the truth itself that could become a later quest — who else was in on it, where what was taken went, what they were working toward. Never simply revenge. A name, one sentence, and whether it only happens if the one behind it goes free.

Return ONLY JSON:
{ "remembered": "...", "looseEnd": { "name": "...", "description": "...", "needsVillainFree": true } }`;
}

export interface CheckerInput {
  questline: { name: string; goals: Array<{ id: string; text: string }>; quests: Array<{ name: string; status: string; how: string }>; outline?: string[] };
  quest: { name: string; description: string; goals: Array<{ id: string; text: string }> };
  ended: { failed: boolean; how: string };
  plan?: Pick<QuestPlan, 'truth' | 'villain' | 'setback'>;
  /** Each strand of a dungeon the quest ended in, and how it ended. */
  strands: Array<{ name: string; outcome: string }>;
  chat: string;
  /** The questline has had its last quest: every goal must be settled now. */
  atCap: boolean;
}

/** The checker (docs/QUESTLINES.md §1): a quest has ended — where does its questline stand, and what comes next? */
export function checkerPrompt(p: CheckerInput): string {
  const { questline: line, quest, ended, plan } = p;
  return `${CLEAR_PROSE}

You are the Planning VDM of a tabletop RPG. A quest has just ${ended.failed ? 'failed' : 'been done'}. Read how it actually went — below — and say where its questline now stands. What happened in play beats anything planned.

## The questline: ${line.name}
Its goals — set when it started, never changed:
${line.goals.map(g => `- [${g.id}] ${g.text}`).join('\n')}
The quests in it so far:
${line.quests.map(q => `- ${q.name} (${q.status}): ${q.how}`).join('\n') || '(only this one)'}
${line.outline?.length ? `The outline it follows — a guide, bent by play, never a script:\n${line.outline.map(o => `- ${o}`).join('\n')}\n` : ''}
## The quest that just ended: ${quest.name} — ${quest.description}
Its goals:
${quest.goals.map(g => `- [${g.id}] ${g.text}`).join('\n') || '(none written)'}
${ended.failed ? `It failed: ${ended.how}` : `It was marked done${ended.how ? `: ${ended.how}` : '.'}`}
${plan ? `
## What was really going on (DM eyes only)
${plan.truth}${plan.villain ? `\nBehind it: ${plan.villain.name} — ${plan.villain.what}` : ''}${plan.setback ? `\nThe hard choice: ${plan.setback.choice.question} Options: ${plan.setback.choice.options.map(o => o.choice).join(' / ')}` : ''}
` : ''}${p.strands.length ? `
## How each strand of the dungeon ended
${p.strands.map(t => `- ${t.name}: ${t.outcome || 'unresolved'}`).join('\n')}
` : ''}
## The last of the play
${p.chat || '(nothing recorded)'}

## Decide
- Every goal above, the questline's and this quest's, by its id, quoting what happened as the evidence:
  - "met": it is true now — however it came about, whoever made it so. Only a goal that says something STAYS or REMAINS as it is (kept safe, untouched, still there) waits longer: it is met once the threat to it is gone for good, and open while that threat is still out there. A goal that something has happened — arrived, been found, been freed, come home — is met the moment it is true.
  - "blocked": it can never be true now, because of what happened: who it needs is dead, what it needs is destroyed, the place is gone. Never for a goal that is only not true yet, harder than before, or that some further deed could still bring about — a failed quest blocks a goal only when what happened makes that goal impossible.
  - "open": anything else — not true yet, or true but still under threat.
- choice: which option of the hard choice was taken, copied word for word, or null if it never came up.
- villainEscaped: true if the one behind it got away or was let go, false if killed, captured or turned, null if never met.
- next: ${p.atCap ? 'null — this questline has had its last quest. Decide every questline goal "met" or "blocked" now.' : `only when no questline goal is blocked and at least one is still open: the next quest towards the open ones, written from how play actually went${ended.failed ? ' — this one failed, so the next is another way at the same goals' : ''}. Otherwise null. Never a quest already in the list above. ${PARTY_JOB}
  - name: 2-6 words, the task as the party would put it.
  - description: one or two sentences — what they set out to do now, and why. Name the people, places and things already in play that it turns on; bring in someone new only when no one in play fits.
  - one purpose: one deed the party sets out to do. Its goals are parts of that one deed — never a second job alongside it; if two jobs are left, write the one that comes first.
  - goals: 1 to 3, smaller than the questline's, by the rules below — each { "state": "...", "task": "the same goal as the party would be told it, a short instruction" }.
  - site: only if it carries on at a dangerous place they now know of — { "name", "hint" (direction and distance from here), "brief" } — else null.`}
- fallout: only when a questline goal is blocked: what the failure leaves behind that could become a later story — { "name", "description" (one sentence) }. Else null.

## How goals are written
${GOAL_RULES}

Return ONLY JSON:
{ "goals": [{ "id": "...", "status": "met | open | blocked", "evidence": "..." }], "choice": null, "villainEscaped": null, "next": null, "fallout": null }`;
}

/** The goal judge (quests/plan.ts writeGoals): a strict yes/no read of each goal, for what a word list can't see. */
export function goalJudgePrompt(p: { quest: { name: string; description: string }; goals: string[] }): string {
  return `You check the goals written for a tabletop RPG quest. Answer strictly — a goal that only half passes fails.

## The quest, as the party heard it
${p.quest.name} — ${p.quest.description}

## The goals
${p.goals.map((g, i) => `${i + 1}. ${g}`).join('\n')}

For each goal, three yes/no questions:
- asked: is it part of the job? The problem the quest is about being found out or ended IS the job — yes, even if the one asking only said what they want to know or have back. No only when it reaches past the problem: the asker's wider plans or fortunes, other places or people the problem never touched, or how things go long after.
- checkable: could someone reading what happened at the table say whether it is true? It must be a fact about people, places or things. No if it is anyone's feelings, trust, fear or confidence.
- settling: is it only about pay, or the one asking being handed, shown or told the result? (Yes is bad.) Something put right in the world is not settling up.

Return ONLY JSON:
{ "goals": [{ "n": 1, "asked": true, "checkable": true, "settling": false, "why": "a few words, only when a question fails" }] }`;
}

/** The confirmation (quests/checker.ts askChecker): one decision that would end a questline, read again on its own. */
export function goalSettledPrompt(p: { goal: string; status: 'met' | 'blocked'; evidence: string; how: string; chat: string }): string {
  return `You check one decision about a tabletop RPG questline, strictly.

## The goal
${p.goal}

## What happened
${p.how}
${p.chat || '(nothing recorded)'}

## The decision
${p.status === 'met' ? 'It is MET: true now and settled.' : 'It is BLOCKED: it can never be true now.'} Evidence given: ${p.evidence || '(none)'}

## What the words mean
- Met: true now, however it came about. Only a goal that says something STAYS or REMAINS as it is (kept safe, untouched, still there) waits longer: it is met once the threat to it is gone for good, and not while that threat is still out there. A goal that something has happened — arrived, been found, been freed, come home — is met the moment it is true, whatever dangers remain elsewhere.
- Blocked: it can never be true now — who it needs is dead, what it needs is destroyed, the place is gone. A goal that is only not true yet, harder than before, or that some further deed could still bring about, is not blocked.

${p.status === 'met'
    ? `Answer three questions, each on its own:
- "trueNow": is what the goal says true right now?
- "stays": does the goal say something STAYS, REMAINS or is KEPT as it is (still there, still safe, untouched, no longer threatened) — rather than that something has happened?
- "threatGone": is whatever threatened it gone for good — nobody left who means it harm and could try again?
Return ONLY JSON: { "trueNow": true, "stays": false, "threatGone": false, "why": "a few words" }`
    : `Answer two questions, each on its own:
- "needs": the one person, thing or place the goal cannot come true without.
- "goneForGood": from what happened, is that person dead, that thing destroyed, or that place gone — for good, not just missing, away, out of reach or harder to get to?
Return ONLY JSON: { "needs": "…", "goneForGood": false, "why": "a few words" }`}`;
}
