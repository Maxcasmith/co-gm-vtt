// Pass 2: the script. Turns the roadmap into one continuous voiceover, split by beat into lines the player reads one
// at a time. It sees the roadmap, never the camera plan: the composition pass works from the same roadmap alongside it.
import { z } from 'zod';
import { CLEAR_PROSE, lightLeak, placeAsObject } from '@/clearProse.ts';
import { comparable, runPass, wordCount, type PassProvider, type PassResult } from './runPass.ts';
import { leakedNames, namedStrangers, packText, type SourcePack } from './sourcePack.ts';
import type { Roadmap } from './roadmap.ts';

export const SCRIPT_WORDS = { min: 110, max: 170 } as const;
const MAX_LINE_WORDS = 30;
const MAX_BEAT_WORDS = 40;
const LAST_LINE_WORDS = 14;
const PARTY_LAST_LINE_WORDS = 22;
// A feeling said outright ("I was afraid", "I'm still angry", "she felt so alone") instead of shown.
const FEELINGS = 'afraid|frightened|scared|terrified|fearful|sad|unhappy|angry|furious|guilty|ashamed|happy|glad|relieved|hopeful|hopeless|lonely|heartbroken|grief-stricken|grieving|anxious|worried|nervous|desperate|bitter|devastated|broken|numb|helpless|overjoyed|miserable|upset';
// A feeling made the subject ("guilt pushes me", "fear gripped her").
const FEELING_AT_WORK = new RegExp(`\\b(?:guilt|fear|grief|shame|anger|rage|sorrow|dread|despair|determination|resolve|hope|regret|loneliness)\\s+(?:pushes|pushed|drives|drove|fills|filled|grips|gripped|consumes|consumed|settles|settled|weighs|weighed|gnaws|gnawed|burns|burned)\\b`, 'i');
const NAMED_FEELING = new RegExp(`\\b(?:I|I'm|I am|I was|I felt|I feel|I've been|we were|we felt|you were|you felt|he was|he felt|she was|she felt|they were|they felt)\\s+(?:still\\s+|so\\s+|very\\s+|too\\s+|always\\s+|never\\s+|more\\s+)?(?:${FEELINGS})\\b`, 'i');

const scriptSchema = z.object({
  beats: z.array(z.object({
    beat: z.string().trim().min(1),
    lines: z.array(z.string().trim().min(1)).min(1).max(5),
  })),
});
export type Script = z.infer<typeof scriptSchema>;

const PERSON: Record<Roadmap['speaker']['person'], string> = {
  first: 'first person ("I")', second: 'second person ("you")', third: 'third person',
};

// How a board ends. A hero's own opening ends on their resolve; a campaign's or crawl's turns to the players arriving,
// with what's at stake if nobody acts or the question they now face — something to go on, not one more fact.
const ENDING = {
  hero: `- The last beat says what is at stake, then ends on the speaker's decision, at the moment play begins. The final line is the strongest in the film: short (under ${LAST_LINE_WORDS} words), in the present or future tense, said with conviction — what the speaker will do, aimed at something still unknown, so the listener asks "what happens next?". No "if", "might", "maybe" or "could"; no question; nothing after it.`,
  party: `- The last beat brings the listener to the moment play begins and hands it to the arriving players. The final line turns to them: either what happens if nobody acts ("If no one <does what's needed>, <the concrete loss> by <when>.") or the question they now face ("What will you do?", "Who will <act> before <it's too late>?"). Short (under ${PARTY_LAST_LINE_WORDS} words), concrete about the stakes, never an order, never a fact about one person — something the players can act on.`,
};

export function scriptSystem(roadmap: Roadmap): string {
  return `You write the voiceover for the opening cutscene of a tabletop RPG: still images under one continuous voice. The roadmap below is decided; you write the words. Speaker: ${roadmap.speaker.who}, in the ${PERSON[roadmap.speaker.person]}. Their stance: ${roadmap.speaker.stance}

${CLEAR_PROSE}

How the voice works:
- A clear beginning: the first line sets when and where this story starts — the ordinary moment before it broke — so the listener knows they are at the start ("It began on…", "The winter…", "In <place>, …"). Not the middle of events.
- Introduce every name the first time it's said, by what it is: never a bare name the listener has to guess at ("<name>, the <what they are>", "a <what> called <name>"). A power, place or person the listener hasn't met is nothing to them until you say what it is.
- It is one person talking, not a summary. Their stance colours what they choose to say, through plain words and small concrete details only they would notice — never through grand or vague lines.
- Show feelings, never name them. No "I was afraid", "I'm still angry", "I felt guilty": the feeling lives in what the speaker chooses to tell, what they notice and what they do (a habit they kept, an object they still carry, a thing they can no longer do) — never a stock example, and never the same one twice. The listener should feel it without being told.
- Each beat's lines tell that beat's own moment completely: a listener hearing them once knows what happened, to whom and where. No riddles, no hints at something left unsaid, no line that only makes sense later.
- The last line of a beat may lead into the next one ("By the next morning…", "That was when…"), so the film flows; it never ends a beat on a question the next beat doesn't answer.
- A beat is one train of thought, not a list of facts. Each sentence follows from the one before — because of it, despite it, so — and the joins are said ("but", "so", "and still"). Choose: tell only the facts that move this moment; leave out any detail, however true, that doesn't change what the speaker feels or does next. Never one short sentence per fact.
- Say what you keep plainly. Say a suspicion as a suspicion, once — never add disclaimers about what something does or doesn't prove; the opening isn't a court.
- Where it reads naturally, the echo phrase comes back: early with its first meaning, near the end with its last. Never force it into a sentence it doesn't fit, and never give it to someone else to say — a clean line without it beats a garbled one with it.
${ENDING[roadmap.speaker.person === 'first' ? 'hero' : 'party']}
- Never explain what a picture or the echo phrase already shows: let the moment land without spelling out its meaning.
- Never ask the listener a question, and never say aloud the open questions in the roadmap: the opening leaves them open by not answering them, not by asking them.
- Never tell the players what to do or choose.

Length: ${SCRIPT_WORDS.min}–${SCRIPT_WORDS.max} words in all, at most ${MAX_BEAT_WORDS} in any one beat (the pictures change with the beats, so a long beat holds one picture too long). One to four lines per beat, each line one or two sentences and under ${MAX_LINE_WORDS} words. Write one entry per roadmap beat, in order, with its beat id.

Return only the JSON object.`;
}

