import { GM_WORLD_AI_PARTS, GM_WORLD_FIELDS, blankWorldForm, type AiArea, type GmFormOf, type GmWorldAiPart, type GmWorldForm, type GmWorldKind } from 'shared';
import { getConfig } from '../storageConfig.ts';
import { withUsageTags } from '../usage.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { focused } from '../utils/llmJson.ts';
import { aiOffMessage, aiOnFor } from './gate.ts';
import { GmRefusal } from './refusal.ts';
import { listWorld, readLore, worldKind } from './worldEntities.ts';

// The world editors' AI helpers (docs/CO-GM.md, chunk 3), each behind its own editor's World Building area (the Planning
// VDM's feature worldGeneration): a whole entry from the GM's idea, the open entry's empty fields or one field again, three of a
// faction's people, three people from an idea, or a faction that stands against the open one.
// What comes back is forms for the GM to change and save — nothing is written here. Links the model makes to places
// that don't exist are dropped, never invented.

const MAX_IDEA = 1000;
const MAX_FIELD = 5000;
const MAX_OVERVIEW = 1500;
const NOTHING = 'The AI gave nothing usable. Try again';
const MEMBERS = 3;
/** Places the `places` part writes inside one. */
const PLACES = 3;

/** What each field is, for the model. Kept general: it runs for every world. */
const SHAPE: Record<GmWorldKind, Record<string, string>> = {
  npc: {
    name: 'their full name', role: 'their place in the world, a few words', race: 'a D&D species', gender: 'their gender',
    occupation: 'their work', foundAt: 'the slug of one of the places listed where they are usually found, or ""',
    personality: 'how they come across, one or two sentences', motivation: 'what they want, and what they fear',
    secret: 'something true about them they keep hidden', faction: 'the name of one of the factions listed, or "Independent"',
    crossFactionTie: 'a tie they keep to another faction, or ""',
  },
  location: {
    name: 'its name', description: 'what anyone there can see and hear, two or three sentences', kind: 'what sort of place it is, one or two words',
    in: 'the slug of the listed place it sits inside, or ""', dmNotes: 'what is hidden here or about to happen, for the GM only',
  },
  faction: {
    name: 'its name', description: 'who they are, as people outside it see them, two sentences', goals: 'what it wants',
    methods: 'how it goes about getting it', region: 'the slug of the listed place it holds sway over, or ""', seat: 'the slug of the listed place it is run from, or ""',
  },
};
/** The switch each editor's AI is behind: the editor that asked, whatever it writes (a faction's people: Factions). */
const AREA: Record<GmWorldKind, AiArea> = { npc: 'npcs', location: 'places', faction: 'factions' };
const REFS: Partial<Record<string, true>> = { foundAt: true, in: true, region: true, seat: true };

/** `slug`: the saved place the `places` part writes inside. */
export interface WorldAiAsk { kind?: unknown; part?: unknown; idea?: unknown; form?: unknown; slug?: unknown; field?: unknown }

function ideaOf(idea: unknown, needed: boolean): string {
  if ((idea === undefined || idea === null || idea === '') && !needed) return '';
  if (typeof idea !== 'string' || !idea.trim() || idea.length > MAX_IDEA) throw new GmRefusal(`Describe it in up to ${MAX_IDEA} characters`);
  return idea.trim();
}

/** The GM's open form as sent: every field text ('' when missing). */
function openForm<K extends GmWorldKind>(kind: K, raw: unknown): GmFormOf[K] {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = blankWorldForm(kind) as unknown as Record<string, unknown>;
  for (const k of GM_WORLD_FIELDS[kind] as readonly string[]) if (typeof f[k] === 'string') out[k] = (f[k] as string).slice(0, MAX_FIELD);
  if (kind === 'location' && Array.isArray(f.people)) out.people = f.people.filter(p => typeof p === 'string');
  return out as unknown as GmFormOf[K];
}

