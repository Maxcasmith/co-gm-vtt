// POST /api/bug-reports over a real in-process app + the real MySQL database and media store.
//   npx tsx src/bugReports.integration.selfcheck.ts   (from packages/api, after `npm run migrate`)
// Creates a throwaway user (its reports cascade away with it) and deletes it plus its files afterwards.
import 'dotenv/config';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { RowDataPacket } from 'mysql2';
import { BUG_REPORT_MAX_ATTACHMENT_BYTES } from 'shared';
import { app } from './state.ts';
import { pool } from './licenses/db.ts';
import { Container } from './presentation/containers/index.ts';
import { getMediaStore } from './storage/index.ts';
import { bugReportsRouter, safeFileName } from './routes/bugReports.ts';

app.use('/api/bug-reports', bugReportsRouter);

const userId = randomUUID();
const token = Container.auth.authService.generateAccessToken({ id: userId, email: `${userId}@selfcheck.test`, firstName: 'Bug', lastName: 'Check' } as never);
const valid = {
  type: 'bug', summary: 'Door will not open', description: 'Clicked the door, nothing happened.', steps: 'Walked to the door, clicked Open.',
  frequency: 'always', category: 'exploration', playMode: 'solo', edition: 'cloud', appVersion: '0.1.0-alpha.1',
};
const post = (body: object, auth = true) => {
  const r = request(app).post('/api/bug-reports').send(body);
  return auth ? r.set('Authorization', `Bearer ${token}`) : r;
};

assert.equal(safeFileName('../../etc/passwd'), '_.._etc_passwd');
assert.equal(safeFileName('my shot.png'), 'my_shot.png');

await pool.query('INSERT INTO users (id, email, firstName, lastName) VALUES (?, ?, ?, ?)', [userId, `${userId}@selfcheck.test`, 'Bug', 'Check']);
let reportId = '';
try {
  assert.equal((await post(valid, false)).status, 401, 'signed out is refused');

  const missing = await post({ ...valid, summary: '', steps: '' });
  assert.equal(missing.status, 400);
  assert.ok(missing.body.errors.summary && missing.body.errors.steps, 'summary + steps (bug) flagged');
  assert.equal((await post({ ...valid, type: 'suggestion', steps: '' })).status, 201, 'suggestions need no steps');

  const tooBig = Buffer.alloc(BUG_REPORT_MAX_ATTACHMENT_BYTES + 1).toString('base64');
  assert.equal((await post({ ...valid, attachments: [{ fileName: 'big.png', contentType: 'image/png', base64: tooBig }] })).status, 400, 'over 5 MB refused');
  assert.equal((await post({ ...valid, attachments: [{ fileName: 'x.exe', contentType: 'application/x-msdownload', base64: 'AA==' }] })).status, 400, 'bad type refused');

  const png = Buffer.from('fake-png-bytes');
  const ok = await post({ ...valid, attachments: [{ fileName: 'my shot.png', contentType: 'image/png', base64: png.toString('base64') }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  reportId = ok.body.id;

  const [[row]] = await pool.query<RowDataPacket[]>('SELECT * FROM bug_reports WHERE id = ?', [reportId]);
  assert.equal(row!.user_id, userId);
  assert.equal(row!.status, 'new');
  assert.equal(row!.ai_model, null, 'blank optional text stored as NULL');
  const [files] = await pool.query<RowDataPacket[]>('SELECT * FROM bug_report_attachments WHERE bug_report_id = ?', [reportId]);
  assert.equal(files.length, 1);
  assert.equal(files[0]!.storage_key, `bug-reports/${reportId}/0-my_shot.png`);
  assert.deepEqual(await getMediaStore().get(files[0]!.storage_key), png, 'file bytes stored');
  console.log('bugReports selfcheck: ok');
} finally {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id FROM bug_reports WHERE user_id = ?', [userId]);
  for (const r of rows) await getMediaStore().deletePrefix(`bug-reports/${r.id}/`);
  await pool.query('DELETE FROM users WHERE id = ?', [userId]);
  await pool.end();
}
