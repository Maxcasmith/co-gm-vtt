// Points of interest (docs/GLOSSARY.md): small things to explore — a well, a bell on a post, a wayside shrine — drawn as
// a marker instead of a house or a dot. This file decides which places are one: a small call when a town's place is
// made (world gen, SCENE_BUILD, a quest plan's in-town lead) asks whether it's a building or a thing standing in the
// open, and for a RUMOR heard in town also whether it's in that town at all. The answer is the place's `poi` on the map
// (MapLocation.poi), never its .md. No answer, or a failed call, means a building — what every place was before. The
// model-facing words stay "form: building | open" (what the probe measured).
// On the world map they're landmarks, not small things: world generation seeds a few free-form wonders per region
// (buildPoiSeedPrompt) — no marker kinds, one standard marker for all — hidden until the party passes the next hex or
// hears of them. A town's are small (a well, a bell post) and come only from rumors, or when a planned quest hinges on one.
import { POI_MARKS, type PoiMark } from 'shared';
import { getConfig } from '@/storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '@/providers/index.ts';
import { logError } from '@/logger.ts';
import { CLEAR_PROSE } from '@/clearProse.ts';
import { PARTY_JOB } from '@/quests/planPrompts.ts';

export interface PlaceBrief { name: string; kind?: string | undefined; description?: string | undefined }

const FORM_LINES = `- form: "building" when people go inside it: it has walls, a roof and a way in. "open" when it stands out in a street, yard or square and nobody goes inside it: people walk up to it in the open air.
- A place with any building on it or round it is "building", even when most of it is open ground: a yard with its sheds, grounds round a hall. So is a place the text says too little about. "open" is only a single thing standing on its own.
- mark: for an open place, what its marker shows. "well" for a source of water people draw from; "bell" for a bell, horn or alarm hung in the open; "shrine" for a statue, monument, memorial or wayside shrine; "other" for any other open thing. For a building, "other".`;

export const POI_RULES = `Each item is a place inside a settlement in a tabletop RPG world: its name, what kind of place it is, and what is said about it. Decide its form.
${FORM_LINES}
Give one answer per place, with its name copied exactly. Answer as JSON.`;

/** For a RUMOR heard in a town: whether the place is in that town at all, and its form if so. Town name last. */
export const rumorPoiRules = (town: string) => `The party in a tabletop RPG has just been told about a place: its name, and what they were told of where it lies and what it is. Decide whether it is in the settlement they are in now, and its form.
- here: true when it is a place in that settlement, a spot in its streets, the way any townsfolk would give directions within it. false when it lies outside it: another settlement, the countryside, a journey of hours or days. When nothing says, true only if it is plainly a part of a town.
${FORM_LINES}
Answer as JSON.

The settlement they are in: ${town}`;

export const RUMOR_POI_SCHEMA = {
  type: 'object',
  properties: { here: { type: 'boolean' }, form: { type: 'string', enum: ['building', 'open'] }, mark: { type: 'string', enum: [...POI_MARKS] } },
  required: ['here', 'form', 'mark'],
  additionalProperties: false,
};

export const POI_SCHEMA = {
  type: 'object',
  properties: {
    places: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, form: { type: 'string', enum: ['building', 'open'] }, mark: { type: 'string', enum: [...POI_MARKS] } },
        required: ['name', 'form', 'mark'],
        additionalProperties: false,
      },
    },
  },
  required: ['places'],
  additionalProperties: false,
};

export const poiInput = (places: PlaceBrief[]): string =>
  places.map(p => `- ${p.name}${p.kind ? ` (${p.kind})` : ''}${p.description ? `: ${p.description.replace(/\s+/g, ' ').trim()}` : ''}`).join('\n');

/** Reads the call's reply: each place's mark when it's open, null when it's a building, unanswered or the reply is
 * junk. Matched by name, falling back to order. */
export function readPoiMarks(places: PlaceBrief[], raw: string): Array<PoiMark | null> {
  let got: Array<{ name?: string; form?: string; mark?: string }> = [];
  try { got = (JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { places?: typeof got }).places ?? []; } catch { return places.map(() => null); }
  const key = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return places.map((p, i) => {
    const a = got.find(g => key(g.name) === key(p.name)) ?? (got.length === places.length ? got[i] : undefined);
    if (a?.form !== 'open') return null;
    return (POI_MARKS as readonly string[]).includes(a.mark ?? '') ? a.mark as PoiMark : 'other';
  });
}

type Ask = (system: string, user: string) => Promise<string>;
const defaultAsk = (name: string, schema: object): Ask => async (system, content) => {
  const config = await getConfig();
  const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
  return provider.chat(system, [{ role: 'user', content }], { name, schema });
};

/** The form of each place, in order: its marker when open, null for a building. Never throws — a failed call makes
 * them all buildings. `ask` is swapped by the selfcheck and the probe. */
export async function poiMarks(places: PlaceBrief[], ask?: Ask): Promise<Array<PoiMark | null>> {
  if (!places.length) return [];
  try {
    return readPoiMarks(places, await (ask ?? defaultAsk('poi_form', POI_SCHEMA))(POI_RULES, poiInput(places)));
  } catch (err) {
    logError('poiMarks', err);
    return places.map(() => null);
  }
}

