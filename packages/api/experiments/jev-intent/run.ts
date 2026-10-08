// HYPOTHESIS TEST — not wired into the game. The middleman thesis: give the model every game command, the
// scenario context and the player's message, and it writes the JSON of commands the engine should run.
// Each scenario's output is asserted against the exact JSON we expect.
//
// Output is forced into shape by a JSON schema built per scenario (LM Studio enforces it on
// /v1/completions): every command is {"cmd": ..., <its fields>}, skills are real skill names, and every id
// field only accepts ids that exist in that scenario (things here, people here, the speaker's own items).
// The schema decides the shape; the model decides what goes in it.
//
// Each scenario runs RUNS times; it passes when at least PASS_RUNS runs match exactly. The unit is green
// when every scenario passes.
//
//   JEV_URL=http://192.168.0.118:8008 npx tsx experiments/jev-intent/run.ts
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b API=chat MAX_TOKENS=2000 npx tsx experiments/jev-intent/run.ts
//   Env: JEV_MODEL (decider-4b), API (completion | chat), REASONING (low), RUNS (10), PASS_RUNS (9), TEMPERATURE (0.4 — at 0 every run is identical),
//        MAX_TOKENS (300), ONLY (a scenario src, e.g. cb#46). Times every run; results land in last-run.<model>.json.
//   A hosted model takes JEV_KEY (sent as a Bearer token), e.g. Kimi as the light classifier:
//   JEV_URL=https://api.moonshot.ai JEV_KEY=... JEV_MODEL=kimi-k3 API=chat REASONING=low MAX_TOKENS=2000 npx tsx experiments/jev-intent/run.ts
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { HELD_OUT, SCENARIOS, type Command, type Scenario } from './scenarios.ts';

const URL_ = process.env.JEV_URL ?? '';
const MODEL = process.env.JEV_MODEL ?? 'decider-4b';
const RUNS = Number(process.env.RUNS ?? 10);
const PASS_RUNS = Number(process.env.PASS_RUNS ?? 9);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const MAX_TOKENS = Number(process.env.MAX_TOKENS ?? 300);
// completion: raw prompt (decision models like decider). chat: the model's own chat format (chat models like
// gpt-oss, which also think first — REASONING sets how hard: low | medium | high).
const API = process.env.API ?? 'completion';
const REASONING = process.env.REASONING ?? 'low';

const SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation',
  'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];

// Every command the game engine accepts.
export const COMMANDS = `Game commands:
{"cmd": "check", "skill": "<skill>", "target": "<id or area>"}   ask the player for a skill check: Investigation to search, Perception to look or listen, Insight to read a person, Arcana / History / Religion / Nature to recall lore. "area" means the place they are in.
{"cmd": "open", "target": "<id>"}   open a container or door
{"cmd": "take", "from": "<id>"}   move what's inside a container into the player's inventory
{"cmd": "give", "item": "<item id>", "to": "<person id>"}   move one of the player's items to another character
{"cmd": "use", "item": "<item id>"}   the player drinks, reads, applies or activates one of their items
{"cmd": "accept", "offer": "<id>"}   the player takes on a job, notice or quest
{"cmd": "travel", "to": "<id>"}   move the player through an exit or to a place
Rules:
- Commands only for what the player does in this message. Never add a next step they didn't state (leaving, opening something else, using an item they are handing over).
- A message that speaks and also acts (thanks someone, then walks off) gets the command for the act.
- Agreeing to do a job, quest, request or posted notice is "accept" for that offer: saying they'll do it, or pulling the notice down.
- Picking up, pocketing or stashing anything from an open container is "take" from that container.
- Reading a notice board, haggling over a reward, or asking for a quest to be marked done: no commands — the game master decides those.
- Searching or investigating is a check with Investigation; looking around or listening is Perception; judging whether a person is lying or dangerous is Insight.
- When the player only talks, asks the game master something, comments or complains: no commands, an empty list.`;

function scenarioText(s: Scenario): string {
  const things = (kinds: string[]) => s.here.filter(t => kinds.includes(t.kind))
    .map(t => `${t.name} [${t.id}]${'contents' in t && t.contents ? `, holding ${t.contents.join('; ')}` : ''}`).join('; ') || 'nothing';
  return [
    `Place: ${s.place}`,
    `Found here: ${things(['container', 'object', 'board', 'offer'])}`,
    `Ways out and nearby places: ${things(['exit', 'place'])}`,
    `People here: ${things(['person'])}`,
    `The party's quests: ${things(['quest'])}`,
    `${s.speaker} carries: ${Object.entries(s.carries).map(([id, name]) => `${name} [${id}]`).join(', ')}`,
    'Recent chat:', ...s.chat,
  ].join('\n');
}

const prompt = (s: Scenario) => `${COMMANDS}\n\n${scenarioText(s)}\n\n${s.speaker}: ${s.said}\n\nCommands JSON for this message:\n`;

// The shape every answer must take, with id fields limited to what exists in this scenario.
export function schemaFor(s: Scenario) {
  const ids = (...kinds: string[]) => s.here.filter(t => kinds.includes(t.kind)).map(t => t.id);
  const items = Object.keys(s.carries);
  const variant = (cmd: string, fields: Record<string, string[]>) => Object.values(fields).every(v => v.length)
    ? [{ type: 'object', properties: { cmd: { const: cmd }, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { enum: v }])) }, required: ['cmd', ...Object.keys(fields)], additionalProperties: false }]
    : [];
  return {
    type: 'object',
    properties: { commands: { type: 'array', maxItems: 3, items: { oneOf: [
      ...variant('check', { skill: SKILLS, target: ['area', ...s.here.map(t => t.id)] }),
      ...variant('open', { target: ids('container', 'exit') }),
      ...variant('take', { from: ids('container') }),
      ...variant('give', { item: items, to: ids('person') }),
      ...variant('use', { item: items }),
      ...variant('accept', { offer: ids('offer') }),
      ...variant('travel', { to: ids('exit', 'place') }),
    ] } } },
    required: ['commands'], additionalProperties: false,
  };
}

