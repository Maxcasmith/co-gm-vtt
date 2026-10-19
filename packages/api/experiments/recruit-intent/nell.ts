// Replays Castle Black test 4's Nell turns (#107, #109, #111) through the game's own scene builder, classifier and
// recruit DC, on a throwaway copy of the campaign, against local gpt-oss. One process = one run (recruit attempts count).
// Live, she never joined (#109 came back "other"). On 2026-10-18: from #107, 5/5 recruit Persuasion and she joins with
// no roll; from #109 (talk already open), 5/5 recruit — 3 joined outright, 2 got the Persuasion roll.
//
//   npx tsx experiments/recruit-intent/nell.ts            TURNS=109,111 to start where the live talk was open
import { cpSync, rmSync, readFileSync, writeFileSync } from 'fs';
import type { ChatPayload, Dungeon } from 'shared';
import { stripDmTags } from 'shared';
import { buildAdapter } from '@/providers/index.ts';
import { buildClassifierScene, classifyAction, recentChat } from '@/session-processor/actionClassifier.ts';
import { attemptRecruit } from '@/recruit.ts';
import { applyEffects } from '@/effects.ts';
import { loadPartyAllies } from '@/storage.ts';
import type { Approach } from '@/combat/parley.ts';

const SRC = 'castle-black-test-18-10-26-14-32', CID = `zz-nell-replay-${process.pid}`;
const ROOT = '/home/max/Workspace/apps/co-gm-vtt/packages/api/storage/campaigns';
cpSync(`${ROOT}/${SRC}`, `${ROOT}/${CID}`, { recursive: true });
// Boobarian died later that session: alive and whole again, as at #107.
const charPath = `${ROOT}/${CID}/party/c95fd1f3-d971-476d-a923-1ed7655a8ecd/character.json`;
const { deathState: _d, death: _x, ...alive } = JSON.parse(readFileSync(charPath, 'utf8'));
writeFileSync(charPath, JSON.stringify({ ...alive, currentHp: alive.maxHp }));
const llm = buildAdapter({ provider: 'custom', model: 'openai/gpt-oss-20b', baseUrl: 'http://192.168.0.118:8008/v1' } as never, '', { temperature: 0.4, reasoning_effort: 'low', max_tokens: 4000 });
const log = JSON.parse(readFileSync(`${ROOT}/${SRC}/sessions/2026-10-18-002.json`, 'utf8')) as ChatPayload[];
const dungeonPath = `${ROOT}/${CID}/dungeons/3afd2268-6fc7-46c1-bd9d-776b04bcd6d6.json`;
// As at #107: boobarian inside the Oubliette by the open cell gate (69,49), Nell in the cell with him.
const dungeon = JSON.parse(readFileSync(dungeonPath, 'utf8')) as Dungeon;
dungeon.positions = { ...dungeon.positions, boobarian: { gx: 70, gy: 49 } };
const nell = dungeon.entities.find(e => e.id.startsWith('6255fdcf'))!; nell.x = 73; nell.y = 50;

let tried = false;
try {
  // The session ended mid-talk with her; at #107 no talk was open.
  await applyEffects(CID, [{ type: 'conversation_leave' } as never], 'all');
  for (const i of (process.env.TURNS ?? '107,109,111').split(',').map(Number)) {
    // #108's narration opened the talk ([[CONVERSATION:ENTER|Miller's Daughter]]) — as the game applied it.
    if (i === 109) await applyEffects(CID, [{ type: 'conversation_enter', npcName: "Miller's Daughter" }], 'all');
    const turn = log[i]!;
    const scene = await buildClassifierScene(CID, turn.senderName, 'all', dungeon);
    const v = await classifyAction(llm, scene, recentChat(log.slice(0, i)), turn.text);
    const tag = `#${i} [${scene.talkingWith ? `${scene.nearby ? 'nearby' : 'talking'}: ${scene.talkingWith}` : 'no one'}]`;
    const recruit = v.commands.find(c => c.cmd === 'recruit');
    if (!recruit || tried) { console.log(`${tag} ${v.act ? JSON.stringify(v.commands) : 'other'}`); continue; }
    tried = true;
    const chat = log.slice(0, i + 1).slice(-8).map(m => `${m.senderName}: ${stripDmTags(m.text)}`).join('\n');
    const r = await attemptRecruit(CID, turn.senderName, scene.talkingWith!, recruit.approach as Approach, chat, llm, dungeon);
    const joined = (await loadPartyAllies(CID)).some(a => a.name === scene.talkingWith);
    console.log(`${tag} recruit ${recruit.approach} → ${r.results.join(' | ')}${joined ? ' — JOINED' : ''}`);
  }
} finally { rmSync(`${ROOT}/${CID}`, { recursive: true, force: true }); }