// Capitalised words a line uses that the material never does: a name the writer made up. A sentence's first word,
// and words that are capitalised for other reasons, aren't names.
const NOT_NAMES = new Set(['I', 'Father', 'Mother', 'Sister', 'Brother', 'Mum', 'Dad', 'Grandmother', 'Grandfather', 'God', 'Gods']);
export function inventedNames(pack: SourcePack, lines: string[]): string[] {
  const source = packText(pack).toLowerCase();
  const names = lines.flatMap(l => l.split(/(?<=[.!?;:—])\s+/).flatMap(sentence =>
    sentence.split(/\s+/).slice(1).map(w => w.replace(/[^\p{L}'’-]/gu, '').replace(/['’]s$/, '')).filter(w => /^\p{Lu}/u.test(w))));
  return [...new Set(names)].filter(n => !NOT_NAMES.has(n) && !source.includes(n.toLowerCase()));
}

/** Three-word runs (punctuation ignored) that turn up in three or more beats, the echo phrase excepted. */
const ORDER = /^(?:step|go|find|locate|enter|begin|kill|destroy|hurry|remember|take|stop|save|follow|search|seek|get|bring|head|move|run|strike|act|choose|decide)\b(?!s)/i;

export function repeatedPhrases(beats: string[], echo: string): string[] {
  const echoWords = comparable(echo).trim();
  const beatsWith = new Map<string, number>();
  for (const beat of beats) {
    const words = comparable(beat).trim().split(' ');
    const seen = new Set<string>();
    for (let i = 0; i + 3 <= words.length; i++) seen.add(words.slice(i, i + 3).join(' '));
    for (const t of seen) beatsWith.set(t, (beatsWith.get(t) ?? 0) + 1);
  }
  const STOP = /^(?:(?:i|you|we|he|she|they|it|the|a|an|and|of|to|in|on|at|my|your|our|was|is|were|had|have|that|this|for|with|but|so|if)s?)+$/;
  return [...beatsWith].filter(([t, n]) => n >= 3 && !echoWords.includes(t) && !STOP.test(t)).map(([t]) => t);
}

