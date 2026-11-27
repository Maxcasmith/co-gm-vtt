// Forgot/reset password, handler by handler, against in-memory fakes (no DB, no email provider).
import { createHash } from 'node:crypto';
import bcrypt from 'bcrypt';
import { beforeEach, describe, expect, it } from 'vitest';
import { RequestPasswordResetCommandHandler } from '@commands/Auth/RequestPasswordResetCommand/RequestPasswordResetCommandHandler';
import { ResetPasswordCommandHandler } from '@commands/Auth/ResetPasswordCommand/ResetPasswordCommandHandler';
import type { IPasswordResetTokenRepository, PasswordResetToken } from '@repositories/PasswordResetTokenRepository/PasswordResetTokenRepository';
import type { EmailMessage, IEmailSender } from '@/services/EmailService/EmailService';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

interface FakeUser { id: string; email: string; password: string | null }

class FakeUsers {
  users: FakeUser[] = [];
  async findByEmail(email: string) { return this.users.find(u => u.email === email) ?? null; }
  async findById(id: string) { return this.users.find(u => u.id === id) ?? null; }
  async update({ id, data }: { id: string; data: Partial<FakeUser> }) {
    const user = this.users.find(u => u.id === id)!;
    Object.assign(user, data);
    return user;
  }
}

class FakeTokens implements IPasswordResetTokenRepository {
  rows: PasswordResetToken[] = [];
  private next = 1;
  async create(row: { userId: string; tokenHash: string; expiresAt: Date }) {
    this.rows.push({ id: String(this.next++), usedAt: null, ...row });
  }
  async findByHash(tokenHash: string) { return this.rows.find(r => r.tokenHash === tokenHash) ?? null; }
  async markUsed(id: string) {
    const row = this.rows.find(r => r.id === id);
    if (!row || row.usedAt) return false;
    row.usedAt = new Date();
    return true;
  }
  async invalidateForUser(userId: string) {
    for (const r of this.rows) if (r.userId === userId && !r.usedAt) r.usedAt = new Date();
  }
}

class FakeRefreshTokens {
  revokedFor: string[] = [];
  async revokeAllForUser(userId: string) { this.revokedFor.push(userId); }
}

class CapturingEmail implements IEmailSender {
  sent: EmailMessage[] = [];
  async send(message: EmailMessage) { this.sent.push(message); }
}

const WEB_URL = 'http://web.test';
const TTL_MINUTES = 30;
const NOW = new Date('2026-11-27T12:00:00Z');

let users: FakeUsers;
let tokens: FakeTokens;
let refresh: FakeRefreshTokens;
let email: CapturingEmail;
let clock: Date;
let requestReset: RequestPasswordResetCommandHandler;
let reset: ResetPasswordCommandHandler;

/** The raw token from the most recent email's link. */
function tokenFromEmail(index = email.sent.length - 1): string {
  const match = email.sent[index]!.text.match(/reset-password\?token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('no reset link in email');
  return match[1]!;
}

beforeEach(async () => {
  users = new FakeUsers();
  users.users.push({ id: 'u1', email: 'ava@test.local', password: await bcrypt.hash('old-password', 4) });
  users.users.push({ id: 'u2', email: 'google@test.local', password: null });
  tokens = new FakeTokens();
  refresh = new FakeRefreshTokens();
  email = new CapturingEmail();
  clock = NOW;
  const now = () => clock;
  requestReset = new RequestPasswordResetCommandHandler(users as never, tokens, email, { ttlMinutes: TTL_MINUTES, webUrl: WEB_URL, now });
  reset = new ResetPasswordCommandHandler(users as never, tokens, refresh as never, { now });
});

describe('RequestPasswordResetCommandHandler', () => {
  it('emails a reset link to a registered address', async () => {
    await requestReset.handle({ email: 'ava@test.local' });
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.to).toBe('ava@test.local');
    expect(email.sent[0]!.text).toContain(`${WEB_URL}/reset-password?token=`);
    expect(email.sent[0]!.html).toContain(`${WEB_URL}/reset-password?token=`);
  });

  it('stores only the hash of the token, never the token itself', async () => {
    await requestReset.handle({ email: 'ava@test.local' });
    const raw = tokenFromEmail();
    expect(tokens.rows).toHaveLength(1);
    expect(tokens.rows[0]!.tokenHash).toBe(sha256(raw));
    expect(JSON.stringify(tokens.rows)).not.toContain(raw);
  });

  it('sets the expiry TTL minutes from now', async () => {
    await requestReset.handle({ email: 'ava@test.local' });
    expect(tokens.rows[0]!.expiresAt.getTime()).toBe(NOW.getTime() + TTL_MINUTES * 60_000);
  });

  it('uses a different token every time', async () => {
    await requestReset.handle({ email: 'ava@test.local' });
    await requestReset.handle({ email: 'ava@test.local' });
    expect(tokenFromEmail(0)).not.toBe(tokenFromEmail(1));
  });

  it('voids older unused tokens when a new one is requested', async () => {
    await requestReset.handle({ email: 'ava@test.local' });
    await requestReset.handle({ email: 'ava@test.local' });
    expect(tokens.rows[0]!.usedAt).not.toBeNull();
    expect(tokens.rows[1]!.usedAt).toBeNull();
  });

  it('sends nothing and stores nothing for an unknown address, without throwing', async () => {
    await expect(requestReset.handle({ email: 'nobody@test.local' })).resolves.toBeUndefined();
    expect(email.sent).toHaveLength(0);
    expect(tokens.rows).toHaveLength(0);
  });

  it('ignores surrounding whitespace in the address', async () => {
    await requestReset.handle({ email: '  ava@test.local  ' });
    expect(email.sent).toHaveLength(1);
  });

  it('works for a Google-only account with no password yet', async () => {
    await requestReset.handle({ email: 'google@test.local' });
    expect(email.sent).toHaveLength(1);
  });
});

