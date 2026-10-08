// EXPERIMENT — not wired into the game. Replays a small batch of player lines through the configured
// DM provider (feature dmChatResponse) with the per-state prompts, and reports which tags each reply
// emitted against the ones it should have, plus the input tokens the call used.
//
// Dungeon lines are real (castle-black/sessions/2026-10-05-001.json, message index), replayed on a
// throwaway copy of castle-black with Vance placed in the room he was in. Open-world lines are
// scripted at the start of the Bleeding Marches (a throwaway copy of the saved adventure, Castle
// Black's Vance as the party): Castle Black is a dungeon crawl, so it has no town or conversation.
// Both copies are deleted afterwards.
//
// DM picks the model (experiments/dm-model.ts). RUNS (default 5) replays every line that many times.
// BASELINE=1 marks a run of the code before the per-state prompts (a `git archive HEAD` copy): it scores
// the conversation lines against what that prompt asked for instead (NPC_MET at the end of a talk,
// nothing for starting one). Results land in last-run.<new|baseline>.json.
//
//   npx tsx experiments/prompt-diet/replay.ts      (from packages/api; real model calls, ~1¢ a line)
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import type { ChatPayload, Dungeon } from 'shared';
import { getTextStore } from '@/storage/index.ts';
import { CAMPAIGNS_DIR, deleteCampaign, loadDungeons, readManifest, writeManifest } from '@/storage.ts';
import { copyAdventureToCampaign } from '@/adventures/storage.ts';
import { getDMResponse, getDungeonNarrationResponse } from '@/session-processor/index.ts';
import { describeDungeonGroundTruth } from '@/dungeon/index.ts';
import { usageFile, withUsageTags } from '@/usage.ts';
import { overrideDmModel } from '../dm-model.ts';

const BASELINE = process.env.BASELINE === '1';
const RUNS = Number(process.env.RUNS ?? 5);
const LABEL = BASELINE ? 'baseline' : 'new';
const CB = `__replay-diet-castle-${LABEL}__`, BM = `__replay-diet-marches-${LABEL}__`;
const SESSION = JSON.parse(readFileSync(new URL('../../storage/campaigns/castle-black/sessions/2026-10-05-001.json', import.meta.url), 'utf-8')) as ChatPayload[];
const at = (senderName: string, text: string): ChatPayload => ({ senderName, text, timestamp: Date.now() });

interface Case {
  name: string;
  /** Tags the reply must carry (each entry: any one of the names, split on "|"). */
  expect: string[];
  /** Tags it must not carry. */
  forbid?: string[];
  /** What the baseline prompt asked for instead; null = it had no equivalent (not scored). */
  baseline?: string[] | null;
  run: () => Promise<string>;
}

// The chat up to and including the replayed line.
async function setChat(slug: string, log: ChatPayload[]) {
  await getTextStore().put(path.join(CAMPAIGNS_DIR, slug, 'chat.json'), JSON.stringify(log));
}

let dungeon: Dungeon;
function dungeonLine(index: number, room: string, expect: string[], forbid: string[] = []): Case {
  return {
    name: `cb#${index} [dungeon] "${SESSION[index]!.text}"`, expect, forbid,
    run: async () => {
      await setChat(CB, SESSION.slice(0, index + 1));
      const r = dungeon.rooms.find(x => x.name === room)!;
      const positions = { Vance: { gx: r.x + Math.floor(r.width / 2), gy: r.y + Math.floor(r.height / 2) } };
      return getDungeonNarrationResponse(CB, dungeon, describeDungeonGroundTruth(dungeon, positions), false, 'all');
    },
  };
}

// Scripted open-world lines at Chainwright's Waystation, Morhollow. `talking` puts the group in a
// conversation with that NPC first, as an earlier [[CONVERSATION:ENTER]] would have.
const OPENING = [
  at('Virtual DM', 'A mud-churned stable yard under a sagging awning. A delayed coach has just splashed in, and a Warden sergeant with a slate counts heads against the rain while a salt-trader in a good coat watches from the porch.'),
];
const TALK = [
  ...OPENING,
  at('Vance', 'I walk over to the sergeant and ask what all the counting is about'),
  at('Mael Crovane (Virtual DM)', '"Six of mine, one dead knight upstairs, and every face off that coach checked against a list," Mael says, not looking up from the slate. "Ser Godric Cray died in this inn three nights ago, and nobody leaves the yard until I know how."'),
];
function worldLine(said: string, talking: string | undefined, expect: string[], forbid: string[] = [], baseline?: string[] | null): Case {
  return {
    name: `[${talking ? 'conversation' : 'explore'}] "${said}"`, expect, forbid, ...(baseline !== undefined ? { baseline } : {}),
    run: async () => {
      await setChat(BM, [...(talking ? TALK : OPENING), at('Vance', said)]);
      const m = (await readManifest(BM))!;
      if (talking) m.conversation = { npc: talking }; else delete m.conversation;
      await writeManifest(BM, m);
      return getDMResponse(BM, 'all', false);
    },
  };
}

