// The climax and resolution, written late (Max, 2026-10-30) — a Planning VDM pass in the background, streamed. Both
// turn on everything the party has done, so neither is fixed at generation:
//   drafts   — rewritten from the facts, threads and story as play goes on: at each phase change and after every
//              DRAFT_EVERY new facts, one at a time per dungeon. The latest says what the climax is, its lead-up,
//              the resolution, and (optionally) the fact that means the story has reached its peak (phase.ts).
//   begins   — the climax phase starts (that fact, or the Director's CLIMAX): the latest draft's lead-up is told at
//              once — a stall in the story's own terms — while compileClimax writes the climax the engine runs.
//   compiled — the commands that open it, the fact that ends it, and the resolution the Director settles the threads
//              by. A player turn that comes before it is ready waits behind a loading screen (waitForClimax). A boss
//              held back for a milestone arrives here, as it opens (facts.ts holds it back, and its milestone begins it).
// A failed compile plays on from the last draft and the story as it was.
import type { ClimaxDraft, CompiledClimax, Dungeon, DungeonStory, FactCondition } from 'shared';
import { getConfig, listCharacters, saveDungeon } from '@/storage.ts';
import { milestoneBoss } from './bossBuild.ts';
import { aiOnFor } from '@/coGm/gate.ts';
import { getFeatureProvider } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { io, campaignRoom } from '@/state.ts';
import { logDebug, logError } from '@/logger.ts';
import { describeFact } from '@/session-processor/director.ts';
import { toToolkit } from '@/session-processor/adaptation.ts';
import { CLEAR_PROSE } from '@/clearProse.ts';
import { inventory, triggerCondition, TRIGGER_COMMANDS } from './story.ts';
import { phaseOf } from './phase.ts';
import { runDirectorCommands } from './toolkit.ts';
import { dungeonEvents } from './events.ts';

/** New facts since the last draft that make it stale. */
export const DRAFT_EVERY = 6;
const KEEP_DRAFTS = 3;
const FACTS_SHOWN = 40;

const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const keyOf = (cid: string, d: Dungeon) => `${cid}:${d.id}`;
const NO_STORY: DungeonStory = { core: '', truths: [], forces: [], assets: [], triggers: [], changes: [] };

/** The boss held back for the climax, said so — the engine brings them in as it opens. */
const bossLine = (d: Dungeon) => { const b = d.pendingSpawns?.find(p => p.statBlock.isBoss); return b ? `\n${b.statBlock.name} is held back for the climax: the game brings them in the moment the lead-up ends — build the climax around their arrival, and never bring them in yourself.\n` : ''; };

/** What the climax calls are shown: the place, its story as it has bent, the threads, and what has happened. */
function storySoFar(d: Dungeon): string {
  const name = (id: string) => d.rooms.find(r => r.id === id)?.name ?? d.entities.find(e => e.id === id)?.name ?? d.pendingSpawns?.find(p => p.statBlock.id === id)?.statBlock.name ?? id;
  const story = d.story;
  const happened = (d.facts ?? []).slice(-FACTS_SHOWN).map(f => `- ${f.account ?? describeFact(f, name)}`);
  return [
    `The dungeon "${d.name}":\n${inventory(d)}`,
    story ? `The story beneath it: ${story.core}\nWho wants what, now: ${story.forces.map(f => `${f.name} — ${f.intent ?? f.acts}`).join(' | ')}\nThings that matter, now: ${story.assets.map(a => `${a.name}${a.holder ? ` (${a.form ? `${a.form}, ` : ''}${a.holder})` : ''}`).join(' | ')}${story.changes.length ? `\nHow it has bent: ${story.changes.map(c => c.summary).join(' | ')}` : ''}` : '',
    `Strands:\n${(d.questlines ?? []).map(t => `- ${t.name}${t.revealed ? ' (why the party came)' : ''} [${t.status}${t.outcome ? `: ${t.outcome}` : ''}]: ${t.premise} True now: ${t.goals.filter(g => g.status === 'met').map(g => g.text).join('; ') || 'nothing yet'}${t.goals.some(g => g.status === 'blocked') ? ` Can never be: ${t.goals.filter(g => g.status === 'blocked').map(g => g.text).join('; ')}` : ''}`).join('\n')}`,
    `What has happened, in order:\n${happened.join('\n') || '- nothing yet'}`,
  ].filter(Boolean).join('\n\n');
}

const WHEN_SHAPE = '{"fact": "item_held|item_gone|creature_dead|npc_left|entity_discovered|room_entered|door_opened|door_closed", "name": "EXACT creature/loot/room/door name", "item": "item_held/item_gone: a word or two naming the item"}';