export function checkScript(pack: SourcePack, roadmap: Roadmap, script: Script): string[] {
  const problems: string[] = [];
  const ids = roadmap.beats.map(b => b.id);
  if (script.beats.map(b => b.beat).join('|') !== ids.join('|')) problems.push(`Write exactly one entry per beat, in this order: ${ids.join(', ')}.`);
  const lines = script.beats.flatMap(b => b.lines);
  const all = lines.join(' ');
  const words = wordCount(all);
  if (words < SCRIPT_WORDS.min || words > SCRIPT_WORDS.max) problems.push(`The voiceover is ${words} words; it must be ${SCRIPT_WORDS.min}–${SCRIPT_WORDS.max}.`);
  for (const line of lines) if (wordCount(line) > MAX_LINE_WORDS) problems.push(`This line is too long — split it: "${line}"`);
  for (const b of script.beats) {
    const n = wordCount(b.lines.join(' '));
    if (n > MAX_BEAT_WORDS) problems.push(`Beat "${b.beat}" is ${n} words; keep each beat to ${MAX_BEAT_WORDS} or fewer.`);
  }
  // The same words in three or more beats ("…another caravan is lost") is repetition, not emphasis.
  // Players are never told what to do: a sentence opening on an order ("Step inside…", "Find them…").
  const orders = lines.filter(l => l.split(/(?<=[.!?;])\s+/).some(s => ORDER.test(s.trim())));
  if (orders.length) problems.push(`Never tell the players what to do — describe where things stand: "${orders.join('" | "')}"`);
  const repeated = repeatedPhrases(script.beats.map(b => b.lines.join(' ')), roadmap.echo.phrase);
  if (repeated.length) problems.push(`Say each thing once — these come back in three or more beats: ${repeated.map(r => `"${r}"`).join(', ')}.`);
  // The closing line: a hero's lands with conviction (short, certain, no question); a campaign's or crawl's turns to
  // the players with the stakes if nobody acts or the question they now face.
  const last = lines.at(-1)?.split(/(?<=[.!?])\s+/).at(-1)?.trim() ?? '';
  if (roadmap.speaker.person === 'first') {
    if (last && (wordCount(last) > LAST_LINE_WORDS || /\b(?:if|might|maybe|perhaps|could|whether)\b/i.test(last) || last.endsWith('?'))) {
      problems.push(`End on a short line of conviction — what the speaker will do, aimed at the unknown, under ${LAST_LINE_WORDS} words, with no "if", "might", "could" or question: "${last}"`);
    }
  } else {
    const cue = last.endsWith('?') || /\b(?:if no one|if nobody|unless)\b/i.test(last);
    if (last && (!cue || wordCount(last) > PARTY_LAST_LINE_WORDS)) {
      problems.push(`End by turning to the arriving players — what happens if nobody acts ("If no one…") or the question they now face ("What will you do?"), under ${PARTY_LAST_LINE_WORDS} words: "${last}"`);
    }
  }
  const named = lines.filter(l => NAMED_FEELING.test(l) || FEELING_AT_WORK.test(l));
  if (named.length) problems.push(`Show the feeling through what the speaker tells, notices or does — don't name it: "${named.join('" | "')}"`);
  const hedges = lines.filter(l => /\b(doesn'?t|does not|isn'?t|is not) (prove|proof)\b|\bno proof\b/i.test(l));
  if (hedges.length) problems.push(`Drop the disclaimers about proof — say the suspicion once, plainly: "${hedges.join('" | "')}"`);
  // The echo is asked for, not checked: forcing it in garbled lines on the local model (2026-11-28 probes).
  const awkward = placeAsObject(all);
  if (awkward.length) problems.push(`Say what happens and where, plainly: ${awkward.join('; ')}.`);
  if (lightLeak(all).length) problems.push('Remove the stage-lighting words from the voiceover.');
  // A first-person board speaks as "I": the hero's own name in a line (outside "I am <name>" or quoted speech) means
  // the voice slipped into telling about them.
  const hero = pack.hero?.name.split(/\s+/)[0];
  if (roadmap.speaker.person === 'first' && hero) {
    const slipped = lines.filter(l => new RegExp(`\\b${hero}\\b`).test(l.replace(/["“][^"”]*["”]/g, '').replace(new RegExp(`\\bI(?:'m| am) ${hero}\\b`), '')));
    if (slipped.length) problems.push(`The hero tells this in the first person ("I", "my"), never about themself by name: "${slipped.join('" | "')}"`);
  }
  // The narrator tells the story; it is never in it ("the narrator watches…").
  const selfNamed = lines.filter(l => /\bthe narrator\b/i.test(l));
  if (selfNamed.length) problems.push(`The narrator is never a character in the story — don't mention them: "${selfNamed.join('" | "')}"`);
  if (roadmap.speaker.person !== 'first') {
    const firstPerson = lines.filter(l => /\b(I|I'm|I've|me|my|mine)\b/.test(l.replace(/["“][^"”]*["”]/g, '')));
    if (firstPerson.length) problems.push(`The narrator is no one in the story: no "I", "me" or "my" outside quoted speech — "${firstPerson.join('" | "')}"`);
  }
  const questions = lines.filter(l => l.includes('?'));
  if (questions.length) problems.push(`Never ask the listener a question — say it plainly or leave it out: "${questions.join('" | "')}"`);
  const invented = inventedNames(pack, lines);
  if (invented.length) problems.push(`Use only names the material gives — call anyone else by what they are ("the captain", "my teacher"): ${invented.join(', ')}.`);
  const strangers = namedStrangers(pack, all);
  if (strangers.length) problems.push(`The party hasn't met these people yet — call them by what they are ("the warden", "the collector"), never by name: ${strangers.join(', ')}.`);
  const leaked = leakedNames(pack, all);
  if (leaked.length) problems.push(`These must stay out of the voiceover: ${leaked.join(', ')}.`);
  return problems;
}

export function writeScript(provider: PassProvider, pack: SourcePack, roadmap: Roadmap, notes?: string[]): Promise<PassResult<Script>> {
  return runPass(provider, {
    name: 'storyboard_script',
    system: scriptSystem(roadmap),
    material: { roadmap: { want: roadmap.want, obstacle: roadmap.obstacle, stake: roadmap.stake, handoff: roadmap.handoff, echo: roadmap.echo, neverAnswer: roadmap.keepOpen,
      // The source facts are there to draw on, not a list to recite: the writer keeps only what moves each moment.
      beats: roadmap.beats.map(({ facts, ...b }) => ({ ...b, mayDrawOn: facts.map(f => f.certainty === 'suspected' ? `${f.quote} (only suspected)` : f.quote) })) } },
    schema: scriptSchema,
    check: s => checkScript(pack, roadmap, s),
    ...(notes ? { notes } : {}),
  });
}
