// Pass 1: the roadmap. Reads the source pack and decides what story the opening tells — whose voice, what they want,
// what broke, what they stand to lose, and the 4–6 beats that get there, each following from the last. No prose and no
// camera: the script and composition passes both build from this.
// General on purpose (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS"): no case from a probe or a game in it.
import { z } from 'zod';
import { comparable, runPass, type PassProvider, type PassResult } from './runPass.ts';
import { leakedNames, namedStrangers, packText, type SourcePack } from './sourcePack.ts';

export const BEAT_PURPOSES = ['normal', 'break', 'consequence', 'judgement', 'stake', 'handoff'] as const;

const text = z.string().trim().min(1);
export const roadmapSchema = z.object({
  speaker: z.object({
    who: text,
    person: z.enum(['first', 'second', 'third']),
    stance: text,
  }),
  want: text,
  obstacle: text,
  stake: text,
  handoff: text,
  echo: z.object({ phrase: text, firstMeaning: text, lastMeaning: text }),
  motif: text,
  keepOpen: z.array(text),
  beats: z.array(z.object({
    id: text,
    purpose: z.enum(BEAT_PURPOSES),
    happens: text,
    facts: z.array(z.object({ quote: text, certainty: z.enum(['established', 'suspected']) })).min(1),
    feelingBefore: text,
    feelingAfter: text,
    link: z.string(),
  })).min(4).max(6),
});
export type Roadmap = z.infer<typeof roadmapSchema>;

const VOICE: Record<SourcePack['kind'], string> = {
  character: 'The hero tells it, in the first person ("I"). They are telling someone who matters to them what happened and why they are here now.',
  campaign: 'A narrator tells it, in the third person. The narrator has an opinion about this place and the people in it — who is to blame, who is too afraid, what it will cost — and it shows. The narrator is no one in the world: never a named person from the material. The story follows the place and its trouble, not one local person: the people the party will meet in town are called by what they are (the warden, the collector), never by name.',
  dungeon: 'A narrator tells it, in the second person ("you"), to the party arriving now. The narrator has an opinion about what waits inside and why going in matters. The party has no names, faces or past: never describe them.',
};

export function roadmapSystem(kind: SourcePack['kind']): string {
  return `You are the story architect for the opening cutscene of a tabletop RPG: a short film of still images under one voiceover, played before the game starts. You do not write the voiceover and you do not plan pictures. You decide what story the opening tells.

${VOICE[kind]}

What makes an opening grip:
- One voice with a point of view. Facts alone are a report; the speaker's judgement of them makes it a story.
- It narrows. It starts wide or ordinary and ends on one person and what they stand to lose, at the moment play begins.
- Every beat follows from the one before: "because of that" or "but then". Never "and also". A beat that could be cut without breaking the chain is cut.
- It leaves the mechanics out. Say what happened and what it means to the speaker; the game shows the rest.
- One short phrase comes back. Said early it means one thing; said at the end it means more.
- It stops where play starts. It never resolves what the players are meant to do or find.

Steps:
1. Read the material. Decide what the speaker wants now, what stands in the way, and what they stand to lose if it goes wrong. Decide the handoff: where things stand at the moment play begins, said as a situation — never the players' options, tasks, deadlines or rewards; play gives them those. Write the speaker's stance as a full sentence: what they feel about what happened and who they blame. The stake is concrete: who or what is lost, and to whom, if the speaker does nothing now — never only "not knowing" or "not understanding".
2. Choose 4 to 6 beats, in order, from these purposes: normal (how things were), break (what went wrong), consequence (what that caused), judgement (how the speaker feels about it), stake (what they could lose now), handoff (where play begins). Skip a purpose the material does not support. The last beat is the handoff, and it ends on what the speaker does or decides now — a step toward play — never on doubt or on what they still don't know.
   A beat about what the speaker did or learned (training, a job, a journey) earns its place only by showing how it changed them; never list deeds.
3. For each beat, say what happens in plain words, quote the exact words of the material it rests on, and mark each quote established (the material states it) or suspected (someone only believes it). Say how the speaker feels before and after it. For every beat after the first, "link" says how it follows from the one before; for the first, leave it empty.
4. Choose the echo phrase: three to seven plain words in the speaker's own voice, that make sense said twice — once early, once at the end, where it means more. Not a quote from the material, and it names only things the material gives (never an object or act it doesn't). Choose a motif: one object, place or image that can recur.
5. List what must stay open: questions the material leaves unanswered. The opening may raise them but never answers them.

Rules:
- Use only what the material says. Never invent a person, name, place, event, motive, secret or object, and never add scenery the material doesn't give as if it were a fact. Quote it exactly.
- Never state a suspected fact as true.
- Write plainly. Every field must be clear on first reading.

Return only the JSON object.`;
}

export function checkRoadmap(pack: SourcePack, r: Roadmap): string[] {
  const source = comparable(packText(pack));
  const problems: string[] = [];
  r.beats.forEach((b, i) => {
    for (const f of b.facts) if (!source.includes(comparable(f.quote))) problems.push(`Beat ${i + 1} quotes words the material does not contain: "${f.quote}". Quote the material exactly.`);
    if (i > 0 && !b.link.trim()) problems.push(`Beat ${i + 1} has no link to the beat before it.`);
  });
  if (r.beats.at(-1)?.purpose !== 'handoff') problems.push('The last beat must be the handoff, where play begins.');
  if (new Set(r.beats.map(b => b.id)).size !== r.beats.length) problems.push('Every beat needs its own id.');
  const echoWords = r.echo.phrase.split(/\s+/).length;
  if (echoWords < 3 || echoWords > 7) problems.push('The echo phrase must be three to seven words.');
  if (r.speaker.stance.split(/\s+/).length < 5) problems.push("Write the speaker's stance as a full sentence.");
  const strangers = namedStrangers(pack, JSON.stringify(r));
  if (strangers.length) problems.push(`The party hasn't met these people yet — call them by what they are ("the warden", "the collector"), never by name: ${strangers.join(', ')}.`);
  const leaked = leakedNames(pack, JSON.stringify(r));
  if (leaked.length) problems.push(`These must stay out of the opening — the players find them in play: ${leaked.join(', ')}.`);
  return problems;
}

export const SPEAKER_PERSON: Record<SourcePack['kind'], Roadmap['speaker']['person']> = { character: 'first', campaign: 'third', dungeon: 'second' };

/** The voice is the board's kind's, whatever the model chose: the script is written in it. */
export async function writeRoadmap(provider: PassProvider, pack: SourcePack, notes?: string[]): Promise<PassResult<Roadmap>> {
  const result = await runPass(provider, {
    name: 'storyboard_roadmap',
    system: roadmapSystem(pack.kind),
    material: { title: pack.title, material: packText(pack), ...(pack.hero ? { hero: pack.hero.name } : {}) },
    schema: roadmapSchema,
    check: r => checkRoadmap(pack, r),
    ...(notes ? { notes } : {}),
  });
  return { ...result, value: { ...result.value, speaker: { ...result.value.speaker, person: SPEAKER_PERSON[pack.kind] } } };
}
