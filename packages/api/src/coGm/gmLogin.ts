import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { hashToken, tokenMatches } from '../characterAuth.ts';
import { storedLicenseEmail } from '../licenses/licenseFile.ts';
import { UserRepository } from '@repositories/UserRepository/UserRepository';
import { getWorldMeta, readCampaignFile, writeCampaignFile } from '../storage.ts';

// The GM's lobby login (docs/CO-GM.md, "The GM's seat"): picked from the lobby's Character select like a hero, with the
// owner's account password. A good one gets a token, kept as a hash in gm.json beside (never in) the party — the same
// shape as a hero's login (characterAuth.ts), so it outlives a restart.

const GM_FILE = 'gm.json';
const users = new UserRepository();

/** The account whose password opens the seat: the game's owner on SaaS; on desktop the license owner, whose password
 * also unlocks admin (adminAuth.ts). */
async function seatAccount(ownerUserId: string | undefined) {
  if (process.env.DEPLOY_TARGET === 'saas') return ownerUserId ? users.findById(ownerUserId) : null;
  const email = await storedLicenseEmail();
  return email ? users.findByEmail(email) : null;
}

/** A co-GM game's GM password checked; a new token on success (replacing the last: one GM login at a time), else null. */
export async function gmLogIn(cid: string, password: unknown): Promise<string | null> {
  if (typeof password !== 'string' || !password) return null;
  const meta = await getWorldMeta(cid);
  if (meta?.mode !== 'co-gm') return null;
  const account = await seatAccount(meta.ownerUserId);
  if (!account?.password || !(await bcrypt.compare(password, account.password))) return null;
  const token = randomBytes(32).toString('base64url');
  await writeCampaignFile(cid, GM_FILE, JSON.stringify({ authTokenHash: hashToken(token) }));
  return token;
}

/** Whether `token` is this game's current GM login. */
export async function gmTokenMatches(cid: string, token: unknown): Promise<boolean> {
  if (typeof token !== 'string' || !token) return false;
  const raw = await readCampaignFile(cid, GM_FILE);
  if (!raw) return false;
  try {
    return tokenMatches(JSON.parse(raw) as { authTokenHash?: string }, token);
  } catch { return false; }
}
