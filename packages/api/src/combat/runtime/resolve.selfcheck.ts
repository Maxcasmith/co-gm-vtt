// The Resolve meter (resolve.ts): charges cap at RESOLVE_MAX, never go down, a spend empties only a full meter, and a
// legacy heroicInspiration flag reads back as a full meter.
//   LLM_STUB=1 npx tsx src/combat/runtime/resolve.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { Character } from 'shared';
import { RESOLVE_MAX, hasHeroicInspiration } from 'shared';
import { writeCharacter, getCharacter, deleteCampaign } from '@/storage.ts';
import { addResolve, fillResolve, spendResolve, resolveTally } from './resolve.ts';

const SLUG = '__selfcheck-resolve__';
const ID = 'hero';
const base: Character = {
  id: ID, campaignId: SLUG, name: 'Hero', species: 'Elf', background: 'Sage', class: 'Fighter',
  stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], password: '',
  portraitPath: '', tokenPath: '', createdAt: '',
};
const resolve = async () => (await getCharacter(SLUG, ID))?.resolve ?? 0;

try {
  await writeCharacter(SLUG, ID, base);
  assert.strictEqual(await addResolve(SLUG, ID, 120, 'Grit'), 120);
  assert.strictEqual(await addResolve(SLUG, ID, -50, 'Grit'), 0, 'nothing lowers the meter');
  assert.strictEqual(await resolve(), 120);
  assert.strictEqual(await spendResolve(SLUG, ID), false, 'a part-full meter has no Heroic Inspiration to spend');
  assert.strictEqual(await resolve(), 120, 'a refused spend leaves the meter alone');
  assert.strictEqual(await addResolve(SLUG, ID, 1000, 'Bane'), RESOLVE_MAX - 120, 'capped at the max');
  assert.strictEqual(await addResolve(SLUG, ID, 10, 'Bane'), 0, 'a full meter takes nothing more');
  assert.ok(hasHeroicInspiration({ resolve: await resolve() }));
  assert.deepStrictEqual(resolveTally(SLUG, ID), { Grit: 120, Bane: RESOLVE_MAX - 120 });
  assert.strictEqual(await spendResolve(SLUG, ID), true);
  assert.strictEqual(await resolve(), 0, 'spending empties it');
  await fillResolve(SLUG, ID, 'Musician');
  assert.strictEqual(await resolve(), RESOLVE_MAX);

  await writeCharacter(SLUG, ID, { ...base, heroicInspiration: true } as Character);
  const legacy = await getCharacter(SLUG, ID);
  assert.strictEqual(legacy?.resolve, RESOLVE_MAX, 'a legacy flag reads as a full meter');
  assert.ok(!('heroicInspiration' in (legacy ?? {})), 'and the flag is gone');
  console.log('resolve selfcheck: ok');
} finally {
  await deleteCampaign(SLUG);
}
process.exit(0);
