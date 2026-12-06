// Source packs read from a saved game, for the admin page and re-runs: the same inputs generation uses.
import path from 'path';
import { CAMPAIGNS_DIR, getCharacter, getWorldMeta, readCampaignFile, readEntity } from '@/storage.ts';
import { getMediaStore } from '@/storage/index.ts';
import type { WorldGenState } from '@/worldGenCore.ts';
import { LORE_FILE } from '@/dungeon/lore.ts';
import { characterPack, dungeonPack, strangerRoles, worldPack, type SourcePack, type StoryboardKind } from './sourcePack.ts';
import { townPeople } from '@/townPeople.ts';

export async function characterPackFor(campaignId: string, characterId: string): Promise<SourcePack | null> {
  const character = await getCharacter(campaignId, characterId);
  if (!character) return null;
  const portrait = await getMediaStore().get(path.join(CAMPAIGNS_DIR, campaignId, character.portraitPath));
  const genre = (await getWorldMeta(campaignId))?.genre;
  return characterPack(character, !!portrait, genre);
}

/** A world campaign's opening (worldgen.json) or a crawl's (crawlgen.json); null for a game with neither. */
export async function campaignPackFor(campaignId: string): Promise<SourcePack | null> {
  const meta = await getWorldMeta(campaignId);
  const genre = meta?.genre ? { genre: meta.genre } : {};
  const worldRaw = await readCampaignFile(campaignId, 'worldgen.json');
  if (worldRaw) {
    const st = JSON.parse(worldRaw) as WorldGenState;
    const region = st.regions[0];
    const start = region?.settlements.find(s => s.slug === st.startSlug);
    if (!region || !start) return null;
    const place = st.pass1.startLocation ? (await readEntity(campaignId, 'location', st.pass1.startLocation, ['profile']))?.match(/^#\s*(.+)$/m)?.[1]?.trim() : undefined;
    const pack = worldPack({
      name: st.world.name, overview: st.world.overview, currentState: st.world.currentState,
      town: { name: start.name, region: region.name, ...(start.brief.character ? { character: start.brief.character } : {}), ...(start.brief.draw ? { draw: start.brief.draw } : {}), ...(start.brief.tension ? { tension: start.brief.tension } : {}) },
      seal: st.pass1.seal,
      ...(st.pass1.scene ? { scene: { happens: st.pass1.scene.happens, ...(place ? { place } : {}) } } : {}),
      ...genre,
    });
    return { ...pack, roles: strangerRoles(pack, await townPeople(campaignId)) };
  }
  const crawlRaw = await readCampaignFile(campaignId, 'crawlgen.json');
  if (crawlRaw) {
    const st = JSON.parse(crawlRaw) as { synopsis?: string; opening?: Array<{ name: string; description: string }> };
    if (!st.synopsis) return null;
    const goal = st.opening?.map(g => `${g.name}: ${g.description}`).join('\n');
    const lore = await readCampaignFile(campaignId, LORE_FILE);
    return dungeonPack({ title: meta?.name ?? campaignId, synopsis: st.synopsis, ...(goal ? { goal } : {}), ...(lore ? { lore } : {}), ...genre });
  }
  return null;
}

/** A pack from a written brief rather than a saved game — Admin → Storyboards' and the storyboard builder's. */
export function briefPack(kind: StoryboardKind, title: string, material: string, appearance?: string, hidden: string[] = []): SourcePack {
  return {
    kind, title, sections: [{ label: kind === 'character' ? 'Backstory' : 'Material', text: material }], hidden,
    ...(kind === 'character' ? { hero: { name: title, hasPortrait: false, ...(appearance ? { appearance } : {}) } } : {}),
  };
}
