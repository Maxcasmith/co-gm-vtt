// Pass 0: everything a storyboard may draw on, in full, and what it must keep back. No model call.
// The board is told before play, so what the party is meant to find in play (the scene already under way in the
// starting town, a dungeon's own lore) stays out of the material, and its names go on the hidden list the passes are
// checked against.
import type { CampaignGenre } from 'shared';

export type StoryboardKind = 'character' | 'campaign' | 'dungeon';

export interface SourcePack {
  kind: StoryboardKind;
  title: string;
  /** The material, as labelled sections. Every fact a pass uses must be quoted from here. */
  sections: Array<{ label: string; text: string }>;
  /** Names that must not appear in anything the board says or shows. */
  hidden: string[];
  /** People the party meets in play, not yet: the board calls them by what they are ("the warden"), never by name. */
  unmet?: string[];
  /** Every person's name and role, to put the role in place of a name the passes still used. */
  roles?: Array<{ name: string; as: string }>;
  /** The hero of a character board, as the player made them. */
  hero?: { name: string; species?: string; class?: string; gender?: string; appearance?: string; hasPortrait: boolean };
  genre?: CampaignGenre;
}

const section = (label: string, text: string | undefined) => (text?.trim() ? [{ label, text: text.trim() }] : []);

export function characterPack(c: { name: string; species?: string; class?: string; background?: string; gender?: string; appearance?: string; backstory?: string }, hasPortrait: boolean, genre?: CampaignGenre): SourcePack {
  return {
    ...(genre ? { genre } : {}),
    kind: 'character',
    title: c.name,
    sections: [
      ...section('Who they are', [c.name, c.species, c.background && `${c.background} background`, c.class].filter(Boolean).join(', ')),
      ...section('Backstory', c.backstory),
    ],
    hidden: [],
    hero: {
      name: c.name, hasPortrait,
      ...(c.species ? { species: c.species } : {}), ...(c.class ? { class: c.class } : {}),
      ...(c.gender ? { gender: c.gender } : {}), ...(c.appearance?.trim() ? { appearance: c.appearance.trim() } : {}),
    },
  };
}

/** Capitalised names (one or more words, inner "of"/"the" allowed) in `text`. */
function namesIn(text: string): string[] {
  return [...new Set(text.match(/\b[A-Z][\p{L}'’-]+(?:\s+(?:of\s+|the\s+)?[A-Z][\p{L}'’-]+)*/gu) ?? [])];
}

/** Names in the hidden text that the public material never mentions (a sentence's first word is ignored when alone). */
// Capitalised for being first in a line or list item, not for being a name.
const COMMON = new Set(['The', 'This', 'These', 'That', 'Those', 'They', 'Their', 'There', 'It', 'Its', 'He', 'She', 'His', 'Her', 'We', 'Our', 'A', 'An', 'In', 'On', 'At', 'Of', 'For', 'With', 'When', 'After', 'Before', 'Now', 'Once', 'Lore', 'Site', 'Each', 'Every', 'All', 'Some', 'One', 'Two', 'Three', 'Sixty']);

export function hiddenNames(hiddenText: string, publicText: string): string[] {
  const shown = publicText.toLowerCase();
  const starts = new Set(hiddenText.split(/(?<=[.!?])\s+/).map(s => s.split(/\s+/)[0]));
  return namesIn(hiddenText).filter(n => !shown.includes(n.toLowerCase()) && !(starts.has(n) && !n.includes(' ')) && !COMMON.has(n));
}

export interface WorldSource {
  name: string;
  overview: string;
  currentState: string;
  town: { name: string; region: string; character?: string; draw?: string; tension?: string };
  /** Why the town's gates are shut as the party arrives — where play begins, so it may be told. */
  seal?: string;
  /** The scene already under way in town, which the party finds by exploring: kept back. */
  scene?: { place?: string; happens: string };
  genre?: CampaignGenre;
}

/** The world's current state without the quest-giving: a sentence with a clock time or one about what someone will
 * ask the party is a job offered in play, not part of the opening. */
export const withoutJobs = (text: string) => text.split(/(?<=[.!?])\s+/)
  .filter(s => !/\b\d{1,2}:\d{2}\b/.test(s) && !/\b(the party|asks? them|meets the party|remedy|request)\b/i.test(s)).join(' ');

