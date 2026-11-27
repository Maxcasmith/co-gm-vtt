// What a point of interest holds (docs/GLOSSARY.md): what draws the eye, what looking closer finds, and a little reward.
// Written once, the first time the party learns of it — in the background on a RUMOR (the chat that mentioned it is
// fresh: a father worrying the well made his child sick becomes the well's hook), or on demand the first time the
// narrator needs it (walked past out on the world map). The game rolls the reward: coin (3d6 sp per party level), a
// small item, or a clue to a hidden place nearby. Its text is the entity's `poi` part, DM eyes only — the narrator sees
// it with the place (entitySummaries.ts). The reward is marked given the first time the narrator pays it out with the
// tag the part names (markPoiRewards, from applyEffects).
import type { WorldMapState } from 'shared';
import { hexDistance, isVisibleLocation, isWorldMapPoint } from 'shared';
import { getConfig, listCharacters, readEntity, readEntityMeta, readManifest, readQuests, readWorldMap, updateEntityMeta, writeEntityPart } from '@/storage.ts';
import type { EntityMeta } from '@/storageEntities.ts';
import { getFeatureProvider, getFeatureProviderOr } from '@/providers/index.ts';
import { audienceTracks, groupTrack, readChatContext, sceneFor, type ChatAudience } from '@/partyGroups.ts';
import { trackHex } from '@/worldMap.ts';
import { rollDice } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';
import type { TagEffect } from '@/tag-processor.ts';

export type PoiReward = NonNullable<EntityMeta['poiReward']>;
type Ask = (system: string, user: string) => Promise<string>;

/** How far a world-map point of interest's clue may point: hidden places within this many hexes. */
const CLUE_REACH = 6;
const clean = (text: string) => text.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim();

/** The reward, rolled by the game: a clue when there's a hidden place to point at and the roll says so, an item, or coin. */
export function rollReward(roll: number, level: number, hidden: Array<{ slug: string; name: string }>, coin = () => rollDice('3d6')): PoiReward {
  if (roll < 1 / 3 && hidden.length) { const h = hidden[Math.floor(roll * 3 * hidden.length)]!; return { kind: 'rumor', target: h.slug, name: h.name }; }
  if (roll < 2 / 3) return { kind: 'item', name: '' };
  return { kind: 'coin', sp: coin() * Math.max(1, level) };
}

/** The hidden places a clue here may point to: in a town, its other hidden places; out in the world, hidden places within
 * CLUE_REACH hexes, nearest first. */
export function clueTargets(map: Pick<WorldMapState, 'locations'>, slug: string): Array<{ slug: string; name: string }> {
  const here = map.locations[slug];
  if (!here) return [];
  return Object.entries(map.locations)
    .filter(([s, l]) => s !== slug && l.kind !== 'region' && l.kind !== 'settlement' && !isVisibleLocation(l)
      && (here.parent && !isWorldMapPoint(map, slug) ? l.parent === here.parent : isWorldMapPoint(map, s) && hexDistance(l.hex, here.hex) <= CLUE_REACH))
    .sort(([, a], [, b]) => hexDistance(a.hex, here.hex) - hexDistance(b.hex, here.hex))
    .slice(0, 3)
    .map(([s, l]) => ({ slug: s, name: l.name }));
}

const REWARD_ASK: Record<PoiReward['kind'], (r: PoiReward) => string> = {
  coin: r => `where the coins are found here, in a few words — the amount is fixed: ${(r as { sp: number }).sp} silver pieces`,
  item: () => 'a small find here, worth a few silver pieces at most: "item" is its name (two to four words), "reward" a few words on it',
  rumor: r => `what here points the party on to ${(r as { name: string }).name} (a mark, a note, a carving, something left behind), one sentence that names ${(r as { name: string }).name}`,
};

