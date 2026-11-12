// Integration test for cookie-based login. Runs against the local co_gm_vtt_test database
// (create + migrate it with `pnpm --filter payments test:db`), never the dev database.
import 'dotenv/config';
process.env.MYSQL_DATABASE = 'co_gm_vtt_test';
process.env.AUTH_ORIGINS = 'http://web.test,http://payments.test';

import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { afterAll, describe, expect, it } from 'vitest';
import authRouter from '@/presentation/routes/AuthRoutes';
import userRouter from '@/presentation/routes/UserRoutes';
import { corsOptions, cookieOriginGuard } from '@/presentation/authCookies';
import { getDatabase } from '@/services/Database/Database';

const app = express();
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(cookieOriginGuard);
app.use(express.json());
app.use('/api', authRouter);
app.use('/api', userRouter);

const WEB = 'http://web.test';
const email = `cookie-${randomUUID()}@test.local`;
const password = 'correct horse battery';

function cookiesOf(res: request.Response): string[] {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw ?? [];
}
function cookie(res: request.Response, name: string): string | undefined {
  return cookiesOf(res).find(c => c.startsWith(`${name}=`));
}

async function signUp() {
  return request(app).post('/api/auth/signup').set('Origin', WEB)
    .send({ firstName: 'Cookie', lastName: 'Test', email, password, productId: 'desktop' });
}

afterAll(async () => {
  await getDatabase().query('DELETE FROM users WHERE email = ?', [email]);
  await getDatabase().end();
});

describe('cookie auth', () => {
  let agent: ReturnType<typeof request.agent>;

  it('signup sets httpOnly login cookies and never puts tokens in the body', async () => {
    const res = await signUp();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ expires_in: expect.any(Number) });
    expect(cookie(res, 'access_token')).toMatch(/HttpOnly/);
    expect(cookie(res, 'access_token')).toMatch(/SameSite=Lax/);
    expect(cookie(res, 'refresh_token')).toMatch(/HttpOnly/);
    expect(cookie(res, 'refresh_token')).toMatch(/Path=\/api\/auth/);
    expect(cookie(res, 'signed_in')).not.toMatch(/HttpOnly/);
  });

  it('the access cookie outlives its 15-minute token, so an expired login says "expired", not "logged out"', async () => {
    const res = await request(app).post('/api/auth/login').set('Origin', WEB).send({ email, password });
    const refreshAge = cookie(res, 'refresh_token')!.match(/Max-Age=(\d+)/)![1];
    expect(cookie(res, 'access_token')).toContain(`Max-Age=${refreshAge}`);
  });

  it('an expired access token gets TOKEN_EXPIRED (which tells pages to refresh)', async () => {
    const expired = jwt.sign({ sub: 'x', email, name: 'x', exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET!);
    const res = await request(app).get('/api/users/me').set('Cookie', `access_token=${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_EXPIRED');
  });

  it('signup does not grant the product it was sent (only a paid purchase does)', async () => {
    const [rows] = await getDatabase().query(
      'SELECT 1 FROM user_product up JOIN users u ON u.id = up.userId WHERE u.email = ?', [email]);
    expect(rows).toHaveLength(0);
  });

  it('login cookie authenticates /users/me, with no permissions for a plain account', async () => {
    agent = request.agent(app);
    const login = await agent.post('/api/auth/login').set('Origin', WEB).send({ email, password });
    expect(login.status).toBe(200);
    const me = await agent.get('/api/users/me');
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(email);
    expect(me.body.permissions).toEqual([]);
  });

  it('refresh works from the cookie alone', async () => {
    const res = await agent.post('/api/auth/refresh').set('Origin', WEB).send({});
    expect(res.status).toBe(200);
    expect(cookie(res, 'access_token')).toBeDefined();
  });

  it('refresh without a cookie is 401', async () => {
    const res = await request(app).post('/api/auth/refresh').set('Origin', WEB).send({});
    expect(res.status).toBe(401);
  });

  it('a cookie-carrying POST from a foreign origin is refused (CSRF guard)', async () => {
    const res = await agent.post('/api/auth/refresh').set('Origin', 'http://evil.test').send({});
    expect(res.status).toBe(403);
  });

  it('CORS gives credentials only to our own origins', async () => {
    const ours = await request(app).get('/api/users/me').set('Origin', WEB);
    expect(ours.headers['access-control-allow-origin']).toBe(WEB);
    expect(ours.headers['access-control-allow-credentials']).toBe('true');
    const theirs = await request(app).get('/api/users/me').set('Origin', 'http://evil.test');
    expect(theirs.headers['access-control-allow-origin']).toBe('*');
    expect(theirs.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('logout clears the cookies and kills the session server-side', async () => {
    const before = await agent.get('/api/users/me');
    expect(before.status).toBe(200);
    // Keep a copy of the refresh cookie to prove it's dead even if someone saved it.
    const stolen = await agent.post('/api/auth/refresh').set('Origin', WEB).send({});
    const stolenRefresh = cookie(stolen, 'refresh_token')!.split(';')[0]!;

    const out = await agent.post('/api/auth/logout').set('Origin', WEB).send({});
    expect(out.status).toBe(200);
    expect(cookie(out, 'access_token')).toMatch(/Expires=Thu, 01 Jan 1970/);

    const replay = await request(app).post('/api/auth/refresh').set('Origin', WEB).set('Cookie', stolenRefresh).send({});
    expect(replay.status).toBe(401);
  });
});

describe('refresh token grace window', () => {
  const refreshValue = (res: request.Response) => cookie(res, 'refresh_token')!.split(';')[0]!; // "refresh_token=…"
  const refreshWith = (refreshCookie: string) =>
    request(app).post('/api/auth/refresh').set('Origin', WEB).set('Cookie', refreshCookie).send({});

  async function freshSession() {
    const login = await request(app).post('/api/auth/login').set('Origin', WEB).send({ email, password });
    const first = refreshValue(login);
    const rotated = await refreshWith(first); // first is now the "old" token
    return { old: first, successor: refreshValue(rotated) };
  }

  it('the old token, reused within 30 seconds, gets the same successor back (a lost reply, not theft)', async () => {
    const { old, successor } = await freshSession();
    const retry = await refreshWith(old);
    expect(retry.status).toBe(200);
    expect(refreshValue(retry)).toBe(successor);
    expect((await refreshWith(successor)).status).toBe(200); // the session carries on normally
  });

  it('after 30 seconds, reuse is treated as theft and the whole session is revoked', async () => {
    const { old, successor } = await freshSession();
    const oldValue = old.split('=')[1];
    await getDatabase().query('UPDATE refresh_tokens SET updatedAt = NOW() - INTERVAL 1 MINUTE WHERE refreshToken = ?', [oldValue]);
    const reuse = await refreshWith(old);
    expect(reuse.body.code).toBe('TOKEN_REUSE_DETECTED');
    expect((await refreshWith(successor)).status).toBe(401);
  });

  it('within 30 seconds but the successor was already used: still theft', async () => {
    const { old, successor } = await freshSession();
    await refreshWith(successor); // the chain moved on
    expect((await refreshWith(old)).body.code).toBe('TOKEN_REUSE_DETECTED');
  });

  it('after logout, the old token gets nothing', async () => {
    const { old, successor } = await freshSession();
    await request(app).post('/api/auth/logout').set('Origin', WEB).set('Cookie', successor).send({});
    expect((await refreshWith(old)).status).toBe(401);
  });
});