/** Reads a rumor reply: null unless it's plainly in the town (junk or no answer keeps the place out of it, as before). */
export function readRumorPoi(raw: string): { mark: PoiMark | null } | null {
  try {
    const a = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { here?: unknown; form?: string; mark?: string };
    if (a.here !== true) return null;
    return { mark: a.form !== 'open' ? null : (POI_MARKS as readonly string[]).includes(a.mark ?? '') ? a.mark as PoiMark : 'other' };
  } catch { return null; }
}

/** A place heard of while the party is in `town`: in that town (with its form), or null for anywhere else. Never throws. */
export async function rumoredInTown(place: PlaceBrief, town: string, ask?: Ask): Promise<{ mark: PoiMark | null } | null> {
  try {
    return readRumorPoi(await (ask ?? defaultAsk('rumor_poi', RUMOR_POI_SCHEMA))(rumorPoiRules(town), poiInput([place])));
  } catch (err) {
    logError('rumoredInTown', err);
    return null;
  }
}

// ── World generation: a region's points of interest ─────────────────────────────────────────────────────────────

export const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;

/** One seeded landmark, read and checked: `near` is one of the names offered, `leagues` 1–6. Free-form — no marker
 * kind: the world map draws every one with the same standard marker. */
export interface PoiSeed {
  name: string; near: string; direction: (typeof COMPASS)[number]; leagues: number;
  description: string; trouble: string; quest?: { id: string; name: string; description: string };
}

/** Region notes and the places a landmark may be near go first; the count last. */
export function buildPoiSeedPrompt(worldSummary: string, region: string, regionLore: string, anchors: string[], count: number): string {
  return `${CLEAR_PROSE}

You are a tabletop RPG world-builder placing landmarks in the open country of one region: the wonders and oddities a party crossing the wilds stops to stare at — larger than life, strange, ancient or impossible, each one of a kind. Make them as bold and unusual as this world allows: whatever fits its land, its history and its magic, from the natural to the uncanny. Not dungeons, lairs or settlements, and nothing anyone lives in: each is one sight in the landscape, worth stopping at for a while and coming away with a little.

WORLD:
${worldSummary}

REGION: ${region}
${regionLore}

PLACES IN THE REGION (each landmark lies near one of these):
${anchors.map(a => `- ${a}`).join('\n')}

Return ONLY a single valid JSON object — no markdown fences, no explanation:

{
  "pois": [
    {
      "name": "string — what locals call it",
      "near": "string — exactly one of the places listed above",
      "direction": "${COMPASS.join(' | ')} — which way from that place",
      "leagues": "number, 1 to 6 — how far from it",
      "description": "string — what a traveller sees, and what is strange about it, two or three sentences",
      "trouble": "string — something wrong here that someone nearby would want put right, and why; \\"\\" for none",
      "quest": { "id": "kebab-slug", "name": "Quest Name", "description": "1–2 sentences, player-facing" }
    }
  ]
}

Requirements: each one fits this region's land, people and history, no two are alike, and none is an ordinary feature of any countryside. About one in three has a trouble, and only those have a quest — the job someone nearby would give the party to put it right. ${PARTY_JOB} The rest have "trouble": "" and no quest.

Write exactly ${count} landmarks.`;
}

/** The model's list, checked: a name, a known `near`, a direction from its list (else a seeded pick), leagues clamped
 * to 1–6, and a quest only with a trouble. Duplicate names dropped. */
export function readPoiSeeds(got: unknown, anchors: string[], pickDirection: () => (typeof COMPASS)[number]): PoiSeed[] {
  const rows = ((got ?? {}) as { pois?: unknown }).pois;
  if (!Array.isArray(rows)) return [];
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const anchorOf = new Map(anchors.map(a => [key(a), a]));
  const seen = new Set<string>();
  const out: PoiSeed[] = [];
  for (const r of rows as Array<Record<string, unknown>>) {
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    const near = typeof r.near === 'string' ? anchorOf.get(key(r.near)) : undefined;
    if (!name || !near || seen.has(key(name))) continue;
    seen.add(key(name));
    const trouble = typeof r.trouble === 'string' ? r.trouble.trim() : '';
    const q = r.quest as { id?: unknown; name?: unknown; description?: unknown } | undefined;
    const quest = trouble && q && typeof q.name === 'string' && q.name.trim() && typeof q.description === 'string' && q.description.trim()
      ? { id: typeof q.id === 'string' && q.id ? q.id : q.name, name: q.name.trim(), description: q.description.trim() } : undefined;
    out.push({
      name, near, trouble,
      direction: (COMPASS as readonly string[]).includes(r.direction as string) ? r.direction as (typeof COMPASS)[number] : pickDirection(),
      leagues: Number.isFinite(Number(r.leagues)) && r.leagues !== null && r.leagues !== '' ? Math.min(6, Math.max(1, Math.round(Number(r.leagues)))) : 2,
      description: typeof r.description === 'string' ? r.description.trim() : '',
      ...(quest ? { quest } : {}),
    });
  }
  return out;
}
