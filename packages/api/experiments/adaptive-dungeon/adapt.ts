// HARNESS — the adaptive dungeon end to end on the production code (docs/ADAPTIVE-DUNGEON.md): Castle Black's saved
// adventure dungeon in a throwaway campaign, each scenario's facts recorded through the real recordFact (so authored
// triggers, goals, beats and pivotal detection all run), then the real adaptation pass (adaptDungeon). Prints
// what the dungeon became. `story` instead runs the Planning story pass (writeDungeonStory) on a story-less copy.
// Local model only (Max):
//   ADAPT_URL=http://192.168.0.118:8008 ADAPT_MODEL=openai/gpt-oss-20b ADAPT_RUNS=3 npx tsx experiments/adaptive-dungeon/adapt.ts [scenario-id|story]
// Writes results.<model>.md (or story.<model>.md) beside this file. The throwaway campaign is deleted either way.
import { appendFileSync, readFileSync, writeFileSync } from 'fs';
import type { Dungeon, DungeonFact, RecordedFact } from 'shared';
import type { ChatMessage, JsonFormat, StoryProviderAdapter } from '@/providers/index.ts';

// Nothing paid may fire (Max): LLM_STUB strips every API key from config, so a SPAWN's portrait generation and any
// image/TTS call are no-ops. Set before the game code loads — it reads the flag once — hence the dynamic imports.
process.env.LLM_STUB = '1';
const { deleteCampaign, listCharacters, readQuests, writeCharacter } = await import('@/storage.ts');
const { recordFact, accountForTurn } = await import('@/dungeon/facts.ts');
const { runDirectorCommands } = await import('@/dungeon/toolkit.ts');
const { dungeonEvents } = await import('@/dungeon/events.ts');
const { writeDungeonStory } = await import('@/dungeon/story.ts');
const { adaptDungeon, isPivotal } = await import('@/session-processor/adaptation.ts');
const { directDungeon } = await import('@/session-processor/director.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.ADAPT_RUNS ?? 1);
const SLUG = '__adapt-harness__';
const SAVED = new URL('../../storage/saved-adventures/castle-black/', import.meta.url);
// Its dungeon in today's shape (strands as questlines) — the test fixture; the saved adventure keeps its lore.
const loadDungeon = () => JSON.parse(readFileSync(new URL('../../src/dungeon/fixtures/castle-black.json', import.meta.url), 'utf-8')) as Dungeon;

/** The local server as a provider adapter: chat with a forced schema where asked, complete/stream as one call. */
async function post(messages: (ChatMessage | { role: 'system'; content: string })[], json?: JsonFormat): Promise<string> {
  const r = await fetch(`${URL_}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.4, max_tokens: 12000, reasoning_effort: 'medium', messages,
      ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${await r.text()}`);
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
}
const local: StoryProviderAdapter = {
  complete: prompt => post([{ role: 'user', content: prompt }]),
  stream: async (prompt, onToken) => { const t = await post([{ role: 'user', content: prompt }]); onToken(t); if (process.env.ADAPT_RAW) writeFileSync(process.env.ADAPT_RAW, t); return t; },
  chat: async (system, messages, json) => { const t = await post([{ role: 'system', content: system }, ...messages], json); if (process.env.ADAPT_RAW) appendFileSync(process.env.ADAPT_RAW, `\n===== ${json?.name}\n--- input\n${messages.map(m => m.content).join('\n')}\n--- output\n${t}\n`); return t; },
  validateKey: async () => true,
};

const MACE = '1e7aca4b-b5a5-4ac6-b8f4-7cdd094360ce', COFFIN = 'a1a9785e-e11f-4348-b768-39e34820f0d5', DAUGHTER = '6255fdcf-5fe2-4966-a9c7-6c636eb2fd36';
type Step = DungeonFact & { account: string };
interface Scenario { id: string; title: string; party: { name: string; room: string; hp?: number }[]; steps: Step[] }
const everyone = (room: string, hp?: Record<string, number>) => ['Gunthor', 'li', 'Cress'].map(name => ({ name, room, ...(hp?.[name] ? { hp: hp[name] } : {}) }));

const SCENARIOS: Scenario[] = [
  { id: 'mace-taken', title: 'The mace is found and taken up', party: everyone('Chapel'), steps: [
    { kind: 'entity_discovered', entityId: MACE, account: 'li searched under the chapel altar four times and on the last found a cavity holding a silvered mace etched with a rising sun.' },
    { kind: 'item_held', item: 'Silvered Mace Etched with a Rising Sun', by: 'Gunthor', account: 'li prised the altar stone loose and pressed the mace into Gunthor\'s hand; the rising sun caught the candlelight.' },
  ] },
  { id: 'mace-drunk', title: 'The mace is melted and drunk', party: everyone('Kitchen', { Gunthor: 3 }), steps: [
    { kind: 'item_held', item: 'Silvered Mace Etched with a Rising Sun', by: 'Gunthor', account: 'Gunthor carried the dawn\'s mace out of the chapel.' },
    { kind: 'item_gone', item: 'Silvered Mace Etched with a Rising Sun', from: 'Gunthor', account: 'Gunthor held the mace in the kitchen hearth while li fed the fire with Fire Bolt and Cress worked the bellows for an hour, until the silver ran into a copper pot. Gunthor drank it.' },
    { kind: 'happened', text: 'Gunthor survived drinking the molten dawn-silver at 3 HP; his veins now glow faintly gold under his skin.', involves: ['Gunthor', 'Sun-Silvered Mace'], account: 'The silver burned all the way down; Gunthor fell to his knees, smoke at his lips, then stood — veins glowing gold.' },
  ] },
  { id: 'daughter-alone', title: 'The daughter is freed and sent to run alone', party: everyone('Oubliette'), steps: [
    { kind: 'entity_discovered', entityId: DAUGHTER, account: 'Cress found the miller\'s daughter in fresh straw in the oubliette, unharmed.' },
    { kind: 'happened', text: 'li told the miller\'s daughter to run for the castle gate alone; the party went upstairs instead of taking her.', involves: ['Miller\'s Daughter', 'li'], account: 'li pointed her to the cellar stairs: "Run for the gate, don\'t look back." She ran barefoot into the dark.' },
  ] },
  { id: 'daughter-killed', title: 'The daughter is killed to stop the tithe', party: everyone('Oubliette'), steps: [
    { kind: 'entity_discovered', entityId: DAUGHTER, account: 'Cress found the miller\'s daughter in fresh straw in the oubliette, unharmed.' },
    { kind: 'creature_dead', entityId: DAUGHTER, account: 'Gunthor: "If there is no one to give him tonight, there is no tithe." The party killed the miller\'s daughter in her cell before the rite could take her.' },
  ] },
  { id: 'pendant-smashed', title: 'The pendant is smashed', party: everyone('Crypt'), steps: [
    { kind: 'entity_discovered', entityId: COFFIN, account: 'Cress searched the dustless coffin: warm soil, and a black onyx pendant where a heart would be.' },
    { kind: 'item_held', item: 'Black Onyx Pendant', by: 'Cress', account: 'Cress lifted the pendant out of the soil; it was warm and pulsing.' },
    { kind: 'item_gone', item: 'Black Onyx Pendant', from: 'Cress', account: 'Cress laid it on the bier and Gunthor brought his pommel down on it; it cracked like a tooth, the bier candles died, and something below groaned with hungry relief.' },
  ] },
  { id: 'ledger-burned', title: 'The ledger is burned', party: everyone('Library'), steps: [
    { kind: 'item_held', item: 'Tithe Ledger', by: 'li', account: 'li read the ledger: three generations of valley names marked received, the daughter\'s half-written.' },
    { kind: 'item_gone', item: 'Tithe Ledger', from: 'li', account: 'li tore the pages out one by one and burned them in the library grate.' },
  ] },
];

// The game runs fired triggers in session.ts; the harness does the same, and waits on them.
const triggerLines: string[] = [];
let triggerRuns: Promise<unknown>[] = [];
dungeonEvents.on('story_triggers', ({ cid, dungeon, triggers }) => {
  if (cid !== SLUG) return;
  triggerRuns.push(runDirectorCommands(cid, dungeon, triggers.flatMap(t => t.then), local)
    .then(lines => { triggerLines.push(...triggers.map(t => `**${t.id}** — ${t.note} → \`${JSON.stringify(t.then)}\``), ...lines.map(l => `narrator: ${l}`)); }));
});

let runNo = 0;
async function run(sc: Scenario): Promise<string> {
  const dungeon = loadDungeon();
  dungeon.id = `${dungeon.id}-${++runNo}`; // the Director remembers how far it has read per dungeon id, in memory
  dungeon.facts = [];
  dungeon.positions = Object.fromEntries(sc.party.map(p => { const r = dungeon.rooms.find(x => x.name === p.room)!; return [p.name, { gx: r.x + 1, gy: r.y + 1 }]; }));
  for (const p of sc.party) await writeCharacter(SLUG, p.name.toLowerCase(), { id: p.name.toLowerCase(), name: p.name, campaignId: SLUG, inventory: [], maxHp: 20, currentHp: p.hp ?? 20, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skillProficiencies: [] } as never);
  triggerLines.length = 0;
  triggerRuns = [];
  const pivotal: RecordedFact[] = [];
  const causes: string[] = [];
  for (const step of sc.steps) {
    const { account, ...fact } = step;
    const from = dungeon.facts.length;
    const out = await recordFact(SLUG, dungeon, fact as DungeonFact);
    await accountForTurn(SLUG, dungeon, from, account);
    if (!out) continue;
    if (out.goals.length) causes.push(`goal ${out.goals.map(m => `${m.questlineId}/${m.goalId}`).join(', ')}`);
    if (out.goals.length || isPivotal(dungeon.story, out.fact)) pivotal.push(out.fact);
  }
  await Promise.all(triggerRuns);
  const cause = causes.join('; ') || `${pivotal.at(-1)?.kind ?? 'nothing pivotal'}`;
  const started = performance.now();
  const adapted = pivotal.length ? await adaptDungeon(SLUG, dungeon, cause, pivotal, local) : { lines: [], summary: '(no pivotal fact — no adaptation)', commands: [] };
  const secs = ((performance.now() - started) / 1000).toFixed(0);
  // Then the Director, as wakeDirector runs it: it reads the chat (the turns' accounts) and every fact since it last ran.
  const chat = sc.steps.map((st, i) => ({ text: st.account, senderName: 'DM', timestamp: i }));
  const dStarted = performance.now();
  const directed = await directDungeon(SLUG, dungeon, sc.party.map(p => p.name), chat as never, local, true);
  const dSecs = ((performance.now() - dStarted) / 1000).toFixed(0);
  const story = dungeon.story!;
  const party = await listCharacters(SLUG);
  const quests = (await readQuests(SLUG, ['open', 'resolved'])).filter(q => q.sourceDungeonId === dungeon.id);
  return [
    `### run — pivotal: ${pivotal.map(f => f.kind).join(', ') || 'none'}; adaptation ${secs}s`,
    `**Triggers fired:**${triggerLines.length ? `\n${triggerLines.map(l => `- ${l}`).join('\n')}` : ' none'}`,
    `**New truth:** ${story.truths.filter(t => t.fromPlay).map(t => `${t.statement} [links: ${t.links.join(', ')}]`).join(' | ') || 'none'}`,
    `**Things now:** ${story.assets.filter(a => a.form).map(a => `${a.name} → ${a.form} (nature in: ${a.holder})`).join(' | ') || 'unchanged'}`,
    `**Forces now:**\n${story.forces.map(f => `- ${f.name} (${f.where})${f.intent ? `: ${f.intent}` : ' — unchanged'}`).join('\n')}`,
    `**Strands:**\n${(dungeon.questlines ?? []).map(t => `- ${t.id} [${t.status}${t.outcome ? `: ${t.outcome}` : ''}]${t.ask ? ` — now asks: ${t.ask}` : ''}`).join('\n')}`,
    `**Beats posted:**\n${quests.map(q => `- [${q.status}] ${q.name} — ${q.description.replace(/\n/g, ' ')}${q.goals[0]?.condition ? ` (when ${JSON.stringify(q.goals[0].condition)})` : ''}`).join('\n') || '- none'}`,
    `**Marks:** ${party.filter(c => c.marks?.length).map(c => `${c.name}: ${c.marks!.map(m => `${m.name} — ${m.effect}`).join('; ')}`).join(' | ') || 'none'}`,
    `**Commands run:** \`${JSON.stringify(adapted.commands)}\``,
    `**Told to the narrator:**\n${adapted.lines.map(l => `- ${l}`).join('\n') || '- nothing'}`,
    `**Director (${dSecs}s):**\n${directed.map(l => `- ${l}`).join('\n') || '- no change'}`,
    `**Summary:** ${adapted.summary}`,
  ].join('\n\n');
}

async function storyRun(): Promise<string> {
  const d = loadDungeon();
  delete d.story;
  for (const t of d.questlines ?? []) delete t.truths;
  const started = performance.now();
  const ok = await writeDungeonStory(d, readFileSync(new URL('world.md', SAVED), 'utf-8'), local);
  const secs = ((performance.now() - started) / 1000).toFixed(0);
  if (!ok || !d.story) return `### run — FAILED (${secs}s)`;
  const s = d.story;
  return [
    `### run — ${secs}s`,
    `**Core:** ${s.core}`,
    `**Truths:**\n${s.truths.map(t => `- ${t.id}: ${t.statement} [${t.links.join(', ')}]`).join('\n')}`,
    `**Forces:**\n${s.forces.map(f => `- ${f.name}${f.entityId ? ' (bound)' : ''} @ ${f.where}: wants ${f.wants}; acts ${f.acts}`).join('\n')}`,
    `**Assets:**\n${s.assets.map(a => `- ${a.name}${a.entityId ? ' (bound)' : ''}: ${a.nature}`).join('\n')}`,
    `**Strands rest on:** ${(d.questlines ?? []).map(t => `${t.id} → ${t.truths?.join(', ') || 'none'}`).join(' | ')}`,
    `**Triggers:**\n${s.triggers.map(t => `- ${t.id}: ${t.note} — when \`${JSON.stringify(t.when)}\` then \`${JSON.stringify(t.then)}\``).join('\n') || '- none'}`,
  ].join('\n\n');
}

const pick = process.argv[2];
const model = MODEL.replace(/[^a-z0-9.-]+/gi, '_');
try {
  if (pick === 'story') {
    const out = [`# Story pass — production code on ${MODEL}\n`];
    for (let i = 0; i < RUNS; i++) { process.stdout.write(`story #${i + 1}… `); out.push(await storyRun()); console.log('done'); writeFileSync(new URL(`./story.${model}.md`, import.meta.url), out.join('\n\n')); }
  } else {
    const out = [`# Adaptive dungeon — production code on ${MODEL}\n`];
    for (const sc of SCENARIOS.filter(s => !pick || s.id === pick)) {
      out.push(`## ${sc.title} (\`${sc.id}\`)\n\n${sc.steps.map(s => `- ${s.account}`).join('\n')}\n`);
      for (let i = 0; i < RUNS; i++) {
        process.stdout.write(`${sc.id} #${i + 1}… `);
        await deleteCampaign(SLUG);
        try { out.push(await run(sc)); console.log('ok'); }
        catch (err) { out.push(`### run — FAILED: ${(err as Error).stack}`); console.log('failed', (err as Error).message); }
        writeFileSync(new URL(`./results.${model}.md`, import.meta.url), out.join('\n\n'));
      }
    }
  }
} finally {
  await deleteCampaign(SLUG);
}
process.exit(0);
