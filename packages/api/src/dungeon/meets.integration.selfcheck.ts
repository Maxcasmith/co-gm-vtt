// Integration check for talk-first creatures on the real step and turn paths — `tsx src/dungeon/meets.integration.selfcheck.ts`
// from packages/api. Castle Black's Great Hall with the Count risen in it and his two Husk Footmen beside him:
//   1. walking in: the footmen hold (their master talks), the Count hails — no fight;
//   2. a line judged +20 (an attack in words): his hostility hits 20 and the ordinary aggro starts the fight — him and his footmen;
//   3. walking out at hostility 10 (wary, the usual start): the talk just ends — no fight;
//   4. walking out at hostility 16: it goes to 20 and the ordinary aggro starts the fight.
// The judge is scripted here (no model — the local-model harness is experiments/talks-first/meter.ts). Throwaway
// campaigns, deleted either way.
import assert from 'node:assert';
import { readFileSync } from 'fs';
import type { Dungeon, DungeonEntity } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { deleteCampaign, emptyManifest, writeManifest } from '../storage.ts';
import { registerDungeon, fightOf } from '../state.ts';
import { updateScene } from '../partyGroups.ts';
import { dungeonEvents } from './events.ts';
import { pendingSpawnEntity } from './placer.ts';
import { checkDungeonProximity, conversationOf, conversationTurn, scoreTalkLine } from './runtime.ts';
import { roomAt } from './index.ts';

const SAVED = new URL('./fixtures/castle-black.json', import.meta.url);
const judge = (category: string): StoryProviderAdapter => ({ complete: async () => '', stream: async () => '', validateKey: async () => true, chat: async () => JSON.stringify({ category, why: 'scripted' }) });
const events: string[] = [];
dungeonEvents.on('talker_hails', ({ entity, by }) => events.push(`hail ${entity.name}→${by}`));
dungeonEvents.on('talk_left', ({ by, fought }) => events.push(`left ${by} ${fought ? 'fight' : 'peace'}`));

async function castle(slug: string) {
  await deleteCampaign(slug);
  await writeManifest(slug, emptyManifest());
  const d = JSON.parse(readFileSync(SAVED, 'utf-8')) as Dungeon;
  d.id = `${d.id}-${slug}`;
  const hall = d.rooms.find(r => r.name === 'Great Hall')!;
  const held = d.pendingSpawns!.find(p => p.statBlock.name === 'The Pale Count')!;
  const count = pendingSpawnEntity(held, hall.x + Math.floor(hall.width / 2), hall.y + 1) as DungeonEntity;
  count.discovered = true;
  d.entities.push(count);
  d.facts = [];
  registerDungeon(slug, d);
  const footmen = d.entities.filter(e => e.name === 'Husk Footman' && roomAt(d, e.x, e.y)?.id === hall.id);
  const inHall = { gx: hall.x + 1, gy: hall.y + hall.height - 2 };
  const doorway = d.cells.flatMap((row, y) => row.map((v, x) => ({ gx: x, gy: y, v })))
    .find(c => c.v === 1 && !roomAt(d, c.gx, c.gy) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => roomAt(d, c.gx + dx!, c.gy + dy!)?.id === hall.id))!;
  const step = async (who: string, at: { gx: number; gy: number }) => { d.positions![who] = { gx: at.gx, gy: at.gy }; await checkDungeonProximity(slug, at.gx, at.gy, who); };
  return { d, count, footmen, inHall, doorway, step };
}

