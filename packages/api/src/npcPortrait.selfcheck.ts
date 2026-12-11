// Runnable check for NPC portraits — `npx tsx src/npcPortrait.selfcheck.ts` from packages/api.
// Asserts: the species the words name (longest match), a named lineage when a set has it else any set, fixed by slug;
// nothing for an unknown species or a gender with no sets; and a portrait picked once and kept, on a throwaway campaign.
import assert from 'node:assert';
import type { NpcFaceMap } from 'shared';
import { deleteCampaign, readEntityMeta, writeEntityPart } from '@/storage.ts';
import { choosePortrait, facesFor, npcPortrait, profileRace } from './npcPortrait.ts';

const faces: NpcFaceMap = {
  Human: { Male: [{ id: 'h1', createdAt: 0, faces: ['face_01.jpg', 'face_02.jpg'] }] },
  Elf: { Female: [{ id: 'e1', createdAt: 0, subspecies: 'Drow', faces: ['face_01.jpg'] }, { id: 'e2', createdAt: 0, subspecies: 'High Elf', faces: ['face_01.jpg'] }] },
  Orc: { Male: [{ id: 'o1', createdAt: 0, faces: ['face_09.jpg'] }] },
};
assert.strictEqual(profileRace('# A\n\n**Role:** x | **Race:** Half-Orc | **Gender:** Male\n'), 'Half-Orc');
assert.strictEqual(profileRace('**Species:** human\n'), 'human');
assert.ok(choosePortrait(faces, 'human', 'Male', 'tomas')?.includes('/Human/Male/h1/face_0'), 'a human face');
assert.strictEqual(choosePortrait(faces, 'human', 'Male', 'tomas'), choosePortrait(faces, 'Human', 'Male', 'tomas'), 'fixed by slug');
assert.ok(choosePortrait(faces, 'Half-Orc', 'Male', 'x')?.includes('/Orc/Male/o1/'), 'Half-Orc is an Orc');
assert.ok(choosePortrait(faces, 'a drow elf', 'Female', 'x')?.includes('/Elf/Female/e1/'), 'the named lineage');
assert.ok(choosePortrait(faces, 'Elf', 'Female', 'x')?.includes('/Elf/Female/'), 'no lineage named: any of its sets');
assert.strictEqual(choosePortrait(faces, 'Human', 'Female', 'x'), undefined, 'no set for that gender');
assert.strictEqual(choosePortrait(faces, 'Kenku', 'Male', 'x'), undefined, 'a species with no faces');
assert.strictEqual(choosePortrait(faces, '', 'Male', 'x'), undefined, 'no race written');
// The GM's face picker: every face of the species, a named lineage's only, both genders when none is given.
assert.deepStrictEqual(facesFor(faces, 'human', 'Male').length, 2, "both of a human man's faces");
assert.deepStrictEqual(facesFor(faces, 'drow elf'), ['/api/npc-faces/Elf/Female/e1/face_01.jpg'], 'the lineage, no gender given');
assert.strictEqual(facesFor(faces, 'Elf').length, 2, 'every Elf set');
assert.deepStrictEqual(facesFor(faces, 'Kenku'), [], 'a species with no faces');

const SLUG = '__selfcheck-npc-portrait__';
try {
  await deleteCampaign(SLUG);
  await writeEntityPart(SLUG, 'npc', 'odo', 'profile', '# Odo\n\n**Gender:** Male\n');
  assert.strictEqual(await npcPortrait(SLUG, 'odo', faces), undefined, 'no species yet: no portrait');
  await writeEntityPart(SLUG, 'npc', 'odo', 'profile', '# Odo\n\n**Gender:** Male\n**Species:** Human\n');
  const first = await npcPortrait(SLUG, 'odo', faces);
  assert.ok(first && (await readEntityMeta(SLUG, 'npc', 'odo')).portrait === first, 'picked and saved');
  assert.strictEqual(await npcPortrait(SLUG, 'odo', { Human: { Male: [{ id: 'other', createdAt: 0, faces: ['face_05.jpg'] }] } }), first, 'kept once saved');
} finally {
  await deleteCampaign(SLUG).catch(() => {});
}
console.log('npcPortrait selfcheck ok');