/** Place, trouble and quest first; the recent chat last. */
export const poiHookRules = (reward: PoiReward) => `A party in a tabletop RPG has come upon a point of interest: something to explore for a while, with a little to find. Write what the game master needs to run it. You get the place, any trouble behind it, any quest tied to it, and the recent chat. When the chat has already said something about this place — a rumour, a worry, a sighting — build on it and never contradict it.
- When the chat says what is wrong with this place or what happened there, the hook and finds show the signs of exactly that, so the party recognises it.
- Keep it plain and physical: what is really there to see, touch, hear or smell. Nothing magical, uncanny or cursed unless the notes or the chat say so.
- hook: one or two sentences — what draws the eye here, or what seems wrong, as the party would notice it on arrival.
- finds: one to three sentences — what looking closer turns up: a detail, a sign of what is wrong, something to try. Never the whole answer to a quest.
- reward: ${REWARD_ASK[reward.kind](reward)}.
- item: ${reward.kind === 'item' ? 'the find\'s name' : '""'}.
Answer as JSON.`;

export const POI_HOOK_SCHEMA = {
  type: 'object',
  properties: { hook: { type: 'string' }, finds: { type: 'string' }, reward: { type: 'string' }, item: { type: 'string' } },
  required: ['hook', 'finds', 'reward', 'item'],
  additionalProperties: false,
};

/** The part's text: what the narrator plays, and the tag that pays the reward — or that it's already found. */
export function renderPoi(name: string, hook: string, finds: string, said: string, reward: PoiReward): string {
  const tag = reward.kind === 'coin' ? `[[CURRENCY_ADD:<who finds it>:${reward.sp}:silver]]`
    : reward.kind === 'item' ? `[[PICKED_UP_ITEM:<who finds it>:${reward.name}]]` : `[[RUMOR:${reward.name}]]`;
  const what = reward.kind === 'coin' ? `${reward.sp} silver pieces — ${said}` : reward.kind === 'item' ? `${reward.name} — ${said}` : `a clue to ${reward.name}: ${said}`;
  return `## Point of interest: ${name} (DM eyes only — the hook when they arrive, the rest only as they look closer)
**Draws the eye:** ${hook}
**Looking closer:** ${finds}
${reward.given ? `**Their find:** already found (${what}).` : `**Their find:** ${what}. Give it once, when they find it: ${tag}`}
`;
}

/** The call's input: what's been said first (on 20b the chat last was mostly ignored), then the place and its quest. */
export function poiHookInput(name: string, where: string | undefined, mark: string, notes: string | null | undefined, quest: string | null | undefined, chat: string[]): string {
  return [
    `Recent chat — what has been said so far, which this place must fit:\n${chat.join('\n') || '(nothing yet)'}`,
    `The place: ${name}${where ? `, in ${where}` : ''} (${mark === 'other' ? 'a thing standing in the open' : mark === 'landmark' ? 'a landmark out in the open country' : mark}).`,
    notes && `What is written of it:\n${notes.trim()}`,
    quest && `A quest tied to it: ${quest}`,
  ].filter(Boolean).join('\n\n');
}

/** Reads the call's reply; null when there's no usable hook. */
export function readPoiHook(raw: string): { hook: string; finds: string; reward: string; item: string } | null {
  try {
    const a = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Record<string, unknown>;
    const s = (k: string) => (typeof a[k] === 'string' ? (a[k] as string).trim() : '');
    return s('hook') && s('finds') ? { hook: s('hook'), finds: s('finds'), reward: s('reward'), item: s('item') } : null;
  } catch { return null; }
}

const building = new Map<string, Promise<void>>();

/** Writes `slug`'s content once (a no-op once written, or while it's being written). Never throws. `rand` and `ask`
 * are swapped by the selfcheck. */