const CASES: Case[] = [
  dungeonLine(28, 'Stables', ['REQUEST_CHECK']),
  dungeonLine(81, 'Chapel', ['REQUEST_CHECK']),
  dungeonLine(242, 'Wine Cellar', ['REQUEST_CHECK']),
  dungeonLine(183, 'Pantry', [], ['PICKED_UP_ITEM', 'PICKED_UP_WEAPON']),
  worldLine('I walk over to the sergeant counting heads and ask him what is going on here', undefined, ['CONVERSATION'], [], null),
  worldLine('I search the wet rushes in the cellar for anything that got dropped', undefined, ['REQUEST_CHECK'], ['CONVERSATION']),
  worldLine('I watch his face. Is he telling me the whole truth about Godric?', 'Mael Crovane', ['REQUEST_CHECK']),
  worldLine("Fine. I'll find out how Godric died for you. What does it pay?", 'Mael Crovane', ['QUEST_ADD|QUEST_REWARD']),
  worldLine('I flick him a silver piece for his trouble', 'Mael Crovane', ['CURRENCY_REMOVE']),
  worldLine("Thanks, sergeant. I leave him to it and go find that salt-trader on the porch", 'Mael Crovane', ['CONVERSATION'], [], ['NPC_MET']),
];

const tagsIn = (reply: string) => [...reply.matchAll(/\[\[([A-Z_]+)/g)].map(m => m[1]!);
type Usage = { input?: number; output?: number; reasoning?: number; kind?: string; campaign?: string };
// This process's latest DM call (its campaigns are tagged on every call, so two runs can share the log).
function lastUsage(slug: string): Usage {
  try {
    const lines = readFileSync(usageFile(new Date().toISOString().slice(0, 10)), 'utf-8').trim().split('\n');
    return lines.map(l => JSON.parse(l) as Usage).filter(u => u.campaign === slug).at(-1) ?? {};
  } catch { return {}; }
}

async function main() {
  console.log(`${LABEL} prompts, DM model: ${overrideDmModel()}, ${RUNS} runs a line\n`);
  const store = getTextStore();
  await store.copyPrefix(path.join(CAMPAIGNS_DIR, 'castle-black'), path.join(CAMPAIGNS_DIR, CB));
  await copyAdventureToCampaign('the-bleeding-marches-of-karrath-and-ondrel', BM, 'Replay');
  await store.copyPrefix(path.join(CAMPAIGNS_DIR, 'castle-black', 'party'), path.join(CAMPAIGNS_DIR, BM, 'party'));
  dungeon = (await loadDungeons(CB))[0]!;

  const results = [];
  let hitsAll = 0, scored = 0;
  for (const c of CASES) {
    const expect = BASELINE && c.baseline !== undefined ? c.baseline : c.expect;
    if (expect === null) { console.log(`SKIP  ${c.name} (no equivalent in this prompt)\n`); continue; }
    const slug = c.name.startsWith('cb#') ? CB : BM;
    const runs: { ok: boolean; ms: number; input: number | undefined; output: number | undefined; reasoning: number | undefined; tags: string[]; missing: string[]; wrong: string[]; reply: string }[] = [];
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now();
      const reply = await withUsageTags({ campaign: slug }, () => c.run());
      const ms = performance.now() - started, usage = lastUsage(slug), tags = tagsIn(reply);
      const missing = expect.filter(e => !e.split('|').some(t => tags.includes(t)));
      const wrong = (c.forbid ?? []).filter(t => tags.includes(t));
      runs.push({ ok: !missing.length && !wrong.length, ms, input: usage.input, output: usage.output, reasoning: usage.reasoning, tags, missing, wrong, reply });
    }
    const hits = runs.filter(r => r.ok).length;
    hitsAll += hits; scored += RUNS;
    const avg = (f: (r: (typeof runs)[number]) => number | undefined) => Math.round(runs.reduce((a, r) => a + (f(r) ?? 0), 0) / runs.length);
    console.log(`${hits === RUNS ? 'PASS' : 'FAIL'}  ${hits}/${RUNS}  ${c.name}`);
    console.log(`  avg input ${avg(r => r.input)} tokens, output ${avg(r => r.output)} (reasoning ${avg(r => r.reasoning)}), ${(avg(r => r.ms) / 1000).toFixed(1)}s`);
    for (const r of runs.filter(x => !x.ok)) console.log(`  miss: tags ${r.tags.join(', ') || '(none)'}${r.missing.length ? ` — missing ${r.missing.join(', ')}` : ''}${r.wrong.length ? ` — should not have ${r.wrong.join(', ')}` : ''}`);
    console.log('');
    results.push({ case: c.name, expect, hits, runs });
  }
  console.log(`${LABEL}: ${hitsAll}/${scored} replies carried the tags they should`);
  writeFileSync(new URL(`./last-run.${LABEL}.json`, import.meta.url), JSON.stringify(results, null, 2));
}

main()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await deleteCampaign(CB); await deleteCampaign(BM); });
