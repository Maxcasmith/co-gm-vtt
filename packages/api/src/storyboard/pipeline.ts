// The director: runs the storyboard passes in order and returns every pass's output with the assembled film.
//   0 source pack (caller) → 1 roadmap → 1b cast ∥ 2 script → 3 composition → 4 critic → (2/3 once more with notes) → 5 assembly
// Images are made afterwards from the film's assets (storyboard images step); nothing here calls an image model.
import type { StoryboardDirectionView, StoryboardFilm } from 'shared';
import type { PassProvider } from './runPass.ts';
import { tidyRoles, type SourcePack } from './sourcePack.ts';
import { writeRoadmap, type Roadmap } from './roadmap.ts';
import { writeCast, type Cast } from './cast.ts';
import { writeScript, type Script } from './script.ts';
import { writeComposition, type Composition } from './composition.ts';
import { writeShotPlan } from './shotPlan.ts';
import { review, type Review } from './critic.ts';
import { assemble } from './assemble.ts';
import { withoutNames } from '@/session-processor/promptsDungeon.ts';

export interface Direction {
  pack: SourcePack;
  roadmap: Roadmap;
  cast: Cast;
  script: Script;
  composition: Composition;
  review: Review;
  /** Checks each pass still failed after its retry. */
  problems: Record<'roadmap' | 'cast' | 'script' | 'composition', string[]>;
  /** Which passes ran again on the critic's notes. */
  revised: Array<'script' | 'composition'>;
  film: StoryboardFilm;
}

export interface DirectOptions {
  /** 0..1 as the passes finish, with what just finished. */
  onProgress?: (fraction: number, label: string) => void;
}

export async function directStoryboard(provider: PassProvider, pack: SourcePack, { onProgress }: DirectOptions = {}): Promise<Direction> {
  const step = (fraction: number, label: string) => onProgress?.(fraction, label);
  const roadmap = await writeRoadmap(provider, pack);
  step(0.2, 'roadmap');
  const [cast, script0, plan] = await Promise.all([writeCast(provider, pack, roadmap.value), writeScript(provider, pack, roadmap.value), writeShotPlan(provider, pack, roadmap.value)]);
  step(0.4, 'cast and script');
  const composition0 = await writeComposition(provider, pack, roadmap.value, cast.value, plan.value);
  step(0.6, 'composition');
  const first = await review(provider, pack.title, roadmap.value, script0.value, composition0.value);
  step(0.7, 'review');

  const revised: Direction['revised'] = [];
  const [script, composition] = await Promise.all([
    first.verdict.script.pass || !first.verdict.script.notes.length ? script0
      : (revised.push('script'), writeScript(provider, pack, roadmap.value, [...first.verdict.script.notes, ...first.listening.unclear.map(l => `A listener couldn't follow this line on one hearing — rewrite it plainly: "${l}"`)])),
    first.verdict.pictures.pass || !first.verdict.pictures.notes.length ? composition0
      : (revised.push('composition'), writeComposition(provider, pack, roadmap.value, cast.value, plan.value, first.verdict.pictures.notes)),
  ]);
  // A revision that fails more of the engine's checks than the draft did loses to the draft.
  const bestScript = script.problems.length <= script0.problems.length ? script : script0;
  const bestComposition = composition.problems.length <= composition0.problems.length ? composition : composition0;
  const final = revised.length ? await review(provider, pack.title, roadmap.value, bestScript.value, bestComposition.value) : first;
  step(0.9, 'revision');

  // People the party hasn't met, still named by a pass: their role goes in instead, as the arrival narration does.
  const unname = <T>(value: T): T => pack.roles?.length && pack.unmet?.length ? JSON.parse(tidyRoles(withoutNames(JSON.stringify(value), pack.roles))) as T : value;
  const finalScript = unname(bestScript.value), finalComposition = unname(bestComposition.value), finalCast = unname(cast.value);
  const film = assemble(pack, roadmap.value, finalCast, finalScript, finalComposition);
  step(1, 'assembled');
  return {
    pack, roadmap: unname(roadmap.value), cast: finalCast, script: finalScript, composition: finalComposition, review: final,
    problems: { roadmap: roadmap.problems, cast: cast.problems, script: bestScript.problems, composition: [...plan.problems.map(p => `Plan: ${p}`), ...bestComposition.problems] },
    revised, film,
  } satisfies StoryboardDirectionView;
}
