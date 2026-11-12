import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import mysql from 'mysql2/promise';
import { getConnection, dbDir } from './connection.ts';

// The superadmin account can't live in a .sql seed: its password must be bcrypt-hashed, and a
// known password committed to the repo would let anyone who reads it log in as superadmin.
// So it comes from env vars at seed time. Re-running is safe: the account is upserted (the
// password is reset to the env value) and the role link is INSERT IGNORE.
export async function seedSuperadmin(conn: mysql.Connection): Promise<'seeded' | 'skipped'> {
  const email = process.env.SUPERADMIN_EMAIL?.trim();
  const password = process.env.SUPERADMIN_PASSWORD;
  if (!email || !password) {
    console.log('Skipping superadmin: set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD to create one');
    return 'skipped';
  }

  const hash = await bcrypt.hash(password, 10);
  await conn.query(
    `INSERT INTO users (id, email, firstName, lastName, password) VALUES (?, ?, 'Super', 'Admin', ?)
     ON DUPLICATE KEY UPDATE password = VALUES(password)`,
    [randomUUID(), email, hash],
  );
  await conn.query(
    `INSERT IGNORE INTO user_roles (user_id, role_id)
     SELECT u.id, r.id FROM users u JOIN roles r ON r.code = 'superadmin' WHERE u.email = ?`,
    [email],
  );
  console.log(`Seeded superadmin ${email}`);
  return 'seeded';
}

async function seed(): Promise<void> {
  const conn = await getConnection();

  const files = fs
    .readdirSync(path.join(dbDir, 'seed'))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(dbDir, 'seed', file), 'utf8');
    console.log(`Seeding ${file}`);
    await conn.query(sql);
  }

  // After the .sql files, so the 'superadmin' role row already exists.
  await seedSuperadmin(conn);

  await conn.end();
}

// Only run when invoked as a script (`pnpm seed`), not when a test imports seedSuperadmin.
if (process.argv[1] === fileURLToPath(import.meta.url)) seed();
