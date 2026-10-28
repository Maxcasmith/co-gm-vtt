// EXPERIMENTS ONLY. The room-entry text with and without the layout line (narrateEvents.ts roomLayout), over a saved
// campaign's rooms cut in memory into L, T and Z shapes, on the local model. Shows the layout line, both texts, and
// the raw reply's word count before capWords trims it. Config is rewritten in memory only, as in rooms.ts.
//   npx tsx experiments/room-words/shapes.ts [campaign] [rooms]   (from packages/api; default get-famous-or-die-trying, 6)
import { readFileSync, readdirSync } from 'node:fs';
import type { Dungeon } from 'shared';
import { getTextStore } from '@/storage/index.ts';
import { localTextStore } from '@/storage/local.ts';
import { describeRoom } from '@/dungeon/runtime.ts';
import { pendingOf, roomLayout } from '@/dungeon/narrateEvents.ts';
import { shapeCuts, type RoomShape } from '@/dungeon/buildingLayout.ts';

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

// The raw reply, before capWords.
let raw = '';
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
  const res = await realFetch(...args);
  try { raw = ((await res.clone().json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? ''; } catch { /* streamed or not json */ }
  return res;
};

const dir = new URL(`../../storage/campaigns/${slug}/dungeons/`, import.meta.url);
const dungeon = JSON.parse(readFileSync(new URL(readdirSync(dir)[0]!, dir), 'utf-8')) as Dungeon;
const cells = dungeon.cells.map(r => [...r]);
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const SHAPES: (RoomShape | null)[] = ['L', 'T', 'Z', null];
const rooms = dungeon.rooms.filter(r => !r.isStairwell && (r.isHallway || Math.min(r.width, r.height) >= 5)).slice(0, Number(count));

const rows: string[] = [];
for (const [i, room] of rooms.entries()) {
  const shape = room.isHallway ? null : SHAPES[i % SHAPES.length]!;
  if (shape) for (const c of shapeCuts(shape, room.width, room.height, Math.floor(Math.random() * 8))) for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) cells[room.y + y]![room.x + x] = 0;
  const layout = roomLayout(room, cells);
  const fresh = { ...room, pending: undefined, visited: false };
  const run = async (withLayout: boolean) => {
    const text = await describeRoom(fresh, pendingOf(fresh), true, dungeon.genre, [], [], withLayout ? layout : undefined);
    return { text: text ?? '', raw: words(raw) };
  };
  const before = await run(false), after = await run(true);
  console.log(`\n## ${room.name} (${room.width}x${room.height})\nlayout: ${layout}\n-- without (${words(before.text)} words, raw ${before.raw}):\n${before.text}\n-- with (${words(after.text)} words, raw ${after.raw}):\n${after.text}`);
  rows.push(`${room.name}: without ${words(before.text)}/${before.raw}, with ${words(after.text)}/${after.raw}`);
}
console.log(`\nwords (capped/raw):\n${rows.join('\n')}`);