const slugs = ['__meter-walkin__', '__meter-plus20__', '__meter-calm__', '__meter-angry__'];
try {
  // 1 + 2: walk in (held, hailed), then an attack in words.
  {
    const { d, count, footmen, inHall, step } = await castle(slugs[0]!);
    assert.strictEqual(footmen.length, 2, 'the Count\'s two footmen stand in his hall');
    await step('li', inHall);
    assert.deepStrictEqual(events.splice(0), ['hail The Pale Count→li']);
    assert(!fightOf(slugs[0]!, count.id) && footmen.every(f => !fightOf(slugs[0]!, f.id)), 'his footmen hold while he talks');
    assert.strictEqual(await scoreTalkLine(slugs[0]!, d, null, 'li', 'Hello?', [], judge('insult')), null, 'not in a talk with him yet: nothing to score');
    await updateScene(slugs[0]!, null, s => { s.conversation = { npc: 'The Pale Count' }; });
    count.hostility = 10;
    // The model labels, the engine sets the figure from his temperament: the Count's pride 1, bargaining 0.2 — an appeal is −3 × 0.7 → −2.
    assert.deepStrictEqual(await scoreTalkLine(slugs[0]!, d, null, 'li', 'We mean no harm.', [], judge('appeal')), { delta: -2, why: 'scripted', category: 'appeal' }, 'in the talk: labelled, then figured');
    const calm = await conversationTurn(slugs[0]!, d, null, 'li', 'We mean no harm.', [], judge('attack'), { delta: -2, why: 'scripted' });
    assert.deepStrictEqual([calm!.before, calm!.meter, calm!.turned], [10, 8, false], 'a line moves the meter');
    assert.strictEqual(count.hostility, 8, 'and it is kept on him');
    assert.strictEqual((await conversationOf(slugs[0]!, ['li']))!.npc, 'The Pale Count');
    const strike = await conversationTurn(slugs[0]!, d, null, 'li', 'I draw my blade and strike at him.', [], judge('attack'));
    assert.deepStrictEqual([strike!.meter, strike!.turned], [20, true], 'an attack in words is +20: capped, and he turns');
    assert(fightOf(slugs[0]!, count.id), 'the Count starts the fight');
    assert(footmen.every(f => fightOf(slugs[0]!, f.id)), 'his footmen with him');
  }
  // 3: walking out calm — the talk ends, no fight.
  {
    const { count, footmen, inHall, doorway, step } = await castle(slugs[2]!);
    await step('Gunthor', inHall);
    events.splice(0);
    await updateScene(slugs[2]!, null, s => { s.conversation = { npc: 'The Pale Count' }; });
    count.hostility = 10;
    await step('Gunthor', doorway);
    assert(!fightOf(slugs[2]!, count.id) && footmen.every(f => !fightOf(slugs[2]!, f.id)), 'hostility 10: they let him go');
    assert.deepStrictEqual(events.splice(0), ['left Gunthor peace']);
  }
  // 4: walking out angry — any PC of the group, not only the one hailed.
  {
    const { count, footmen, inHall, doorway, step } = await castle(slugs[3]!);
    await step('Gunthor', inHall);
    await step('li', { gx: inHall.gx + 1, gy: inHall.gy });
    events.splice(0);
    await updateScene(slugs[3]!, null, s => { s.conversation = { npc: 'The Pale Count' }; });
    count.hostility = 16;
    await step('li', doorway);
    assert(fightOf(slugs[3]!, count.id), 'hostility 16: li walks out and the Count attacks');
    assert(footmen.every(f => fightOf(slugs[3]!, f.id)), 'his footmen with him');
    assert.deepStrictEqual(events.splice(0), ['left li fight']);
  }
  // 5: a talk with one on the party's side ends too when the group walks out of its room — left open, it blocked the
  // next room's talker from hailing.
  {
    const { count, footmen, inHall, doorway, step } = await castle(slugs[1]!);
    for (const e of [count, ...footmen]) e.statBlock!.side = 'party';
    await step('Gunthor', inHall);
    events.splice(0);
    await updateScene(slugs[1]!, null, s => { s.conversation = { npc: 'The Pale Count' }; });
    await step('Gunthor', doorway);
    assert(!fightOf(slugs[1]!, count.id), 'a friend never turns');
    assert.deepStrictEqual(events.splice(0), ['left Gunthor peace'], 'walking out ends the talk');
  }
  console.log('meets.integration selfcheck: OK — the household holds while its master talks; only a line in a talk with him is scored, lines move his hostility, 20 starts the fight with the household; walking out at 10 ends the talk, at 16 sets 20 and starts the fight; a party-side talk ends on walking out too.');
} finally {
  for (const s of slugs) await deleteCampaign(s);
}
process.exit(0);
