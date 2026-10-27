// EXPERIMENTS ONLY. Runs the real describeRoom (first entry) over a campaign's rooms on the local model and reports
// word counts against the 70-word cap. The config is rewritten in memory only — roomDescription points at LM Studio.
//   npx tsx experiments/room-words/rooms.ts [campaign] [rooms]   (from packages/api; default get-famous-or-die-trying, 6)
import { readFileSync, readdirSync } from 'node:fs';
import type { Dungeon } from 'shared';
import { getTextStore } from '@/storage/index.ts';
import { localTextStore } from '@/storage/local.ts';
import { describeRoom } from '@/dungeon/runtime.ts';
import { pendingOf } from '@/dungeon/narrateEvents.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://192.168.0.118:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const [slug = 'get-famous-or-die-trying', count = '6'] = process.argv.slice(2);

const local = { id: 'local-exp', name: 'Local', type: 'text', baseUrl: URL_, apiKey: '', models: [MODEL], params: [] };
const lget = localTextStore.get.bind(localTextStore);
localTextStore.get = async (key: string) => key === 'custom-providers.json' ? JSON.stringify([local]) : lget(key);
const store = getTextStore(), get = store.get.bind(store);
store.get = async (key: string) => {
  const raw = await get(key);
  if (key !== 'config.json' || !raw) return raw;
  const config = JSON.parse(raw) as { workflows: { features: string[]; models: unknown[] }[] };
  for (const w of config.workflows) if (w.features.includes('roomDescription')) w.models = [{ provider: 'customProvider', providerId: local.id, model: MODEL }];
  return JSON.stringify(config);
};

const dir = new URL(`../../storage/campaigns/${slug}/dungeons/`, import.meta.url);
const dungeon = JSON.parse(readFileSync(new URL(readdirSync(dir)[0]!, dir), 'utf-8')) as Dungeon;
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const counts: number[] = [];
for (const room of dungeon.rooms.filter(r => !r.isStairwell).slice(0, Number(count))) {
  const text = await describeRoom({ ...room, pending: undefined, visited: false }, pendingOf({ ...room, pending: undefined, visited: false }), true, dungeon.genre);
  counts.push(words(text ?? ''));
  console.log(`\n## ${room.name} — ${words(text ?? '')} words\n${text}`);
}
console.log(`\nwords: ${counts.join(', ')} | over 70: ${counts.filter(n => n > 70).length}/${counts.length}`);