export function worldPack(w: WorldSource): SourcePack {
  const sections = [
    ...section('The world', w.overview),
    ...section('What is happening now', withoutJobs(w.currentState)),
    ...section('Where play begins', [`${w.town.name}, in ${w.town.region}.`, w.town.character, w.town.draw && `What brings strangers: ${w.town.draw}`, w.town.tension && `Local trouble: ${w.town.tension}`].filter(Boolean).join(' ')),
    ...section('As the party arrives', w.seal),
  ];
  const publicText = sections.map(s => s.text).join('\n');
  const hiddenText = [w.scene?.place, w.scene?.happens].filter(Boolean).join('. ');
  // The town's people (named in the local trouble, not in the world's own story) are met in play, not in the opening.
  const worldText = sections.find(x => x.label === 'The world')?.text ?? '';
  const localText = sections.filter(x => x.label !== 'The world').map(x => x.text).join(' ');
  const place = new Set([w.town.name, w.town.region].map(n => n.toLowerCase()));
  const unmet = [...new Set(hiddenNames(localText, worldText).map(n => n.replace(/['’]s$/, '')))]
    .filter(n => !place.has(n.toLowerCase()) && !/^(?:At|In|On|By|To|From|The)\s/.test(n) && /^\p{Lu}[\p{Ll}'’-]+ \p{Lu}/u.test(n));
  return {
    kind: 'campaign', title: w.name, sections, unmet,
    hidden: [...new Set([...(w.scene?.place && !publicText.toLowerCase().includes(w.scene.place.toLowerCase()) ? [w.scene.place] : []), ...hiddenNames(hiddenText, publicText)])],
    ...(w.genre ? { genre: w.genre } : {}),
  };
}

export interface DungeonSource {
  title: string;
  synopsis: string;
  /** The opening goal(s) the party starts with. */
  goal?: string;
  /** The dungeon's lore — history the party uncovers inside, so kept back. */
  lore?: string;
  genre?: CampaignGenre;
}

export function dungeonPack(d: DungeonSource): SourcePack {
  // The goal's task list ("- Locate…", "- Begin…") is play's to hand out: only its name and plain sentences go in.
  const goal = d.goal?.split('\n').filter(l => !/^\s*[-*•]/.test(l)).join(' ').replace(/:\s*$/, '').trim();
  const sections = [...section('The scenario', d.synopsis), ...section('Why the party goes in', goal)];
  const publicText = sections.map(s => s.text).join('\n');
  return {
    kind: 'dungeon', title: d.title, sections,
    hidden: d.lore ? hiddenNames(d.lore.replace(/[#*_-]+/g, ' '), `${publicText}\n${d.title}`) : [],
    ...(d.genre ? { genre: d.genre } : {}),
  };
}

export const packText = (pack: SourcePack) => pack.sections.map(s => `## ${s.label}\n${s.text}`).join('\n\n');

/** Hidden names `text` lets slip. */
/** Unmet people the board names outright. */
export function namedStrangers(pack: SourcePack, text: string): string[] {
  const lower = text.toLowerCase();
  return (pack.unmet ?? []).filter(n => lower.includes(n.toLowerCase()) || lower.includes(n.split(/s+/).at(-1)!.toLowerCase()));
}

export function leakedNames(pack: SourcePack, text: string): string[] {
  const lower = text.toLowerCase();
  return pack.hidden.filter(n => lower.includes(n.toLowerCase()));
}

/** Name → role for every unmet person: their NPC role where they have one; else how the material introduces them
 * ("<someone>'s collector, <Name>" → "the collector"); else "someone". First names count too ("Dena" as well as
 * "Dena Sar"), so a pass can't slip one through. */
export function strangerRoles(pack: SourcePack, people: Array<{ name: string; as: string }>): Array<{ name: string; as: string }> {
  const text = packText(pack);
  const bare = (n: string) => n.split(/\s+/).filter(w => !/^(?:Warden|Captain|Lord|Lady|Sir|Dame|Collector|Sergeant|Master|Mistress)$/.test(w)).join(' ');
  // Only the unmet: someone the world's own story names (its ruler, its villain) keeps their name.
  const roles: Array<{ name: string; as: string }> = [];
  for (const name of pack.unmet ?? []) {
    const known = people.find(p => p.name === name || bare(p.name) === bare(name));
    const intro = text.match(new RegExp(String.raw`(?:\p{Lu}[\p{L}'’-]*['’]s\s+)?(\p{Ll}[\p{L}-]+),\s+` + bare(name), 'u'));
    const as = known?.as ?? (intro ? `the ${intro[1]}` : 'someone');
    roles.push({ name, as });
    // Every way a pass might write them, longest first so a full name goes before its parts: "warden Dena Sar",
    // "Dena Sar", "Dena", "Sar".
    const title = name.split(/\s+/)[0]!;
    const words = bare(name).split(/\s+/);
    const aliases = [
      ...(title !== words[0] ? [`${title.toLowerCase()} ${bare(name)}`] : []),
      ...(bare(name) !== name ? [bare(name)] : []),
      ...(words.length > 1 ? [words[0]!, words.at(-1)!] : []),
    ].filter(a => a.length >= 3);
    roles.push(...aliases.map(a => ({ name: a, as })));
  }
  roles.sort((a, b) => b.name.length - a.name.length);
  return roles;
}

/** Tidies a role put in place of a name where the text already said the role: "collector the collector" → "the
 * collector", "the collector, Ilyr's collector" → "Ilyr's collector". */
export function tidyRoles(text: string): string {
  return text
    .replace(/\b(\p{L}+) (the \1)\b/giu, '$2')
    .replace(/\b[Tt]he (\p{L}[\p{L}-]*), (\p{Lu}[\p{L}'’-]*['’]s) \1\b,?/gu, '$2 $1')
    // "Ilyr's the collector" → "Ilyr's collector".
    .replace(/(\p{Lu}[\p{L}'’-]*['’]s) the\b/gu, '$1');
}
