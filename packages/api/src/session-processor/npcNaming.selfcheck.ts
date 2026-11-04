// Check for a placeholder NPC taking the name the narration gives them — `LLM_STUB=1 tsx src/session-processor/npcNaming.selfcheck.ts`
// from packages/api. Real storage under a throwaway campaign.
import assert from 'node:assert';
import { appendEntityNotes, deleteCampaign, readEntity, readManifest, writeEntityPart, writeManifest } from '@/storage.ts';
import { emptyManifest } from '@/storageWorld.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { isPlaceholder, namePlaceholder } from './npcNaming.ts';

const SLUG = '__selfcheck-npc-naming__';
const talkingWith = async (npc: string) => {
  const m = emptyManifest();
  m.conversation = { npc };
  m.npcs = ['the-halfling-smith'];
  await writeManifest(SLUG, m);
};

assert(isPlaceholder('the halfling smith') && isPlaceholder('A guard') && !isPlaceholder('Theodric'), 'an article, not a name');

try {
  // NPC_BUILD names someone new while the placeholder talks: the record moves, the tags follow.
  await talkingWith('the halfling smith');
  await writeEntityPart(SLUG, 'npc', 'the-halfling-smith', 'profile', '# the halfling smith\n');
  await appendEntityNotes(SLUG, 'npc', 'the-halfling-smith', 'Wears a leather apron', '## Observed');
  const effects: TagEffect[] = [
    { type: 'npc_build', npcName: 'Corrin', detail: 'Runs the smithy' },
    { type: 'npc_state', npcName: 'the halfling smith', state: 'At the forge' },
  ];
  assert.strictEqual(await namePlaceholder(SLUG, null, 'the halfling smith', effects), 'Corrin');
  assert.strictEqual(await readEntity(SLUG, 'npc', 'the-halfling-smith'), null, 'the placeholder is gone');
  const corrin = (await readEntity(SLUG, 'npc', 'corrin'))!;
  assert(corrin.startsWith('# Corrin') && corrin.includes('leather apron'), 'its notes are hers');
  assert.strictEqual((await readManifest(SLUG))!.conversation!.npc, 'Corrin', 'the talk follows');
  assert.deepStrictEqual((await readManifest(SLUG))!.npcs, ['corrin']);
  assert.strictEqual((effects[1] as { npcName: string }).npcName, 'Corrin', 'tags aimed at the placeholder follow');

  // A name already known isn't taken from NPC_BUILD (a third party mentioned) — only from SPEAKING_AS.
  await talkingWith('the barkeep');
  await writeEntityPart(SLUG, 'npc', 'the-barkeep', 'profile', '# the barkeep\n');
  assert.strictEqual(await namePlaceholder(SLUG, null, undefined, [{ type: 'npc_build', npcName: 'Corrin', detail: 'x' }]), undefined);
  assert.strictEqual(await namePlaceholder(SLUG, null, 'Corrin', []), 'Corrin', 'speaking as a known name merges into it');
  assert((await readEntity(SLUG, 'npc', 'corrin'))!.startsWith('# Corrin'), 'the known profile is kept');

  // A named talker is never renamed.
  await talkingWith('Corrin');
  assert.strictEqual(await namePlaceholder(SLUG, null, 'Marda', [{ type: 'npc_build', npcName: 'Marda', detail: 'x' }]), undefined);
  console.log('npcNaming selfcheck OK');
} finally {
  await deleteCampaign(SLUG);
}
