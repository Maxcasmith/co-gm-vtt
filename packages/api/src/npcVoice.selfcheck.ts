import assert from 'node:assert/strict';
import type { AppConfig } from 'shared';
import { guessGender, npcVoiceList, profileGender } from './npcVoice.ts';

assert.equal(guessGender('She wipes the bar and looks up. "He owes me three silver," she says.'), 'Female', 'pronouns inside quotes are someone else');
assert.equal(guessGender('He grunts and sets down his hammer.'), 'Male');
assert.equal(guessGender('"Come in."', () => 0.9), 'Female', 'no pronouns: the roll decides');

assert.equal(profileGender('**Role:** x | **Race:** Elf | **Gender:** Female | **Occupation:** y'), 'Female');
assert.equal(profileGender('**Gender:** male |'), 'Male');
assert.equal(profileGender('**Gender:**  | **Occupation:** y'), undefined);

const config = (voice: object, enabled = true) => ({ workflows: [{
  id: 'n', name: 'N', type: 'audio', enabled, features: ['dmNarration'], voices: [voice],
  npcVoices: { male: ['onyx', 'ash'], female: ['nova'] },
}] }) as unknown as AppConfig;
const openai = { provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'cedar' };
assert.deepEqual(npcVoiceList(config(openai), 'Male'), ['onyx', 'ash']);
assert.deepEqual(npcVoiceList(config(openai), 'Female'), ['nova']);
assert.deepEqual(npcVoiceList(config({ provider: 'browser' }), 'Male'), [], 'browser speech has no voice names');
assert.deepEqual(npcVoiceList(config(openai, false), 'Male'), [], 'a disabled workflow reads nothing');
console.log('npcVoice selfcheck ok');
