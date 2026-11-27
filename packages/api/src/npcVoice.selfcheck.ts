// `npx tsx src/npcVoice.selfcheck.ts` from packages/api — NPC voices and first-contact building (npcVoice.ts,
// session-processor/firstMeeting.ts): the voice lists, the fixed voice pick, the tags' gender, and the builder on real
// storage under a throwaway campaign with a fake model.
import assert from 'node:assert/strict';
import type { AppConfig } from 'shared';
import { asGender, fileGender, npcVoice, npcVoiceList, pickVoice, profileGender, textGender } from './npcVoice.ts';
import { processVdmResponse } from './tag-processor.ts';
import { firstMeeting } from './session-processor/firstMeeting.ts';
import { deleteCampaign, readEntity, readEntityMeta, writeEntityPart } from './storage.ts';

const config = (voice: object, enabled = true) => ({ workflows: [{
  id: 'n', name: 'N', type: 'audio', enabled, features: ['dmNarration'], voices: [voice],
  npcVoices: { male: ['onyx', 'ash'], female: ['nova', 'coral'] },
}] }) as unknown as AppConfig;
const openai = { provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'cedar' };
assert.deepEqual(npcVoiceList(config(openai), 'Male'), ['onyx', 'ash']);
assert.deepEqual(npcVoiceList(config({ provider: 'browser' }), 'Male'), [], 'browser speech has no voice names');
assert.deepEqual(npcVoiceList(config(openai, false), 'Male'), [], 'a disabled workflow reads nothing');

assert.equal(profileGender('**Role:** x | **Race:** Elf | **Gender:** Female | **Occupation:** y'), 'Female');
assert.equal(profileGender('**Gender:**  | **Occupation:** y'), undefined);
assert.equal(asGender('Masculine'), 'Male');
assert.equal(asGender(' female '), 'Female');
assert.equal(asGender('Unknown'), undefined);
assert.equal(textGender('She wipes the bar. "He owes me three silver," she says.'), 'Female', 'pronouns inside quotes are someone else');
assert.equal(textGender('A halfling man is behind the counter.'), 'Male', 'a gendered noun counts');
assert.equal(textGender('"Come in."'), undefined, 'nothing said, nothing guessed');
assert.equal(pickVoice(['a', 'b', 'c'], 'meb-lee'), pickVoice(['a', 'b', 'c'], 'meb-lee'), 'the same name always gets the same voice');
assert.equal(pickVoice([], 'x'), undefined);

// The tags: NPC_BUILD carries the gender with the name; SPEAKING_AS is the name alone, whatever follows a "|".
const built = await processVdmResponse('[[NPC_BUILD:Brenna Holt|Female:Ladles soup at the inn.]] [[NPC_BUILD:Corran:Hauls crates.]]', undefined as never);
const byName = (n: string) => built.effects.find(e => e.type === 'npc_build' && e.npcName === n);
assert.deepEqual(byName('Brenna Holt'), { type: 'npc_build', npcName: 'Brenna Holt', detail: 'Ladles soup at the inn.', gender: 'Female' });
assert.deepEqual(byName('Corran'), { type: 'npc_build', npcName: 'Corran', detail: 'Hauls crates.' }, 'no gender part is fine');
assert.equal((await processVdmResponse('[[SPEAKING_AS:Brenna Holt|nova]]"Soup is hot."', undefined as never)).speakingAs, 'Brenna Holt');

