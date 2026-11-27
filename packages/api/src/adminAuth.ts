import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type { Request } from 'express';
import { storedLicenseEmail } from '@/licenses/licenseFile.ts';
import { UserRepository } from '@repositories/UserRepository/UserRepository';
import { UserPermissionRepository } from '@repositories/UserPermissionRepository/UserPermissionRepository';

// The admin panel is unlocked by the password of the account that owns this install's license (the
// license's email_address). SaaS also requires that account to hold admin.access, which only the
// superadmin role grants. A good login is traded for a short-lived token sent as `x-admin-token`.

export const ADMIN_TOKEN_HEADER = 'x-admin-token';
const ADMIN_TOKEN_TTL = '8h';
const ADMIN_PERMISSION = 'admin.access';

// shortcut: per-process secret, so a restart signs every admin out and two api instances can't share
// tokens; move to a configured secret once SaaS runs more than one instance (laterbase).
const SECRET = randomBytes(32);

const users = new UserRepository();
const permissions = new UserPermissionRepository();

// Server log only (never the reply): says whose password admin wants, so a refused login can be told apart from a typo.
function refuse(reason: string): false {
  console.warn(`[admin] login refused: ${reason}`);
  return false;
}

export async function verifyAdminLogin(password: unknown): Promise<boolean> {
  if (typeof password !== 'string' || !password) return refuse('no password sent');
  const email = await storedLicenseEmail();
  if (!email) return refuse('no valid license file (missing, unknown code, or revoked)');
  const user = await users.findByEmail(email);
  if (!user?.id) return refuse(`no account for the license email ${email}`);
  if (!user.password) return refuse(`${email} has no password yet (Google sign-in only); set one with Forgot password`);
  if (!(await bcrypt.compare(password, user.password))) return refuse(`wrong password for the license owner ${email}`);
  if (process.env.DEPLOY_TARGET === 'saas' && !(await permissions.findCodesByUserId(user.id)).includes(ADMIN_PERMISSION)) {
    return refuse(`${email} lacks ${ADMIN_PERMISSION}`);
  }
  return true;
}

export function issueAdminToken(): string {
  return jwt.sign({ scope: 'admin' }, SECRET, { expiresIn: ADMIN_TOKEN_TTL, algorithm: 'HS256' });
}

export function isAdminRequest(req: Request): boolean {
  const token = req.headers[ADMIN_TOKEN_HEADER];
  if (typeof token !== 'string' || !token) return false;
  try {
    const payload = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
    return typeof payload === 'object' && payload.scope === 'admin';
  } catch {
    return false;
  }
}
