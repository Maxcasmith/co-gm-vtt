// Pass 4: the critic. First a cold listener hears only the voiceover and says what they took from it; then a judge
// compares that with what the roadmap meant, and reads the pictures' "says" lines on their own. Notes go back to the
// pass at fault, which runs once more.
import { z } from 'zod';
import { runPass, type PassProvider } from './runPass.ts';
import type { Roadmap } from './roadmap.ts';
import type { Script } from './script.ts';
import type { Composition } from './composition.ts';

const text = z.string().trim().min(1);
const listenerSchema = z.object({
  who: text, wants: text, stakes: text, whereItEnds: text,
  unclear: z.array(z.string()),
});
export type Listening = z.infer<typeof listenerSchema>;

const LISTENER = `You have just heard the voiceover of a short film, once, with no pictures. Say what you took from it, plainly and briefly: who is speaking or who it is about, what they want, what is at stake for them, and where it ends. List every line you couldn't follow on first hearing (who did what, to whom, where), quoting it; an empty list if none. Answer only from what you heard — don't guess past it. Return only the JSON object.`;

const verdictSchema = z.object({
  script: z.object({ pass: z.boolean(), notes: z.array(z.string()) }),
  pictures: z.object({ pass: z.boolean(), notes: z.array(z.string()) }),
});
export type Verdict = z.infer<typeof verdictSchema>;

const JUDGE = `You review the opening cutscene of a tabletop RPG before it is made. You get what the story is meant to be (the plan), what a listener took from the voiceover alone, and what each picture is meant to tell, in order. The film opens on a title card with its name: the title is not part of the voiceover, so never ask for it (or the speaker's name) to be said or explained.

Script: it passes when the listener got the speaker, the want and the stakes the plan meant, could follow every line, and the ending lands where the plan's handoff is — on something the speaker does or decides, not on doubt. A beat that only lists what someone did, without showing what it changed in them, fails. So does a film without a clear beginning (the first line must set when and where it starts), a name the listener is never told the meaning of, and a beat that reads as a list of separate facts rather than one thought leading to the next, and a line that names a feeling ("I was afraid") instead of showing it through what the speaker tells, notices or does. Otherwise fail it and write each fix as a plain instruction to the writer ("say who <did the deed>", "say what <the speaker> lost when <the event> happened").
Pictures: they pass when, read in order, they tell the story on their own — each one adds something, they narrow toward the speaker's stake, and none repeats another. Otherwise fail them and write each fix as a plain instruction to the director of photography.

Fail only for a real problem a viewer would notice. Return only the JSON object.`;

export interface Review { listening: Listening; verdict: Verdict }

export async function review(provider: PassProvider, title: string, roadmap: Roadmap, script: Script, composition: Composition): Promise<Review> {
  const { value: listening } = await runPass(provider, {
    name: 'storyboard_listener', system: LISTENER,
    material: { voiceover: script.beats.flatMap(b => b.lines).join(' ') },
    schema: listenerSchema,
  });
  const { value: verdict } = await runPass(provider, {
    name: 'storyboard_judge', system: JUDGE,
    material: {
      title,
      plan: { speaker: roadmap.speaker, want: roadmap.want, obstacle: roadmap.obstacle, stake: roadmap.stake, handoff: roadmap.handoff },
      listener: listening,
      pictures: composition.shots.map((s, i) => `${i + 1}. ${s.says}`),
    },
    schema: verdictSchema,
  });
  return { listening, verdict };
}
