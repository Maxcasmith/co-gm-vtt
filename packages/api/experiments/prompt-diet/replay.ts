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
// DM picks the model for the DM reply only, in place of the configured chain (its first entry is
// the local Qwen): DM=kimi/kimi-k3 (default), or e.g. DM=qwen/<model> for a hosted Qwen. The config
// file is never written — the override lives in this process.
//
//   npx tsx experiments/prompt-diet/replay.ts      (from packages/api; real model calls, a few cents)
import path from 'node:path';
import { readFileSync } from 'node:fs';
import type { ChatPayload, Dungeon } from 'shared';
import { getTextStore } from '@/storage/index.ts';
import { CAMPAIGNS_DIR, deleteCampaign, loadDungeons, readManifest, writeManifest } from '@/storage.ts';
import { copyAdventureToCampaign } from '@/adventures/storage.ts';
import { getDMResponse, getDungeonNarrationResponse } from '@/session-processor/index.ts';
import { describeDungeonGroundTruth } from '@/dungeon/index.ts';
import { usageFile } from '@/usage.ts';

const CB = '__replay-diet-castle__', BM = '__replay-diet-marches__';
const SESSION = JSON.parse(readFileSync(new URL('../../storage/campaigns/castle-black/sessions/2026-10-05-001.json', import.meta.url), 'utf-8')) as ChatPayload[];
const at = (senderName: string, text: string): ChatPayload => ({ senderName, text, timestamp: Date.now() });

interface Case {
  name: string;
  /** Tags the reply must carry (each entry: any one of the names, split on "|"). */
  expect: string[];
  /** Tags it must not carry. */
  forbid?: string[];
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
function worldLine(said: string, talking: string | undefined, expect: string[], forbid: string[] = []): Case {
  return {
    name: `[${talking ? 'conversation' : 'explore'}] "${said}"`, expect, forbid,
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
  worldLine('I walk over to the sergeant counting heads and ask him what is going on here', undefined, ['CONVERSATION']),
  worldLine('I search the wet rushes in the cellar for anything that got dropped', undefined, ['REQUEST_CHECK'], ['CONVERSATION']),
  worldLine('I watch his face. Is he telling me the whole truth about Godric?', 'Mael Crovane', ['REQUEST_CHECK']),
  worldLine("Fine. I'll find out how Godric died for you. What does it pay?", 'Mael Crovane', ['QUEST_ADD|QUEST_REWARD']),
  worldLine('I flick him a silver piece for his trouble', 'Mael Crovane', ['CURRENCY_REMOVE']),
  worldLine("Thanks, sergeant. I leave him to it and go find that salt-trader on the porch", 'Mael Crovane', ['CONVERSATION']),
];

const tagsIn = (reply: string) => [...reply.matchAll(/\[\[([A-Z_]+)/g)].map(m => m[1]!);
function lastUsage(): { input?: number; output?: number; kind?: string } {
  try {
    const lines = readFileSync(usageFile(new Date().toISOString().slice(0, 10)), 'utf-8').trim().split('\n');
    return JSON.parse(lines.at(-1)!);
  } catch { return {}; }
}

// The DM reply's workflow, reduced to the one model under test, as the config is read.
function overrideDmModel() {
  const [provider, ...rest] = (process.env.DM ?? 'kimi/kimi-k3').split('/');
  const model = rest.join('/');
  const store = getTextStore(), get = store.get.bind(store);
  store.get = async (key: string) => {
    const raw = await get(key);
    if (key !== 'config.json' || !raw) return raw;
    const config = JSON.parse(raw) as { workflows: { features: string[]; models: { provider: string; model: string }[] }[] };
    for (const w of config.workflows) if (w.features.includes('dmChatResponse')) {
      const known = w.models.find(m => m.provider === provider && m.model === model);
      w.models = [known ?? { provider: provider!, model }];
    }
    return JSON.stringify(config);
  };
  console.log(`DM model: ${provider}/${model}\n`);
}

async function main() {
  overrideDmModel();
  const store = getTextStore();
  await store.copyPrefix(path.join(CAMPAIGNS_DIR, 'castle-black'), path.join(CAMPAIGNS_DIR, CB));
  await copyAdventureToCampaign('the-bleeding-marches-of-karrath-and-ondrel', BM, 'Replay');
  await store.copyPrefix(path.join(CAMPAIGNS_DIR, 'castle-black', 'party'), path.join(CAMPAIGNS_DIR, BM, 'party'));
  dungeon = (await loadDungeons(CB))[0]!;

  let passed = 0;
  for (const c of CASES) {
    const started = performance.now();
    const reply = await c.run();
    const ms = performance.now() - started, usage = lastUsage(), tags = tagsIn(reply);
    const missing = c.expect.filter(e => !e.split('|').some(t => tags.includes(t)));
    const wrong = (c.forbid ?? []).filter(t => tags.includes(t));
    const ok = !missing.length && !wrong.length;
    passed += Number(ok);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}`);
    console.log(`  ${usage.kind ?? '?'}: input ${usage.input ?? '?'} tokens, output ${usage.output ?? '?'}, ${(ms / 1000).toFixed(1)}s`);
    console.log(`  tags: ${tags.join(', ') || '(none)'}${missing.length ? `  — missing ${missing.join(', ')}` : ''}${wrong.length ? `  — should not have ${wrong.join(', ')}` : ''}`);
    console.log(`  reply: ${reply.replace(/\s+/g, ' ').slice(0, 260)}\n`);
  }
  console.log(`${passed}/${CASES.length} replies carried the tags they should`);
}

main()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await deleteCampaign(CB); await deleteCampaign(BM); });