const CID = `__selfcheck-npcvoice-${Date.now()}`;
const cfg = config(openai);
const profile = async (slug: string) => await readEntity(CID, 'npc', slug, ['profile']) ?? '';
const answer = (a: object) => async () => JSON.stringify({ found: false, name: '', gender: 'Female', species: '', age: '', known: '', profile: '', ...a });
try {
  // First contact builds the bare record before anything else.
  assert.equal(await firstMeeting(CID, 'Kessa Vane', null, 'all', undefined, answer({ name: 'Kessa Vane', gender: 'Female', species: 'Human', age: 'in her middle years', known: 'Tanner at the Overflowing Pit' })), 'Kessa Vane');
  const kessa = await profile('kessa-vane');
  for (const line of ['# Kessa Vane', '**Gender:** Female', '**Species:** Human', '**Age:** in her middle years', '**Known:** Tanner at the Overflowing Pit']) assert.ok(kessa.includes(line), `bare record has ${line}`);
  assert.equal((await readEntityMeta(CID, 'npc', 'kessa-vane')).speaksCommon, true, 'met in Common, speaks Common');

  // A described stranger gets a name of their own there and then.
  assert.equal(await firstMeeting(CID, 'the man', null, 'all', undefined, answer({ name: 'Meb Lee', gender: 'Female' })), 'Meb Lee');
  assert.ok((await profile('meb-lee')).includes('**Gender:** Female'));
  assert.equal(await readEntity(CID, 'npc', 'the-man'), null, 'no file under the description');
  assert.ok(!(await profile('meb-lee')).includes('**Known:**'), 'nothing known, nothing written');

  // Someone the notes describe keeps the notes' profile, with their gender.
  assert.equal(await firstMeeting(CID, 'the bailiff', null, 'all', undefined, answer({ found: true, name: 'Orla Penn', gender: 'Female', profile: 'Bailiff of the town.\nWants the toll paid.' })), 'Orla Penn');
  assert.ok((await profile('orla-penn')).includes('Bailiff of the town.') && (await profile('orla-penn')).includes('**Gender:** Female'));

  // A failed call still files a named person, gender from the chat's own words when it plainly says.
  await firstMeeting(CID, 'Pell', null, 'all', 'The lad shrugs.', async () => { throw new Error('model down'); });
  assert.ok((await profile('pell')).includes('**Gender:** Male'), 'fallback reads the line');
  assert.equal(await firstMeeting(CID, 'the guard', null, 'all', undefined, async () => { throw new Error('model down'); }), 'the guard', 'a stranger is left as they are');

  // A named person keeps their name as given, whatever the call trims it to.
  assert.equal(await firstMeeting(CID, 'Sister Ama Vell', null, 'all', undefined, answer({ name: 'Ama Vell', gender: 'Female' })), 'Sister Ama Vell');
  assert.ok((await profile('sister-ama-vell')).includes('# Sister Ama Vell') && await readEntity(CID, 'npc', 'ama-vell') === null);

  // A role is not a name: a stranger the call only "names" by their job stays as they are, with no file.
  assert.equal(await firstMeeting(CID, 'the miller', null, 'all', undefined, answer({ name: 'Miller', gender: 'Male' })), 'the miller');
  assert.equal(await readEntity(CID, 'npc', 'miller'), null);

  // A file written before contact with no gender (a quest plan's giver) only gets its missing lines.
  await writeEntityPart(CID, 'npc', 'wren-adley', 'profile', '# Wren Adley\n\n**Found at:** [[the-mill]]\n');
  assert.equal(await firstMeeting(CID, 'Wren Adley', null, 'all', undefined, answer({ name: 'Someone Else', gender: 'Female', species: 'Human', age: 'young', known: 'Miller\'s daughter' })), 'Wren Adley', 'keeps its name');
  const wren = await profile('wren-adley');
  for (const line of ['# Wren Adley', '**Found at:** [[the-mill]]', '**Gender:** Female', '**Species:** Human', '**Age:** young', '**Known:** Miller\'s daughter']) assert.ok(wren.includes(line), `filled-in record has ${line}`);
  assert.ok(!wren.includes('**Found in:**'), 'Found at already says where');
  // A generated profile's inline Race counts as its species.
  await writeEntityPart(CID, 'npc', 'osk', 'profile', '# Osk\n\n**Role:** smith | **Race:** Dwarf | **Gender:**  | **Occupation:** smith\n');
  await firstMeeting(CID, 'Osk', null, 'all', undefined, answer({ name: 'Osk', gender: 'Male', species: 'Human' }));
  assert.ok((await profile('osk')).includes('**Gender:** Male') && !(await profile('osk')).includes('**Species:**'), 'inline Race kept, no second species');

  // Already built: no call.
  let asked = 0;
  await firstMeeting(CID, 'Kessa Vane', null, 'all', undefined, async () => { asked++; return '{}'; });
  assert.equal(asked, 0, 'an NPC with a file is never rebuilt');

  // The voice: from their gender's list, fixed by name; none until a gender is on file.
  assert.equal(await npcVoice(CID, 'Kessa Vane', cfg), pickVoice(['nova', 'coral'], 'kessa-vane'));
  await writeEntityPart(CID, 'npc', 'hooded-figure', 'profile', '# Hooded Figure\n');
  assert.equal(await npcVoice(CID, 'Hooded Figure', cfg), undefined, 'no gender, no voice');
  await fileGender(CID, 'hooded-figure', 'Male');
  assert.ok(['onyx', 'ash'].includes(await npcVoice(CID, 'Hooded Figure', cfg) ?? ''), 'NPC_BUILD\'s gender gives them one');
  await fileGender(CID, 'hooded-figure', 'Female');
  assert.ok((await profile('hooded-figure')).includes('**Gender:** Male'), 'a gender already on file wins');
} finally {
  await deleteCampaign(CID);
}
console.log('npcVoice selfcheck ok');
