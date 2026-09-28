import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import type { Character, WorldMeta } from 'shared';

// Character credentials. A character logs in with its password (+ the campaign's game password)
// and gets a random auth token; only hashes of either are ever stored. The token is what the game
// socket presents at connection (socketHandlers/index.ts) — see CLAUDE-README "Character auth".

/** "scrypt:<salt>:<hash>", both hex. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Checks `password` against the stored hash — or, for a character saved before hashing, the legacy plain-text field. */
export function passwordMatches(char: Pick<Character, 'passwordHash' | 'password'>, password: string): boolean {
  if (char.passwordHash) {
    const [, salt, hash] = char.passwordHash.split(':');
    if (!salt || !hash) return false;
    return safeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
  }
  return !!char.password && safeEqual(Buffer.from(char.password), Buffer.from(password));
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A new login token and the fields to store for it. Also moves a legacy plain-text password onto a hash. Re-issuing replaces the old token — one active login per character. */
export function issueToken(char: Pick<Character, 'passwordHash' | 'password'>, password: string): { token: string; fields: Pick<Character, 'authTokenHash' | 'passwordHash' | 'password'> } {
  const token = randomBytes(32).toString('base64url');
  return { token, fields: { authTokenHash: hashToken(token), passwordHash: char.passwordHash ?? hashPassword(password), password: undefined } };
}

export function tokenMatches(char: Pick<Character, 'authTokenHash'>, token: unknown): boolean {
  return typeof token === 'string' && !!char.authTokenHash && safeEqual(Buffer.from(hashToken(token)), Buffer.from(char.authTokenHash));
}

/** No game password set means an open game. */
export function gamePasswordMatches(meta: Pick<WorldMeta, 'gamePassword'> | null | undefined, password: unknown): boolean {
  if (!meta?.gamePassword) return true;
  return typeof password === 'string' && safeEqual(Buffer.from(meta.gamePassword), Buffer.from(password));
}

/** The character as anyone outside the server may see it — never a password or token hash. */
export function publicCharacter<T extends Partial<Character>>(char: T): Omit<T, 'password' | 'passwordHash' | 'authTokenHash'> {
  const { password: _pw, passwordHash: _ph, authTokenHash: _th, ...rest } = char;
  return rest;
}