describe('ResetPasswordCommandHandler', () => {
  async function issue(address = 'ava@test.local') {
    await requestReset.handle({ email: address });
    return tokenFromEmail();
  }

  it('sets the new password', async () => {
    const token = await issue();
    await reset.handle({ token, newPassword: 'brand-new-password' });
    const user = users.users[0]!;
    expect(await bcrypt.compare('brand-new-password', user.password!)).toBe(true);
    expect(await bcrypt.compare('old-password', user.password!)).toBe(false);
  });

  it('marks the token used', async () => {
    const token = await issue();
    await reset.handle({ token, newPassword: 'brand-new-password' });
    expect(tokens.rows[0]!.usedAt).not.toBeNull();
  });

  it('signs the user out everywhere', async () => {
    const token = await issue();
    await reset.handle({ token, newPassword: 'brand-new-password' });
    expect(refresh.revokedFor).toEqual(['u1']);
  });

  it('refuses a token used once already', async () => {
    const token = await issue();
    await reset.handle({ token, newPassword: 'brand-new-password' });
    await expect(reset.handle({ token, newPassword: 'another-password' })).rejects.toThrow('INVALID_RESET_TOKEN');
  });

  it('refuses an expired token and leaves the password alone', async () => {
    const token = await issue();
    const before = users.users[0]!.password;
    clock = new Date(NOW.getTime() + TTL_MINUTES * 60_000);
    await expect(reset.handle({ token, newPassword: 'brand-new-password' })).rejects.toThrow('INVALID_RESET_TOKEN');
    expect(users.users[0]!.password).toBe(before);
  });

  it('accepts a token one second before it expires', async () => {
    const token = await issue();
    clock = new Date(NOW.getTime() + TTL_MINUTES * 60_000 - 1000);
    await expect(reset.handle({ token, newPassword: 'brand-new-password' })).resolves.toBeUndefined();
  });

  it('refuses a token that was never issued', async () => {
    await issue();
    await expect(reset.handle({ token: 'made-up-token', newPassword: 'brand-new-password' })).rejects.toThrow('INVALID_RESET_TOKEN');
  });

  it('refuses an older token after a newer one was requested', async () => {
    const first = await issue();
    await issue();
    await expect(reset.handle({ token: first, newPassword: 'brand-new-password' })).rejects.toThrow('INVALID_RESET_TOKEN');
  });

  it('refuses a password shorter than 8 characters without using up the token', async () => {
    const token = await issue();
    await expect(reset.handle({ token, newPassword: 'short' })).rejects.toThrow('WEAK_PASSWORD');
    await expect(reset.handle({ token, newPassword: 'long-enough' })).resolves.toBeUndefined();
  });

  it('gives a Google-only account its first password', async () => {
    const token = await issue('google@test.local');
    await reset.handle({ token, newPassword: 'first-password' });
    expect(await bcrypt.compare('first-password', users.users[1]!.password!)).toBe(true);
  });
});
