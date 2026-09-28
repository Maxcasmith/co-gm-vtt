// Character credential helpers (characterAuth.ts) — `npx tsx src/characterAuth.selfcheck.ts` from packages/api.
import assert from 'node:assert';
import { gamePasswordMatches, hashPassword, issueToken, passwordMatches, publicCharacter, tokenMatches } from './characterAuth.ts';

// Hashed passwords: right one matches, wrong one doesn't, and two hashes of one password differ (salted).
const hash = hashPassword('hunter2');
assert.ok(passwordMatches({ passwordHash: hash }, 'hunter2'));
assert.ok(!passwordMatches({ passwordHash: hash }, 'hunter3'));
assert.notStrictEqual(hashPassword('hunter2'), hash);
// Legacy plain-text characters still log in, and issuing a token moves them onto a hash.
assert.ok(passwordMatches({ password: 'old' }, 'old'));
assert.ok(!passwordMatches({ password: 'old' }, 'olde'));
assert.ok(!passwordMatches({}, ''));
const { token, fields } = issueToken({ password: 'old' }, 'old');
assert.strictEqual(fields.password, undefined);
assert.ok(fields.passwordHash && passwordMatches({ passwordHash: fields.passwordHash }, 'old'));
// Tokens: only the issued one matches, and a re-issue invalidates the old one.
assert.ok(tokenMatches(fields, token));
assert.ok(!tokenMatches(fields, token + 'x'));
assert.ok(!tokenMatches(fields, undefined));
assert.ok(!tokenMatches({}, token));
const again = issueToken({ passwordHash: fields.passwordHash }, 'old');
assert.ok(!tokenMatches(again.fields, token));
assert.strictEqual(again.fields.passwordHash, fields.passwordHash, 'an existing hash is kept');
// Game password: open game accepts anything; a set one must match.
assert.ok(gamePasswordMatches({}, undefined));
assert.ok(gamePasswordMatches({ gamePassword: 'table' }, 'table'));
assert.ok(!gamePasswordMatches({ gamePassword: 'table' }, 'tabl'));
assert.ok(!gamePasswordMatches({ gamePassword: 'table' }, undefined));
// Public view never carries a secret.
const pub = publicCharacter({ name: 'A', password: 'p', passwordHash: 'h', authTokenHash: 't' });
assert.deepStrictEqual(pub, { name: 'A' });
console.log('characterAuth.selfcheck: all assertions passed');