/** The model's object as a form: text fields only, a name required, links only to places that exist. */
export function modelForm<K extends GmWorldKind>(kind: K, raw: unknown, places: Set<string>): GmFormOf[K] | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Answer with one JSON object.';
  const r = raw as Record<string, unknown>;
  const out = blankWorldForm(kind) as unknown as Record<string, unknown>;
  for (const k of Object.keys(SHAPE[kind])) {
    const v = typeof r[k] === 'string' ? (r[k] as string).trim().slice(0, MAX_FIELD) : '';
    out[k] = REFS[k] && !places.has(v) ? '' : v;
  }
  if (!out.name) return 'Give it a name.';
  return out as unknown as GmFormOf[K];
}

const asJson = (kind: GmWorldKind) => JSON.stringify(SHAPE[kind], null, 1);

export interface WorldContext { overview: string; places: { slug: string; name: string }[]; factions: string[]; people: string[] }

/** The helper's prompt: stable text first, the world next, the GM's own words last (cache order). */
export function worldPrompt(kind: GmWorldKind, part: GmWorldAiPart, world: WorldContext, mine: GmWorldForm | null, idea: string, field = ''): string {
  const { places, factions, people } = world;
  const target = part === 'factionNpcs' || part === 'people' ? 'npc' : kind;
  const task = part === 'whole' ? `Write one ${kind === 'location' ? 'place' : kind === 'npc' ? 'person' : 'faction'} from the GM's idea, as this JSON:`
    : part === 'fill' ? 'Fill in the empty fields of the GM\'s entry below. Keep every field the GM already wrote as it is, and fit the new ones to it. Answer with the whole entry as this JSON:'
      : part === 'field' ? `Write the GM's entry below a new "${field}", different from the one it has, that fits the rest of it. Answer as {"${field}": "..."}, where it is:`
        : part === 'places' ? `Write ${PLACES} places that lie inside the GM's place below, each a different sort of place, as {"places": [ ... ]} where each one is this JSON:`
          : part === 'people' ? `Write ${MEMBERS} people from the GM's idea, each different in role and temper, as {"npcs": [ ... ]} where each one is this JSON:`
            : part === 'rival' ? 'Write one new faction that stands against the GM\'s faction below: it wants what that one wants, or works to stop it. Give it its own name, goals and methods, as this JSON:'
              : `Write ${MEMBERS} members of the GM's faction below, each different in role and temper, as {"npcs": [ ... ]} where each one is this JSON:`;
  return [
    'You help a human game master build their tabletop world. Answer with JSON only, no other text.',
    'Write plainly and concretely. Stay consistent with the world below and contradict nothing in it.',
    task,
    part === 'field' ? JSON.stringify({ [field]: SHAPE[kind][field] }) : asJson(target),
    '',
    `The world: ${(world.overview || 'Not written yet.').slice(0, MAX_OVERVIEW)}`,
    `Places (slug: name): ${places.map(p => `${p.slug}: ${p.name}`).join('; ') || 'none yet'}`,
    `Factions: ${factions.join('; ') || 'none yet'}`,
    `People already in it (give new ones other names): ${people.join('; ') || 'none yet'}`,
    ...(mine ? ['', `The GM's ${part === 'factionNpcs' || part === 'rival' ? 'faction' : part === 'places' ? 'place' : 'entry'}: ${JSON.stringify(mine)}`] : []),
    ...(idea ? ['', `The GM's idea: ${idea}`] : []),
  ].join('\n');

}

