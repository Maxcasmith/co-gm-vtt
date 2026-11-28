// Pass 1b: the cast and props bible. Every person and object the opening shows more than once gets fixed visual traits,
// so images generated one at a time draw them the same way. The hero's look is the player's own, never the model's.
import { z } from 'zod';
import { runPass, type PassProvider, type PassResult } from './runPass.ts';
import { leakedNames, namedStrangers, packText, type SourcePack } from './sourcePack.ts';
import type { Roadmap } from './roadmap.ts';

const text = z.string().trim().min(1);
const castSchema = z.object({
  people: z.array(z.object({ id: text, name: text, isHero: z.boolean(), traits: text })),
  things: z.array(z.object({ id: text, name: text, traits: text })),
});
export type Cast = z.infer<typeof castSchema>;

const SYSTEM = `You are the costume and props designer for the opening cutscene of a tabletop RPG, drawn as separate still images. The same person or object must look the same in every image, so you fix how each one looks.

List the people who appear in the beats below and the objects a beat turns on (the motif among them) — at most eight entries in all. Leave out people only mentioned in passing (a crowd, the dead of a list) and anything that is just scenery. For each, write its visual traits in one or two sentences: for a person, age, build, hair, face, clothes and one detail that sets them apart; for an object, size, material, colour and condition.

Rules:
- Take every trait the material gives. Where it gives none, choose plain, ordinary traits that fit the setting; never add a trait that would suggest a clue, a secret or a link the material does not make (a shared colour, a matching mark).
- Ages: an adult unless the material says otherwise. Never make anyone a child the material doesn't call a child.
- Use only the names the material gives. Someone the material doesn't name gets a plain label for what they are ("the <role>", "the <relation>"), never an invented name.
- Mark the hero with isHero true; their traits are filled in from the player's own description, so write "as described" for them.
- Give every entry a short lowercase id with hyphens.

Return only the JSON object.`;

export function checkCast(pack: SourcePack, cast: Cast): string[] {
  const problems: string[] = [];
  const ids = [...cast.people, ...cast.things].map(e => e.id);
  if (new Set(ids).size !== ids.length) problems.push('Every person and object needs its own id.');
  if (pack.kind === 'character' && !cast.people.some(p => p.isHero)) problems.push('The hero must be in the cast, marked isHero.');
  if (cast.people.length + cast.things.length > 8) problems.push('List at most eight people and objects: only those a beat turns on.');
  const source = packText(pack).toLowerCase();
  for (const p of cast.people) {
    if (p.isHero) continue;
    const invented = (p.name.match(/\b[A-Z][\p{L}'’-]+/gu) ?? []).filter(w => !source.includes(w.toLowerCase()) && !/^(The|A|An|Old|Young|Elder)$/.test(w));
    if (invented.length) problems.push(`"${p.name}" is a name the material doesn't give: use a plain label for what they are.`);
  }
  const strangers = namedStrangers(pack, JSON.stringify(cast));
  if (strangers.length) problems.push(`The party hasn't met these people yet — call them by what they are ("the warden", "the collector"), never by name: ${strangers.join(', ')}.`);
  const leaked = leakedNames(pack, JSON.stringify(cast));
  if (leaked.length) problems.push(`These must stay out of the opening: ${leaked.join(', ')}.`);
  return problems;
}

/** The hero's traits are the player's own words, whatever the model wrote. */
export function withHeroLook(pack: SourcePack, cast: Cast): Cast {
  const hero = pack.hero;
  // No hero is on screen in a campaign or crawl opening, whatever the model marked.
  if (!hero) return { ...cast, people: cast.people.filter(p => !p.isHero) };
  const look = [hero.gender, hero.species, hero.class].filter(Boolean).join(' ') + (hero.appearance ? `. ${hero.appearance}` : '');
  return { ...cast, people: cast.people.map(p => p.isHero ? { ...p, name: hero.name, traits: look || p.traits } : p) };
}

export async function writeCast(provider: PassProvider, pack: SourcePack, roadmap: Roadmap): Promise<PassResult<Cast>> {
  const result = await runPass(provider, {
    name: 'storyboard_cast',
    system: SYSTEM,
    material: { material: packText(pack), motif: roadmap.motif, beats: roadmap.beats.map(b => b.happens), ...(pack.hero ? { hero: pack.hero.name } : {}) },
    schema: castSchema,
    check: c => checkCast(pack, c),
  });
  return { ...result, value: withHeroLook(pack, result.value) };
}
