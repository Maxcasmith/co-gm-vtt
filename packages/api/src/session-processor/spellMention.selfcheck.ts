// npx tsx src/session-processor/spellMention.selfcheck.ts — which messages point at a hero's own spell.
import assert from 'node:assert/strict';
import type { Character } from 'shared';
import { planNote, spellsMentioned, spellNote } from './spellMention.ts';
import { findSpell } from '@/routes/spells.ts';

const druid = { name: 'Rook', class: 'Druid', level: 1, spells: ['Create or Destroy Water', 'Cure Wounds', 'Shillelagh', 'Fog Cloud', 'Detect Magic'] } as unknown as Character;
const names = (said: string) => spellsMentioned(said, druid).map(s => s.name);

assert.deepEqual(names('I know a spell that can create water, I could fill it for you'), ['Create or Destroy Water']);
assert.deepEqual(names('Let me cure your wounds'), ['Cure Wounds']);
assert.deepEqual(names('I ready my shillelagh'), ['Shillelagh']);
assert.deepEqual(names('A thick fog rolls in, I call a cloud of it'), ['Fog Cloud']);
assert.deepEqual(names('I drink some water'), [], 'one word of a two-word name is not a mention');
assert.deepEqual(names('Hello there'), []);

const note = spellNote([{ senderName: 'Rook', text: 'I can create water for you', timestamp: 1 } as never], [druid])!;
assert.match(note, /Create or Destroy Water \(level 1; Action; range 30 feet/);
assert.match(note, /10 gallons/);
assert.match(note, /spell slots: 2 of level 1 each Long Rest; 2 of level 1 left now/);
assert.equal(spellNote([{ senderName: 'Virtual DM', text: 'create water', timestamp: 1 } as never], [druid]), undefined, 'only a player message counts');
assert.match(spellNote([{ senderName: 'Rook', text: 'I could detect magic on it', timestamp: 1 } as never], [druid])!, /Can be cast as a Ritual: no slot, 10 minutes a casting/, 'a ritual caster is told the ritual way');
// The long-job note: every number but the two amounts is the engine's.
const water = findSpell('Create or Destroy Water')!;
assert.equal(planNote(druid, water, { perCasting: 10, unit: 'gallons', job: 'six barrels', jobAmount: 186, estimated: true }),
  '(Out of character: if you mean Create or Destroy Water, one casting gives 10 gallons. The job (six barrels) needs about 186 gallons, so 19 castings: 19 spell slots. You get 2 each Long Rest, so that\'s 10 days of casting. Do you want to go ahead?)');
const ritual = planNote(druid, findSpell('Detect Magic')!, { perCasting: 1, unit: 'rooms', job: 'the crypt', jobAmount: 3, estimated: false });
assert.match(ritual, /3 castings: 3 spell slots.*2 each Long Rest, so that's 2 days.*As rituals they need no slots: 3 × 10 minutes, about 1 hour\./);
console.log('spellMention selfcheck ok');