/** Writes one part with the model. Returns forms to show in the editor, unsaved. */
export async function writeWorldPart(cid: string, ask: WorldAiAsk): Promise<{ forms: GmWorldForm[] }> {
  const kind = worldKind(ask.kind);
  const area = AREA[kind];
  if (!aiOnFor(cid, 'worldGeneration', area)) throw new GmRefusal(aiOffMessage(area));
  const part = GM_WORLD_AI_PARTS.find(p => p === ask.part);
  if (!part) throw new GmRefusal('Pick what to write');
  if ((part === 'factionNpcs' || part === 'rival') && kind !== 'faction') throw new GmRefusal('Pick a faction first');
  if (part === 'people' && kind !== 'npc') throw new GmRefusal('People are written as NPCs');
  const field = part === 'field' ? ask.field : '';
  if (part === 'field' && !(typeof field === 'string' && field in SHAPE[kind])) throw new GmRefusal('Pick a field to write again');
  const inside = part === 'places' ? ask.slug : undefined;
  const fresh = part === 'whole' || part === 'people';
  const idea = ideaOf(ask.idea, fresh);
  const mine = fresh ? null : openForm(kind, ask.form);

  const [places, factions, people, lore] = await Promise.all([listWorld(cid, 'location'), listWorld(cid, 'faction'), listWorld(cid, 'npc'), readLore(cid)]);
  const slugs = new Set(places.map(p => p.slug));
  if (part === 'places' && (kind !== 'location' || typeof inside !== 'string' || !slugs.has(inside))) throw new GmRefusal('Pick a place to fill');
  const prompt = worldPrompt(kind, part, { overview: lore.Overview, places, factions: factions.map(f => f.name), people: people.map(p => p.name) }, mine, idea, field as string);

  const adapter = getFeatureProvider(await getConfig(), 'worldGeneration', area);
  return withUsageTags({ campaign: cid }, async () => {
    if (part === 'factionNpcs' || part === 'people') {
      const faction = mine as GmFormOf['faction'] | null;
      const got = await focused(part === 'people' ? 'gm-world-people' : 'gm-world-faction-npcs', adapter, () => {}, prompt, raw => {
        const list = (raw as { npcs?: unknown })?.npcs;
        if (!Array.isArray(list)) return 'Answer with {"npcs": [ ... ]}.';
        const forms = list.slice(0, MEMBERS).map(n => modelForm('npc', n, slugs)).filter((f): f is GmFormOf['npc'] => typeof f !== 'string');
        return forms.length ? forms : 'Give each one a name.';
      });
      if (!got) throw new GmRefusal(NOTHING);
      return { forms: faction ? got.map(f => ({ ...f, faction: faction.name })) : got };
    }
    if (part === 'places') {
      const got = await focused('gm-world-places', adapter, () => {}, prompt, raw => {
        const list = (raw as { places?: unknown })?.places;
        if (!Array.isArray(list)) return 'Answer with {"places": [ ... ]}.';
        const forms = list.slice(0, PLACES).map(p => modelForm('location', p, slugs)).filter((f): f is GmFormOf['location'] => typeof f !== 'string');
        return forms.length ? forms : 'Give each one a name.';
      });
      if (!got) throw new GmRefusal(NOTHING);
      return { forms: got.map(f => ({ ...f, in: inside as string })) };
    }
    if (part === 'field') {
      const key = field as string;
      const got = await focused('gm-world-field', adapter, () => {}, prompt, raw => {
        const v = (raw as Record<string, unknown> | null)?.[key];
        if (typeof v !== 'string' || !v.trim()) return `Answer with {"${key}": "..."}.`;
        // A link to a place that doesn't exist is dropped, never invented.
        // Wrapped: a bare string back is read as the retry message.
        return REFS[key] && !slugs.has(v.trim()) ? 'Use one of the listed place slugs.' : { text: v.trim().slice(0, MAX_FIELD) };
      });
      if (!got) throw new GmRefusal(NOTHING);
      return { forms: [{ ...mine, [key]: got.text } as GmWorldForm] };
    }
    const got = await focused(`gm-world-${part}`, adapter, () => {}, prompt, raw => modelForm(kind, part === 'fill' ? { name: (mine as { name: string }).name || undefined, ...(raw as object) } : raw, slugs));
    if (!got) throw new GmRefusal(NOTHING);
    if (!mine || part === 'rival') return { forms: [got] };
    // The GM's own words always win: only what they left empty is filled.
    const kept = Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, typeof v === 'string' && !v.trim() ? (got as unknown as Record<string, unknown>)[k] ?? v : v]));
    return { forms: [kept as unknown as GmWorldForm] };
  });
}