/** What the classifier should write: nothing for a line whose outcome the DM decides (Scenario.dmDecides). */
export const classifierExpects = (s: Scenario): Command[] => s.dmDecides ? [] : s.expect;

// Same commands regardless of order or key order.
const norm = (cs: Command[]) => JSON.stringify(cs.map(c => JSON.stringify(Object.fromEntries(Object.entries(c).sort()))).sort());

type Run = { raw: string; match: boolean; ms: number; tokensIn: number; tokensOut: number };

async function runOnce(s: Scenario): Promise<Run> {
  const started = performance.now();
  const response_format = { type: 'json_schema', json_schema: { name: 'commands', strict: true, schema: schemaFor(s) } };
  const chat = API === 'chat';
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/${chat ? 'chat/completions' : 'completions'}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.JEV_KEY ? { Authorization: `Bearer ${process.env.JEV_KEY}` } : {}) },
    body: JSON.stringify(chat
      ? { model: MODEL, messages: [{ role: 'system', content: COMMANDS }, { role: 'user', content: `${scenarioText(s)}\n\n${s.speaker}: ${s.said}` }], max_tokens: MAX_TOKENS, temperature: TEMPERATURE, reasoning_effort: REASONING, response_format }
      : { model: MODEL, prompt: prompt(s), max_tokens: MAX_TOKENS, temperature: TEMPERATURE, response_format }),
  });
  if (!r.ok) throw new Error(`${s.src}: HTTP ${r.status} ${await r.text()}`);
  const body = (await r.json()) as { choices: { text?: string; message?: { content: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number } };
  const raw = (chat ? body.choices[0]?.message?.content : body.choices[0]?.text) ?? '', ms = performance.now() - started;
  const usage = { ms, tokensIn: body.usage?.prompt_tokens ?? 0, tokensOut: body.usage?.completion_tokens ?? 0 };
  try { return { raw, match: norm((JSON.parse(raw) as { commands: Command[] }).commands) === norm(classifierExpects(s)), ...usage }; }
  catch { return { raw, match: false, ...usage }; }
}

async function main() {
  if (!URL_) throw new Error('Set JEV_URL.');
  const everything = [...SCENARIOS, ...HELD_OUT];
  const scenarios = process.env.ONLY ? everything.filter(s => s.src === process.env.ONLY) : everything;
  const passedBy = { tuned: 0, heldOut: 0 }, countBy = { tuned: 0, heldOut: 0 };
  const results = [];
  let passed = 0;
  const allMs: number[] = [];
  const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
  for (const s of scenarios) {
    const runs: Run[] = [];
    for (let i = 0; i < RUNS; i++) runs.push(await runOnce(s));
    const hits = runs.filter(r => r.match).length, ok = hits >= PASS_RUNS;
    passed += Number(ok);
    const set = s.heldOut ? 'heldOut' : 'tuned'; passedBy[set] += Number(ok); countBy[set]++;
    // Distinct outputs, most common first.
    const tally = new Map<string, number>();
    for (const r of runs) tally.set(r.raw.replace(/\s+/g, ''), (tally.get(r.raw.replace(/\s+/g, '')) ?? 0) + 1);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${hits}/${RUNS}  ${s.heldOut ? '[held out] ' : ''}${s.src}  ${s.speaker}: "${s.said}"  `);
    const ms = runs.map(r => r.ms); allMs.push(...ms);
    console.log(`  time: avg ${secs(ms.reduce((a, b) => a + b, 0) / ms.length)}, fastest ${secs(Math.min(...ms))}, slowest ${secs(Math.max(...ms))}; tokens in ${runs[0]!.tokensIn}, out avg ${Math.round(runs.reduce((a, r) => a + r.tokensOut, 0) / runs.length)}`);
    console.log(`  expected: ${JSON.stringify({ commands: classifierExpects(s) })}${s.dmDecides ? "  (the DM decides this line)" : ""}`);
    for (const [out, n] of [...tally].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(2)}×  ${out.slice(0, 300)}`);
    console.log('');
    results.push({ src: s.src, heldOut: !!s.heldOut, said: s.said, expected: { commands: classifierExpects(s) }, hits, runs: RUNS, ms, outputs: Object.fromEntries(tally), prompt: prompt(s), schema: schemaFor(s) });
  }
  const sorted = [...allMs].sort((a, b) => a - b), at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  console.log(`${MODEL}: ${sorted.length} runs — median ${secs(at(0.5))}, p95 ${secs(at(0.95))}, slowest ${secs(sorted.at(-1)!)}, total ${secs(sorted.reduce((a, b) => a + b, 0))}`);
  console.log(`rules tuned against: ${passedBy.tuned}/${countBy.tuned} passed; held out (never tuned against): ${passedBy.heldOut}/${countBy.heldOut} passed`);
  console.log(`${passed}/${scenarios.length} scenarios passed (each needs ≥ ${PASS_RUNS}/${RUNS} exact matches, temperature ${TEMPERATURE}) — ${passed === scenarios.length ? 'GREEN' : 'RED'}`);
  writeFileSync(new URL(`./last-run.${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}.json`, import.meta.url), JSON.stringify(results, null, 2));
  if (passed !== scenarios.length) process.exitCode = 1;
}

// compare.ts imports COMMANDS and schemaFor — only run when executed directly.
if (import.meta.url === pathToFileURL(process.argv[1]!).href) main().catch(err => { console.error(err); process.exitCode = 1; });
