// Integration test for forgot/reset password over the real auth routes. Runs against the local
// co_gm_vtt_test database (create + migrate it with `pnpm --filter payments test:db`), never the dev one.
// EMAIL_PROVIDER is unset, so emails go to the console sender, which this test listens to.
import 'dotenv/config';
process.env.MYSQL_DATABASE = 'co_gm_vtt_test';
process.env.AUTH_ORIGINS = 'http://web.test';
process.env.WEB_URL = 'http://web.test';
delete process.env.EMAIL_PROVIDER;

import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import authRouter from '@/presentation/routes/AuthRoutes';
import { corsOptions, cookieOriginGuard } from '@/presentation/authCookies';
import { getDatabase } from '@/services/Database/Database';
import { ConsoleEmailSender, type EmailMessage } from '@/services/EmailService/EmailService';

const app = express();
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(cookieOriginGuard);
app.use(express.json());
app.use('/api', authRouter);

const WEB = 'http://web.test';
const email = `reset-${randomUUID()}@test.local`;
const oldPassword = 'old password here';
const newPassword = 'new password here';

let sent: EmailMessage[] = [];
vi.spyOn(ConsoleEmailSender.prototype, 'send').mockImplementation(async (message) => { sent.push(message); });

function tokenFromLastEmail(): string {
  const match = sent.at(-1)?.text.match(/reset-password\?token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('no reset link in email');
  return match[1]!;
}

const forgot = (body: object) => request(app).post('/api/auth/forgot-password').set('Origin', WEB).send(body);
const resetWith = (body: object) => request(app).post('/api/auth/reset-password').set('Origin', WEB).send(body);
const login = (password: string) => request(app).post('/api/auth/login').set('Origin', WEB).send({ email, password });

beforeEach(() => { sent = []; });

afterAll(async () => {
  await getDatabase().query('DELETE FROM users WHERE email = ?', [email]);
  await getDatabase().end();
});

describe('forgot / reset password', () => {
  it('setup: an account to reset', async () => {
    const res = await request(app).post('/api/auth/signup').set('Origin', WEB)
      .send({ firstName: 'Reset', lastName: 'Test', email, password: oldPassword, productId: 'desktop' });
    expect(res.status).toBe(200);
  });

  it('a registered email gets a reset link to the web app', async () => {
    const res = await forgot({ email });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(email);
    expect(sent[0]!.text).toContain(`${WEB}/reset-password?token=`);
  });

  it('an unknown email gets the very same reply and no email', async () => {
    const known = await forgot({ email });
    sent = [];
    const unknown = await forgot({ email: `nobody-${randomUUID()}@test.local` });
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(sent).toHaveLength(0);
  });

  it('a request with no email is a 400', async () => {
    expect((await forgot({})).status).toBe(400);
    expect((await forgot({ email: 42 })).status).toBe(400);
  });

  it('only the hash of the token is stored', async () => {
    await forgot({ email });
    const token = tokenFromLastEmail();
    const [rows] = await getDatabase().query(
      'SELECT t.tokenHash FROM password_reset_tokens t JOIN users u ON u.id = t.userId WHERE u.email = ?', [email]);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('refuses a short password with 400 and keeps the link usable', async () => {
    await forgot({ email });
    const token = tokenFromLastEmail();
    expect((await resetWith({ token, newPassword: 'short' })).status).toBe(400);
    expect((await resetWith({ token, newPassword })).status).toBe(200);
    // put the old password back for the tests below
    await forgot({ email });
    expect((await resetWith({ token: tokenFromLastEmail(), newPassword: oldPassword })).status).toBe(200);
  });

  it('missing fields are a 400', async () => {
    expect((await resetWith({})).status).toBe(400);
    expect((await resetWith({ token: 'x' })).status).toBe(400);
    expect((await resetWith({ newPassword })).status).toBe(400);
  });

  it('a made-up token is a 400', async () => {
    expect((await resetWith({ token: 'made-up', newPassword })).status).toBe(400);
  });

  it('an expired token is a 400', async () => {
    await forgot({ email });
    const token = tokenFromLastEmail();
    await getDatabase().query(
      `UPDATE password_reset_tokens t JOIN users u ON u.id = t.userId
       SET t.expiresAt = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE u.email = ? AND t.usedAt IS NULL`, [email]);
    expect((await resetWith({ token, newPassword })).status).toBe(400);
    expect((await login(oldPassword)).status).toBe(200);
  });

  it('a valid link sets the new password, works once, and signs out other sessions', async () => {
    const session = request.agent(app);
    expect((await session.post('/api/auth/login').set('Origin', WEB).send({ email, password: oldPassword })).status).toBe(200);

    await forgot({ email });
    const token = tokenFromLastEmail();
    expect((await resetWith({ token, newPassword })).status).toBe(200);

    expect((await login(newPassword)).status).toBe(200);
    expect((await login(oldPassword)).status).toBe(401);
    expect((await resetWith({ token, newPassword: 'third password' })).status).toBe(400);
    expect((await session.post('/api/auth/refresh').set('Origin', WEB).send({})).status).toBe(401);
  });
});
