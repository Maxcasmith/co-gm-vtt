// PROBE — the world editors' AI helpers (coGm/worldAi.ts worldPrompt + modelForm) over a pool of GM ideas across
// settings, on the local model, one call at a time. Tallies: replies usable first try, links only to listed places,
// faction members carrying a name, "fill" leaving the GM's fields alone.   (from packages/api)
//   npx tsx experiments/world-edit/helper-pool.ts   N=6 (first N)   DETAIL=1 (print every reply)
process.env.LLM_STUB = '1';
const { worldPrompt, modelForm } = await import('@/coGm/worldAi.ts');
const { blankWorldForm } = await import('shared');
import type { GmWorldKind } from 'shared';

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const parse = (raw: string): unknown => { try { return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { return null; } };

// Neutral worlds, unlike any test fixture: [overview, places, factions, kind, idea].
const POOL: [string, { slug: string; name: string }[], string[], GmWorldKind, string][] = [
  ['A desert of glass dunes where caravans follow singing stones.', [{ slug: 'salt-well', name: 'Salt Well' }], ['The Lantern Caravan'], 'npc', 'a caravan guide who has lost her nerve'],
  ['A cold archipelago of whaling towns under long winter nights.', [{ slug: 'gull-harbour', name: 'Gull Harbour' }], ['The Harpoon Lodge'], 'location', 'a smoke-filled net loft above the harbour'],
  ['A city of canals and clockwork bridges ruled by merchant houses.', [{ slug: 'brass-quarter', name: 'Brass Quarter' }], [], 'faction', 'a guild of bridge-keepers who sell passage'],
  ['A jungle valley of terraced temples and river spirits.', [{ slug: 'reed-steps', name: 'Reed Steps' }], ['The Green Choir'], 'npc', 'a temple cook who listens at doors'],
  ['A mountain kingdom of mines and avalanche bells.', [{ slug: 'bellreach', name: 'Bellreach' }, { slug: 'deep-shaft', name: 'Deep Shaft' }], ['The Bell Wardens'], 'location', 'a collapsed shaft the miners refuse to enter'],
  ['A haunted moorland of standing stones and drowned villages.', [{ slug: 'fen-hollow', name: 'Fen Hollow' }], [], 'faction', 'a circle of mourners who keep the drowned names'],
];

const n = Number(process.env.N ?? POOL.length);
let usable = 0, links = 0, members = 0, fillKept = 0, inside = 0;
for (const [i, [overview, places, factions, kind, idea]] of POOL.slice(0, n).entries()) {
  const world = { overview, places, factions, people: [] };
  const slugs = new Set(places.map(p => p.slug));
  const raw = await post(worldPrompt(kind, 'whole', world, null, idea));
  const obj = parse(raw);
  const form = modelForm(kind, obj, slugs);
  const ok = typeof form !== 'string';
  if (ok) usable++;
  const refs = obj && typeof obj === 'object' ? ['foundAt', 'in', 'region', 'seat'].map(k => (obj as Record<string, string>)[k]).filter(Boolean) : [];
  if (refs.every(r => slugs.has(r))) links++;
  console.log(`${i + 1}. ${kind} ${ok ? (form as { name: string }).name : `UNUSABLE: ${form}`} — refs ${refs.join(', ') || 'none'}`);
  if (process.env.DETAIL) console.log(raw);
  if (kind === 'faction' && ok) {
    const got = parse(await post(worldPrompt('faction', 'factionNpcs', world, form, ''))) as { npcs?: unknown[] } | null;
    const named = (got?.npcs ?? []).map(x => modelForm('npc', x, slugs)).filter(f => typeof f !== 'string').length;
    if (named >= 3) members++;
    console.log(`   members named: ${named}`);
  }
  if (kind === 'location' && ok) {
    const got = parse(await post(worldPrompt('location', 'places', world, form, ''))) as { places?: unknown[] } | null;
    const named = (got?.places ?? []).map(x => modelForm('location', x, slugs)).filter(f => typeof f !== 'string').length;
    if (named >= 3) inside++;
    console.log(`   places inside named: ${named}`);
  }
  if (kind === 'npc') {
    const mine = { ...blankWorldForm('npc'), name: 'Kept Name', secret: 'Kept secret.' };
    const filled = parse(await post(worldPrompt('npc', 'fill', world, mine, ''))) as Record<string, string> | null;
    if (filled && filled.name === 'Kept Name' && filled.secret === 'Kept secret.') fillKept++;
    console.log(`   fill kept GM fields: ${filled?.name === 'Kept Name' && filled?.secret === 'Kept secret.'}`);
  }
}
console.log(`\nusable ${usable}/${n}, links only to listed places ${links}/${n}, factions with 3 named members ${members}, fills keeping the GM's words ${fillKept}, places with 3 named places inside ${inside}`);
