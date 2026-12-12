// PROBE — the voice record pass (discord/voiceTriage.ts buildRecordPrompt) on the local model: a made-up session log in,
// tags out. Tallies per run: every tag one the parser reads, only record tags, the NPC spoken to gets NPC_MET, the open
// quest's id is used for its progress, no id invented.   (from packages/api)
//   npx tsx experiments/transcript-strip/records.ts   RUNS=3   DETAIL=1 (print every reply)
process.env.LLM_STUB = '1';
const { buildRecordPrompt } = await import('@/discord/voiceTriage.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://127.0.0.1:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 6000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

const LOG = `[Game Master]: The lighthouse keeper, a stooped woman named Orla Fenn, lets you into the lamp room.
[Sable]: Sable asks her why the light went out three nights ago.
[Game Master]: Orla says the lens was taken by men in grey coats who came by boat from the north cove.
[Corin]: Corin promises we'll get the lens back before the next storm.
[Game Master]: Orla softens and thanks you, and says the grey coats meet at the drowned chapel at midnight tomorrow.
[Sable]: We head down the cliff stairs toward the north cove.`;
const OPEN = ['q-lens: The Stolen Lens'];
const ALLOWED = /^(NPC_MET|NPC_REL|NPC_BUILD|NPC_STATE|SCENE_BUILD|SCENE_STATE|QUEST_ADD|QUEST_UPDATE|QUEST_REVEAL|RUMOR|EVENT_ADD|EVENT_CANCEL|EVENT_LEARNED|NEMESIS_RETIRE)$/;

const runs = Number(process.env.RUNS ?? 3);
let onlyRecords = 0, met = 0, questId = 0, noInvented = 0;
for (let i = 0; i < runs; i++) {
  const reply = await post(buildRecordPrompt({ transcript: LOG, heroes: ['Sable', 'Corin'], quests: OPEN, hooks: [], events: [] }));
  if (process.env.DETAIL) console.log(reply);
  const tags = [...reply.matchAll(/\[\[([A-Z_]+):([^\]]*)\]\]/g)];
  if (tags.length && tags.every(t => ALLOWED.test(t[1]!))) onlyRecords++;
  if (tags.some(t => t[1] === 'NPC_MET' && /orla/i.test(t[2]!))) met++;
  if (tags.some(t => t[1] === 'QUEST_UPDATE' && t[2]!.startsWith('q-lens|'))) questId++;
  if (!tags.some(t => /^QUEST_(UPDATE|REVEAL)$/.test(t[1]!) && !t[2]!.startsWith('q-lens'))) noInvented++;
}
console.log(`runs ${runs} · only record tags ${onlyRecords} · NPC_MET Orla ${met} · QUEST_UPDATE q-lens ${questId} · no invented quest id ${noInvented}`);