export function draftPrompt(d: Dungeon): string {
  const last = d.climax?.drafts.at(-1);
  return `You are the story architect of a tabletop dungeon that is being played right now.

${storySoFar(d)}
${bossLine(d)}${last ? `\nThe climax as you last wrote it, before the newest events — keep what still fits, change what play has changed:\n${last.concept}\n` : ''}
YOUR JOB: the CLIMAX and the RESOLUTION as the story now stands. You write them again each time the story moves, so when the climax comes it fits everything the party has done.
- The climax is the biggest hit of this dungeon: where everything the party has done comes together and they face the consequences. It is whatever this story has built to — a fight, a confrontation, a choice, a reckoning with someone — dramatic and short. Build it from what happened: who the party helped, angered, freed or left behind; what they took, broke or learned. Name real things from the dungeon above.
- The lead-up is the moment just before it, told to the table the instant the climax begins. It holds the climax back while building to it, in this story's own terms. 2-4 sentences, present tense. It settles nothing.
- The resolution is how the story is left after the climax: never a checklist ticked off, but the story moved from where it began to somewhere new. It answers the thread the party came for, and may turn that answer into a new question that carries on past this place. It never contradicts the story or what happened.
- "begins" is the one fact that means the story has reached its peak, named from the dungeon above — or leave it out when the game master should judge it.
${CLEAR_PROSE}

Return ONLY JSON: {"concept": "2-4 sentences", "leadUp": "2-4 sentences", "resolution": "1-3 sentences", "begins": ${WHEN_SHAPE}}`;
}

export function checkDraft(d: Dungeon) {
  return (raw: unknown): Omit<ClimaxDraft, 'at' | 'phase'> | string => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const w = r.begins as Parameters<typeof triggerCondition>[1] | undefined;
    const begins = w && Object.keys(w).length ? triggerCondition(d, w) : undefined;
    const gaps = [
      !str(r.concept) && 'Write the "concept".',
      !str(r.leadUp) && 'Write the "leadUp".',
      !str(r.resolution) && 'Write the "resolution".',
      w && Object.keys(w).length && !begins && `"begins" (${JSON.stringify(w)}) names nothing here — use a fact from the list and an EXACT name above, or leave it out.`,
    ].filter(Boolean);
    return gaps.length ? gaps.join(' ') : { concept: str(r.concept), leadUp: str(r.leadUp), resolution: str(r.resolution), ...(begins ? { begins } : {}) };
  };
}

export function compilePrompt(d: Dungeon, draft: ClimaxDraft): string {
  return `You are the story architect of a tabletop dungeon that is being played right now. Its climax has just begun; the table is hearing its lead-up.

${storySoFar(d)}

The climax as written: ${draft.concept}
Its lead-up, being told now: ${draft.leadUp}
The resolution as written: ${draft.resolution}
${bossLine(d)}
YOUR JOB: the climax as the game will run it.
- "opening": the commands that happen the moment the lead-up ends — what arrives, moves, turns, opens or shuts to make the climax real. Only names from the dungeon above. [] if the climax needs nothing moved.
- "ends": the one fact that means the climax is over.
- "resolution": the resolution, final — kept to what can still be true after this climax however it goes.
Short and hard: nothing that drags it out.
${CLEAR_PROSE}

Return ONLY JSON: {"opening": [COMMANDS BELOW], "ends": ${WHEN_SHAPE}, "resolution": "1-3 sentences"}

${TRIGGER_COMMANDS}`;
}

export function checkCompiled(d: Dungeon) {
  return (raw: unknown): CompiledClimax | string => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const cmds = Array.isArray(r.opening) ? r.opening as Parameters<typeof toToolkit>[3] : [];
    const opening = toToolkit(d, d.story ?? NO_STORY, [], cmds);
    const ends: FactCondition | undefined = triggerCondition(d, r.ends as Parameters<typeof triggerCondition>[1]);
    const gaps = [
      cmds.length && !opening.length && `The "opening" commands (${JSON.stringify(cmds)}) name nothing here — use EXACT names above, or [].`,
      !ends && `"ends" (${JSON.stringify(r.ends ?? {})}) names nothing here — use a fact from the list and an EXACT name above.`,
      !str(r.resolution) && 'Write the "resolution".',
    ].filter(Boolean);
    return gaps.length ? gaps.join(' ') : { opening, ...(ends ? { ends } : {}), resolution: str(r.resolution) };
  };
}

const drafting = new Map<string, Promise<void>>();
const compiling = new Map<string, Promise<void>>();
const planner = async () => getFeatureProvider(await getConfig(), 'dungeonGeneration', 'dungeonRunning');
/** A co-GM game with Running the Dungeon off: no climax is written, and the place plays on as it was built. */
const plans = (cid: string) => aiOnFor(cid, 'dungeonGeneration', 'dungeonRunning');

