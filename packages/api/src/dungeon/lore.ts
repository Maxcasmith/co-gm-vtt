// A dungeon's lore (Max, 2026-10-18): written before the dungeon — a crawl's history (crawlGen.ts, `lore.md`), or a
// campaign dungeon's site, built from the campaign's world (effects.ts, `dungeons/<id>.lore.md`). The dungeon is
// generated from it and the narrator plays from it; the players learn an entry only by finding it or a good roll.
import { readCampaignFile } from '../storage.ts';

/** A crawl's lore, at the campaign root. */
export const LORE_FILE = 'lore.md';
/** A campaign dungeon's own site lore. */
export const siteLoreFile = (dungeonId: string) => `dungeons/${dungeonId}.lore.md`;

/** A model's markdown, without a code fence around it. */
export const stripFence = (text: string) => text.trim().replace(/^```\w*\n?/, '').replace(/\n?```$/, '').trim();

/** The lore a dungeon is played by: its site lore, else the crawl's. */
export async function readDungeonLore(cid: string, dungeonId: string): Promise<string | undefined> {
  return (await readCampaignFile(cid, siteLoreFile(dungeonId))) ?? (await readCampaignFile(cid, LORE_FILE)) ?? undefined;
}
