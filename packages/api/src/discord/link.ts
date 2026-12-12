import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DiscordMapping } from 'shared';
import { hashToken } from '../characterAuth.ts';
import { readCampaignFile, writeCampaignFile } from '../storage.ts';

// A game's link to its Discord bot (docs/CO-GM.md "Discord bot"): discord.json in the game folder holds the bot key's
// hash (never the key) and who is who on the call. Live-play state: a saved adventure drops it (adventures/storage.ts).

export const BOT_KEY_HEADER = 'x-bot-key';

interface DiscordLink { keyHash?: string; mapping: DiscordMapping }

async function readLink(cid: string): Promise<DiscordLink> {
  const raw = await readCampaignFile(cid, 'discord.json');
  return raw ? JSON.parse(raw) as DiscordLink : { mapping: { speakers: {} } };
}

const writeLink = (cid: string, link: DiscordLink) => writeCampaignFile(cid, 'discord.json', JSON.stringify(link, null, 2));

/** A new bot key; the one before stops working. The mapping stays. */
export async function issueBotKey(cid: string): Promise<string> {
  const key = randomBytes(32).toString('base64url');
  await writeLink(cid, { ...await readLink(cid), keyHash: hashToken(key) });
  return key;
}

export const isLinked = async (cid: string) => !!(await readLink(cid)).keyHash;

export async function botKeyMatches(cid: string, key: unknown): Promise<boolean> {
  const { keyHash } = await readLink(cid);
  if (typeof key !== 'string' || !keyHash) return false;
  const a = Buffer.from(hashToken(key));
  const b = Buffer.from(keyHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const readMapping = async (cid: string) => (await readLink(cid)).mapping;

export async function writeMapping(cid: string, mapping: DiscordMapping): Promise<void> {
  await writeLink(cid, { ...await readLink(cid), mapping });
}
