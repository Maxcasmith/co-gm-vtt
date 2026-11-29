// Pass 5: assembly, in code. Joins the script and the composition into the film the player runs, and writes each
// image's prompt from the look, the layer and the cast bible. No model: nothing here is a creative choice.
import type { FilmAsset, FilmLayer, FilmShot, FilmTransition, StoryboardFilm } from 'shared';
import type { SourcePack } from './sourcePack.ts';
import { artDirection } from './style.ts';
import type { Roadmap } from './roadmap.ts';
import type { Cast } from './cast.ts';
import type { Script } from './script.ts';
import type { Composition, CompositionShot } from './composition.ts';

const TRANSITION_MS: Record<FilmTransition, number> = { cut: 0, dissolve: 900, 'fade-black': 1200, 'state-dissolve': 1600 };
const HOLD_MS = 900, LAST_HOLD_MS = 3000, SILENT_HOLD_MS = 3500;
const FADE_MS = 1500;

/** A beat's lines shared over its shots in order; the later shot of a pair gets the turn (the larger half). */
export function splitLines(given: string[], shots: number): string[][] {
  // Fewer lines than shots: break them into sentences first, so no shot of the beat stands silent needlessly.
  const lines = given.length < shots ? given.flatMap(l => l.split(/(?<=[.!?])\s+(?=[A-Z"“])/)) : given;
  const out: string[][] = [];
  let from = 0;
  for (let i = 0; i < shots; i++) {
    const take = Math.floor((lines.length - from) / (shots - i));
    out.push(lines.slice(from, from + take));
    from += take;
  }
  return out;
}

const LAYER_KIND: Record<FilmAsset['role'], string> = {
  plate: 'The full scene, edge to edge.',
  subject: 'Only this subject, on a transparent background, lit to sit in the scene below it.',
  overlay: 'Only this element, on a transparent background, spread across the whole frame so it can lie over another picture.',
  light: 'Only this light (a beam, glow or haze), on a transparent background.',
};

const sentence = (s: string) => /[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`;

// Image models refuse a picture that says outright someone is dead, even when nothing graphic is asked for. The picture
// is the same either way (a still figure, eyes closed), so the words are softened and the voiceover carries the death.
const STILLNESS: Array<[RegExp, string]> = [
  [/\b(?:a |the )?(?:corpse|dead body)\b/gi, 'a still figure'],
  [/\b(?:unmistakably |clearly |now |lying |lies |lay )?dead\b/gi, 'lying still with eyes closed, as if asleep'],
  [/\blifeless(?:ly)?\b/gi, 'motionless'],
];
// Image models add arms and fingers when a pose is busy; said outright in every picture with people in it.
export const ANATOMY = 'Correct anatomy: every person has exactly two arms and two hands with five fingers each, in a simple, natural pose; no extra or merged limbs. Weapons and tools they carry stay stowed on the belt, back or hip unless this shot shows them in use.';

export const softenDeath =(text: string) => STILLNESS.reduce((t, [re, to]) => t.replace(re, to), text);

export function assetPrompt(look: Composition['look'], shot: CompositionShot, layer: CompositionShot['layers'][number], cast: Cast, genre?: SourcePack['genre'], portraitSetsStyle = false): string {
  const castById = new Map([...cast.people, ...cast.things].map(e => [e.id, e]));
  const who = layer.cast.flatMap(id => { const e = castById.get(id); return e ? [`${e.name}: ${e.traits}`] : []; });
  return [
    `A still for a cinematic cutscene. ${artDirection(genre, portraitSetsStyle)} ${sentence(look.medium)} Palette: ${sentence(look.palette)} Light: ${shot.light} (${look.light.replace(/\.$/, '')}).`,
    `${shot.framing} shot. ${softenDeath(layer.shows)}`,
    who.length ? `As they must look:\n${who.map(w => `- ${w}`).join('\n')}` : '',
    who.length ? ANATOMY : '',
    LAYER_KIND[layer.role],
    // The figures of a layered shot are drawn on their own and laid over this.
    layer.role === 'plate' && shot.layers.some(l => l.role === 'subject') ? 'Only the place itself: no people or creatures in it — they are drawn separately and laid over it.' : '',
    'Anyone dead or badly hurt is drawn lying still with eyes closed, as if asleep: no blood, wounds or gore.',
    'No text, lettering, numbers, captions, borders or frames.',
  ].filter(Boolean).join('\n');
}

export function assemble(pack: SourcePack, roadmap: Roadmap, cast: Cast, script: Script, composition: Composition): StoryboardFilm {
  const heroIds = new Set(cast.people.filter(p => p.isHero).map(p => p.id));
  const linesByBeat = new Map(script.beats.map(b => [b.beat, b.lines]));
  const shotsByBeat = new Map<string, CompositionShot[]>();
  for (const s of composition.shots) shotsByBeat.set(s.beat, [...(shotsByBeat.get(s.beat) ?? []), s]);
  const lineShare = new Map<CompositionShot, string[]>();
  for (const [beat, shots] of shotsByBeat) {
    // A pair's first shot is the moment before the change: it holds in silence, and the beat's words arrive with the
    // change — so the "before" picture never carries the line that breaks it.
    const speaking = shots.filter((s, i) => !shots[i + 1]?.pairOf || shots[i + 1]!.pairOf !== s.id);
    splitLines(linesByBeat.get(beat) ?? [], speaking.length).forEach((l, i) => lineShare.set(speaking[i]!, l));
  }

  const assets: FilmAsset[] = [];
  const known = new Set<string>();
  const plateOf = new Map<string, string>();
  const shots: FilmShot[] = composition.shots.map((s, i) => {
    const layers: FilmLayer[] = s.layers.map(l => {
      const asset = l.reuse && known.has(l.reuse) ? l.reuse : l.id;
      if (!known.has(asset)) {
        known.add(asset);
        const pairedPlate = s.pairOf && l.role === 'plate' ? plateOf.get(s.pairOf) : undefined;
        // A paired plate is drawn from the first of the pair (which already carries any likeness); then the hero's portrait.
        const reference = pairedPlate ?? (l.cast.some(id => heroIds.has(id)) && pack.hero?.hasPortrait ? 'portrait'
          : l.role === 'plate' ? undefined : s.layers[0] && s.layers[0].id !== l.id ? s.layers[0].reuse ?? s.layers[0].id : undefined);
        assets.push({
          id: asset, role: l.role, canvas: s.canvas, transparent: l.role !== 'plate',
          prompt: assetPrompt(composition.look, s, l, cast, pack.genre, !!pack.hero?.hasPortrait) + (pairedPlate ? '\nThe same place, framing and camera as the reference image; change only the light and what the shot says has changed.' : ''),
          ...(reference ? { reference } : {}),
        });
      }
      if (l.role === 'plate') plateOf.set(s.id, asset);
      return {
        asset, depth: l.depth,
        ...(l.appear > 0 ? { fadeIn: { at: l.appear, ms: FADE_MS } } : {}),
        ...(l.leave !== null ? { fadeOut: { at: l.leave, ms: FADE_MS } } : {}),
      };
    });
    const lines = lineShare.get(s) ?? [];
    const last = i === composition.shots.length - 1;
    return {
      id: s.id, beat: s.beat, canvas: s.canvas, lines, layers,
      camera: { from: s.camera.from, to: s.camera.to, easing: s.camera.easing },
      ...(s.pairOf ? { pairOf: s.pairOf } : {}),
      holdMs: !lines.length ? SILENT_HOLD_MS : last ? LAST_HOLD_MS : HOLD_MS,
      transition: { effect: s.transition, ms: TRANSITION_MS[s.transition] },
      grade: { from: s.grade.from, ...(s.grade.to && s.grade.to !== s.grade.from ? { to: s.grade.to } : {}) },
      // Each kind once: two of the same would just draw over each other.
      ...(s.effects.length ? { effects: s.effects.filter((e, i) => s.effects.findIndex(o => o.kind === e.kind) === i) } : {}),
    };
  });
  return { version: 2, kind: pack.kind, speaker: roadmap.speaker.who, assets, shots };
}
