import { pool } from './db.ts';
import type { RowDataPacket } from 'mysql2';

export interface License {
  id: string;
  name: string;
  emailAddress: string;
  licenseCode: string;
  redeemedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface LicenseRow extends RowDataPacket {
  id: string;
  name: string;
  email_address: string;
  license_code: string;
  redeemed_at: string | null;
  created_at: string;
  updated_at: string;
}

function toLicense(row: LicenseRow): License {
  return {
    id: row.id,
    name: row.name,
    emailAddress: row.email_address,
    licenseCode: row.license_code,
    redeemedAt: row.redeemed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Licenses are created only by the payments service, when a Desktop purchase is paid for.
// A license whose purchase was refunded has revoked_at set and is treated as if it doesn't exist.
export async function findLicenseByCode(licenseCode: string): Promise<License | null> {
  const [rows] = await pool.query<LicenseRow[]>('SELECT * FROM licenses WHERE license_code = ? AND revoked_at IS NULL', [licenseCode]);
  return rows[0] ? toLicense(rows[0]) : null;
}

// Licenses aren't FK'd to users.id (see the seed comment — desktop-only, bought before or
// without a web account) — email is the only link back to whoever redeemed it.
export async function findLicenseByEmail(emailAddress: string): Promise<License | null> {
  const [rows] = await pool.query<LicenseRow[]>('SELECT * FROM licenses WHERE email_address = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', [emailAddress]);
  return rows[0] ? toLicense(rows[0]) : null;
}

// Returns null if the code doesn't exist, 'already_redeemed' if it's used, or the redeemed License.
export async function redeemLicense(licenseCode: string): Promise<License | null | 'already_redeemed'> {
  const existing = await findLicenseByCode(licenseCode);
  if (!existing) return null;
  if (existing.redeemedAt) return 'already_redeemed';
  await pool.query('UPDATE licenses SET redeemed_at = NOW() WHERE license_code = ? AND redeemed_at IS NULL AND revoked_at IS NULL', [licenseCode]);
  return findLicenseByCode(licenseCode);
}