/** Writes the next draft in the background — unless one is being written, or the climax has already begun. */
export function draftClimax(cid: string, d: Dungeon): Promise<void> {
  const key = keyOf(cid, d), phase = phaseOf(d);
  if (!plans(cid)) return Promise.resolve();
  if (drafting.has(key) || !phase || phase === 'entrance' || phase === 'climax' || phase === 'reward') return drafting.get(key) ?? Promise.resolve();
  const factCount = d.facts?.length ?? 0;
  const job = (async () => {
    const got = await focused(`climax draft (${d.name})`, await planner(), () => {}, draftPrompt(d), checkDraft(d));
    if (!got) return;
    const climax = d.climax ??= { drafts: [], draftedAtFact: 0 };
    climax.drafts = [...climax.drafts, { ...got, at: Date.now(), phase }].slice(-KEEP_DRAFTS);
    climax.draftedAtFact = factCount;
    logDebug(`[climax] ${d.name}: draft ${climax.drafts.length} (${phase})`);
    await saveDungeon(cid, d);
  })().catch(err => logError('dungeon/climax:draft', err)).finally(() => drafting.delete(key));
  drafting.set(key, job);
  return job;
}

/** A burst of new facts since the last draft makes it stale. */
export const draftIsStale = (d: Dungeon) => (d.facts?.length ?? 0) - (d.climax?.draftedAtFact ?? 0) >= DRAFT_EVERY;

/** The climax has begun: compiles it (once) and returns the lead-up to tell now — '' when there is no draft yet. */
export function beginClimax(cid: string, d: Dungeon): string {
  void compileClimax(cid, d);
  const draft = d.climax?.drafts.at(-1);
  return draft ? `The climax begins. Tell this now, and hold the climax itself back — it is still building: ${draft.leadUp}` : '';
}

/** Writes the climax the engine runs, once; when it is ready its opening commands run and are told (climax_ready). */
export function compileClimax(cid: string, d: Dungeon): Promise<void> {
  const key = keyOf(cid, d);
  if (compiling.has(key)) return compiling.get(key)!;
  if (d.climax?.compiled || d.climax?.failed) return Promise.resolve();
  const job = (async () => {
    // Nothing drafted yet (the climax came at once): a draft first — the compile is written from it.
    if (plans(cid) && !d.climax?.drafts.length) {
      const got = await focused(`climax draft (${d.name})`, await planner(), () => {}, draftPrompt(d), checkDraft(d));
      if (got) d.climax = { drafts: [{ ...got, at: Date.now(), phase: 'climax' }], draftedAtFact: d.facts?.length ?? 0 };
    }
    const draft = d.climax?.drafts.at(-1);
    const compiled = draft && plans(cid) ? await focused(`climax compile (${d.name})`, await planner(), () => {}, compilePrompt(d, draft), checkCompiled(d)) : null;
    const climax = d.climax ??= { drafts: [], draftedAtFact: 0 };
    if (compiled) climax.compiled = compiled; else climax.failed = true;
    logDebug(`[climax] ${d.name}: ${compiled ? `compiled — ${compiled.opening.length} opening command(s)` : 'compile failed — plays on from the story as it was'}`);
    // The boss held back for the climax arrives as it opens — built for the party first, while the screen is up.
    const boss = d.pendingSpawns?.find(p => p.statBlock.isBoss);
    const opening = [...(boss ? [{ cmd: 'SPAWN' as const, roomId: boss.roomId, held: boss.statBlock.id }] : []), ...compiled?.opening ?? []];
    const lines = opening.length ? await runDirectorCommands(cid, d, opening) : [];
    const arrived = boss && d.entities.find(e => e.statBlock?.id === boss.statBlock.id);
    if (arrived) await milestoneBoss(cid, d, arrived, (await listCharacters(cid)).filter(c => d.positions?.[c.name]));
    await saveDungeon(cid, d);
    dungeonEvents.emit('climax_ready', { cid, dungeon: d, lines });
  })().catch(err => logError('dungeon/climax:compile', err)).finally(() => {
    compiling.delete(key);
    io.to(campaignRoom(cid)).emit('climax:ready');
  });
  compiling.set(key, job);
  return job;
}

/** A player turn in the climax waits for it to be written (the loading screen is up meanwhile) — at once when it is. */
export async function waitForClimax(cid: string, d: Dungeon): Promise<void> {
  if (phaseOf(d) !== 'climax' || d.climax?.compiled || d.climax?.failed) return;
  io.to(campaignRoom(cid)).emit('climax:pending');
  await compileClimax(cid, d);
}