export function buildPoiContent(cid: string, slug: string, audience: ChatAudience, ask?: Ask, rand = Math.random): Promise<void> {
  const key = `${cid}:${slug}`;
  const running = building.get(key);
  if (running) return running;
  const run = (async () => {
    try {
      const [map, md] = await Promise.all([readWorldMap(cid), readEntity(cid, 'location', slug)]);
      const place = map?.locations[slug];
      if (!map || !place?.poi || md?.includes('## Point of interest:')) return;
      const [chars, quests, log] = await Promise.all([listCharacters(cid), readQuests(cid, ['undiscovered', 'open']), readChatContext(cid, audience)]);
      const level = chars.length ? Math.round(chars.reduce((n, c) => n + (c.level ?? 1), 0) / chars.length) : 1;
      let reward = rollReward(rand(), level, clueTargets(map, slug));
      const where = place.parent ? map.locations[place.parent]?.name : undefined;
      const quest = quests.find(q => q.relatedLocation === slug);
      // Out in the world it's a landmark, whatever its marker; in a town, the marker says what it is.
      const input = poiHookInput(place.name, where, isWorldMapPoint(map, slug) ? 'landmark' : place.poi, md, quest && `${quest.name} — ${quest.description}`, log.slice(-12).map(m => `${m.senderName}: ${clean(m.text)}`));
      const call = ask ?? (async (system: string, content: string) => {
        const config = await getConfig();
        const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
        return provider.chat(system, [{ role: 'user', content }], { name: 'poi_hook', schema: POI_HOOK_SCHEMA });
      });
      const got = readPoiHook(await call(poiHookRules(reward), input));
      if (!got) return;
      // An item with no name falls back to coin, so the reward always has something the narrator can hand over.
      if (reward.kind === 'item') reward = got.item ? { kind: 'item', name: got.item } : rollReward(1, level, []);
      await updateEntityMeta(cid, 'location', slug, m => { m.poiReward = reward; });
      await writeEntityPart(cid, 'location', slug, 'poi', renderPoi(place.name, got.hook, got.finds, got.reward, reward));
    } catch (err) {
      logError('buildPoiContent', err);
    } finally {
      building.delete(key);
    }
  })();
  building.set(key, run);
  return run;
}

/** Points of interest out in the world on the group's hex or the next one — the narrator's "### Points of interest
 * nearby" (a town's is its current place, shown with the place itself). */
export function poisNear(map: WorldMapState, hex: { q: number; r: number }): string[] {
  return Object.entries(map.locations)
    .filter(([s, l]) => l.poi && isVisibleLocation(l) && isWorldMapPoint(map, s) && hexDistance(l.hex, hex) <= 1)
    .map(([s]) => s);
}

/** Whether `effects` pay out a reward: coin as any silver (or more) to anyone, an item by its name, a clue by its place. */
export function paysOut(reward: PoiReward, effects: TagEffect[]): boolean {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return effects.some(e =>
    reward.kind === 'coin' ? e.type === 'currency_add'
      : reward.kind === 'item' ? e.type === 'inventory_add' && e.items.some(i => key(i.name).includes(key(reward.name)) || key(reward.name).includes(key(i.name)))
        : e.type === 'rumor' && key(e.locationName) === key(reward.name));
}

/** The points of interest where `audience`'s group is: the place it's at, if that's one, and any on or beside its hex. */
export async function poisHere(cid: string, audience: ChatAudience): Promise<string[]> {
  const [map, manifest, tracks] = await Promise.all([readWorldMap(cid), readManifest(cid), audienceTracks(cid, audience)]);
  if (!map || !manifest) return [];
  const at = (await sceneFor(cid, manifest, tracks)).currentLocation;
  const near = poisNear(map, trackHex(map, await groupTrack(cid, tracks)));
  return [...new Set([...(at && map.locations[at]?.poi ? [at] : []), ...near])];
}

/** After a turn's effects: a point of interest here whose reward they paid out is marked found, and its part says so. */
export async function markPoiRewards(cid: string, effects: TagEffect[], audience: ChatAudience): Promise<void> {
  if (!effects.some(e => e.type === 'currency_add' || e.type === 'inventory_add' || e.type === 'rumor')) return;
  for (const slug of await poisHere(cid, audience)) {
    const reward = (await readEntityMeta(cid, 'location', slug)).poiReward;
    if (!reward || reward.given || !paysOut(reward, effects)) continue;
    await updateEntityMeta(cid, 'location', slug, m => { if (m.poiReward) m.poiReward.given = true; });
    const md = await readEntity(cid, 'location', slug, ['poi']);
    if (md) await writeEntityPart(cid, 'location', slug, 'poi', md.replace(/\*\*Their find:\*\* (.*?)\. Give it once, when they find it: .*$/m, '**Their find:** already found ($1).') + '\n');
  }
}
