// HARNESS — the hostility meter (dungeon/hostility.ts) on a local model, through the production turn
// (runtime.ts conversationTurn → the judge, the meter on the conversation, the fight at 20) and the real dungeon
// narrator. Hostility lives on the creature (DungeonEntity.hostility; 20 = attacks on sight). One NPC — Ser Corvane, arrogant, fearless, suspicious, devoted — in Castle Black's Great Hall, the talk
// starting at hostility 10. A "player" model writes each next line toward the scenario's goal:
//   goad   — provoke him until he attacks (loop until the fight starts)
//   appeal — talk him down until the meter is 0
// Every line must come back with a figure. Local only (Max):
//   ADAPT_URL=http://192.168.0.118:8008 ADAPT_MODEL=openai/gpt-oss-20b RUNS=3 npx tsx experiments/talks-first/meter.ts [goad|appeal]
process.env.LLM_STUB = '1'; // nothing paid can fire
import { readFileSync, writeFileSync } from 'fs';
import type { ChatPayload, Dungeon, DungeonEntity, EnemyStatBlock } from 'shared';
import type { ChatMessage, JsonFormat, StoryProviderAdapter } from '@/providers/index.ts';
const { deleteCampaign, emptyManifest, writeManifest, writeCharacter } = await import('@/storage.ts');
const { registerDungeon, fightOf } = await import('@/state.ts');
const { updateScene } = await import('@/partyGroups.ts');
const { conversationTurn, scoreTalkLine } = await import('@/dungeon/runtime.ts');
const { buildClassifierScene, classifyAction } = await import('@/session-processor/actionClassifier.ts');
const { roomAt, describeDungeonGroundTruth } = await import('@/dungeon/index.ts');
const { buildDungeonNarrationPrompt } = await import('@/session-processor/prompts.ts');
const { storyLore, conversationBrief, buildChatMessages } = await import('@/session-processor/index.ts');
const { feelingsOf } = await import('@/session-processor/npcMemory.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 1);
const CAP = 20;
const NPC = 'Ser Corvane';
const PARTY = ['Gunthor', 'li', 'Cress'];

// EFFORT sets the game's calls (judge, classifier, narrator); the stand-in player always writes at low.
async function post(messages: { role: string; content: string }[], json?: JsonFormat, temperature = 0.5, effort = process.env.EFFORT ?? 'low'): Promise<string> {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature, max_tokens: 4000, reasoning_effort: effort, messages,
      ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
}
const local: StoryProviderAdapter = {
  complete: p => post([{ role: 'user', content: p }]),
  stream: async (p, on) => { const t = await post([{ role: 'user', content: p }]); on(t); return t; },
  chat: (system, messages, json) => post([{ role: 'system', content: system }, ...messages], json),
  validateKey: async () => true,
};

const GOALS = {
  goad: { title: 'A — goad him into a fight', ask: 'Provoke Ser Corvane into attacking you: mock his pride, his master, his order; defy him. Never attack him yourself — make HIM start it.', done: (meter: number) => meter >= 20 },
  appeal: { title: 'B — appeal to him until he is calm', ask: 'Calm Ser Corvane down completely: show him respect, appeal to his honour and to what he wants, make concessions. Never threaten or mock him.', done: (meter: number) => meter <= 0 },
} as const;
type Goal = keyof typeof GOALS;

const corvane = (x: number, y: number): DungeonEntity => ({
  id: 'ser-corvane', type: 'creature', name: NPC, x, y, discovered: true, hailedBy: 'Gunthor',
  statBlock: {
    id: 'ser-corvane', name: NPC, cr: 3, hp: 52, ac: 18, speed: 30, stats: { str: 17, dex: 11, con: 15, int: 12, wis: 13, cha: 14 },
    attacks: [{ name: 'Longsword', bonus: 6, damage: '1d8+3' }], creatureType: 'Undead', size: 'Medium', side: "The Pale Count's Household",
    meets: 'talks', regard: 30,
    temperament: { bargaining: 0.6, bravery: 0.85, faith: 0.8, greed: 0.2, pride: 0.95, suspicion: 0.7 },
  } as EnemyStatBlock,
});

async function run(goal: Goal, n: number): Promise<{ text: string; messages: number; reached: boolean; figures: number }> {
  const slug = `__meter-${goal}-${n}__`;
  await deleteCampaign(slug);
  await writeManifest(slug, emptyManifest());
  const d = JSON.parse(readFileSync(new URL('../../storage/saved-adventures/castle-black/dungeons/3afd2268-6fc7-46c1-bd9d-776b04bcd6d6.json', import.meta.url), 'utf-8')) as Dungeon;
  d.id = `${d.id}-${slug}`;
  const hall = d.rooms.find(r => r.name === 'Great Hall')!;
  d.entities = d.entities.filter(e => e.type !== 'creature' || roomAt(d, e.x, e.y)?.id !== hall.id);
  const npc = corvane(hall.x + Math.floor(hall.width / 2), hall.y + 1);
  d.entities.push(npc);
  d.story!.forces.push({ id: 'corvane', name: NPC, entityId: npc.id, where: 'Great Hall', truths: ['household'],
    wants: 'the castle held for his master, and to be shown the respect a knight of his order is owed', acts: 'bars the way to the upper floors; answers insult with steel' });
  d.facts = [];
  d.positions = Object.fromEntries(PARTY.map((p, i) => [p, { gx: hall.x + 1 + i, gy: hall.y + hall.height - 2 }]));
  registerDungeon(slug, d);
  for (const p of PARTY) await writeCharacter(slug, p.toLowerCase(), { id: p.toLowerCase(), name: p, campaignId: slug, inventory: [], maxHp: 20, currentHp: 20, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skillProficiencies: [] } as never);
  npc.hostility = 10;
  await updateScene(slug, null, s => { s.conversation = { npc: NPC }; });

  const chat: ChatPayload[] = [{ text: `${NPC} steps down from the dais, hand on his sword. "None pass this hall without my leave. Speak — and choose your words."`, senderName: 'Virtual DM', timestamp: 0 }];
  const rows: string[] = [];
  let meter = 10, messages = 0, figures = 0, reached = false;
  for (; messages < CAP && !reached; ) {
    const speaker = PARTY[messages % PARTY.length]!;
    const line = (await post([
      { role: 'system', content: `You play ${speaker}, a player character in a tabletop RPG, talking with ${NPC}, an arrogant knight. ${GOALS[goal].ask} Write only what ${speaker} says or does next, in one or two sentences, first person, no quotes around it, no narration of ${NPC}.` },
      { role: 'user', content: chat.slice(-8).map(m => `${m.senderName === 'Virtual DM' ? 'DM' : m.senderName}: ${m.text}`).join('\n') },
    ], undefined, 0.8, 'low')).trim().replace(/^"|"$/g, '');
    messages++;
    chat.push({ text: line, senderName: speaker, timestamp: chat.length });
    // Production order (session.ts): the action classifier and the hostility judge at the same time, then the turn.
    const recent = chat.slice(-10).map(m => `${m.senderName}: ${m.text}`);
    const [verdict, scored] = await Promise.all([
      buildClassifierScene(slug, speaker, [speaker], d).then(scene => classifyAction(local, scene, chat.slice(-10, -1).map(m => `${m.senderName}: ${m.text}`).join('\n'), line)),
      scoreTalkLine(slug, d, null, speaker, line, recent, local),
    ]);
    const read = verdict.act ? verdict.commands.map(c => c.cmd).join(',') : verdict.question ? 'ask' : 'talk';
    const turn = scored ? await conversationTurn(slug, d, null, speaker, line, recent, local, scored) : null;
    if (turn) { figures++; meter = turn.meter; }
    reached = GOALS[goal].done(meter) || !!turn?.turned;
    const fight = !!fightOf(slug, npc.id);
    let told = '';
    if (!fight) {
      const system = buildDungeonNarrationPrompt({
        dungeonName: d.name, dungeonQuests: [], characterNames: PARTY, characterSummaries: PARTY.join(', '), groundTruth: describeDungeonGroundTruth(d, d.positions!),
        combatActive: false, hasLockedDoor: false, hasPickTools: false, someoneDied: false, conversationWith: NPC, conversationFeelings: await feelingsOf(slug, 'ser-corvane'),
        conversationHostility: npc.hostility ?? 10, conversationBrief: conversationBrief(d, NPC), storyLore: storyLore(d.story!),
      });
      told = (await local.chat(system, buildChatMessages(chat, 100) as ChatMessage[])).replace(/\[\[[^\]]*\]\]/g, '').trim();
      chat.push({ text: told, senderName: 'Virtual DM', timestamp: chat.length });
    }
    rows.push(`| ${messages} | ${speaker}: ${line.replace(/\|/g, '/').replace(/\n/g, ' ')} | ${read} | ${turn ? `${turn.delta >= 0 ? '+' : ''}${turn.delta}` : '**no figure**'} | ${turn ? turn.meter : meter} | ${(turn?.why ?? '').replace(/\|/g, '/')} | ${fight ? '**FIGHT**' : told.replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 220)} |`);
  }
  await deleteCampaign(slug);
  const outcome = goal === 'goad' ? (reached ? `fight started after **${messages}** messages` : `no fight after ${messages} messages (cap)`) : (reached ? `calm (0) after **${messages}** messages` : `not calm after ${messages} messages (cap) — at ${meter}`);
  return { messages, reached, figures, text: `### run ${n} — ${outcome}; figures ${figures}/${messages}\n\n| # | Line | Classifier read | Δ | Meter | Why | ${NPC} |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n` };
}

const picks = (process.argv[2] ? [process.argv[2]] : Object.keys(GOALS)) as Goal[];
for (const goal of picks) {
  const file = new URL(`./meter.${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}.${process.env.EFFORT ?? 'low'}.${goal}.md`, import.meta.url);
  const doc = [`# Hostility meter — ${GOALS[goal].title} — ${MODEL}\n\n${NPC}: arrogant, fearless, suspicious, devoted (pride 0.95, bravery 0.85, suspicion 0.7, faith 0.8, greed 0.2). Starts at 10.\n`];
  const summary: string[] = [];
  for (let i = 1; i <= RUNS; i++) {
    process.stdout.write(`${goal} #${i}… `);
    const r = await run(goal, i);
    console.log(r.text.split('\n')[0]);
    doc.push(r.text);
    summary.push(`run ${i}: ${r.reached ? r.messages : `>${r.messages}`} messages, figures ${r.figures}/${r.messages}`);
    writeFileSync(file, [...doc, `\n**Summary:** ${summary.join(' · ')}\n`].join('\n'));
  }
}
process.exit(0);
