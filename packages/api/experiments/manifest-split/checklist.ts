// The dungeon quality checklist — 50 true/false questions a good generated dungeon answers "true" to, calibrated on the
// saved Castle Black (the bar) and written to hold for any place, genre or party (never naming a test case). The engine
// answers what it can count; a local-model judge reads the rest, one question per call.
//   npx tsx experiments/manifest-split/checklist.ts   (from packages/api) — scores the saved Castle Black
import type { Dungeon, DungeonEntity, DungeonRoom } from 'shared';
import { repeatedPhrases } from '@/dungeon/manifestStages.ts';

export type Judge = (prompt: string) => Promise<string>;
export interface Answer { n: number; question: string; pass: boolean; why?: string }

const inRoom = (r: DungeonRoom, e: { x: number; y: number }) => e.x >= r.x && e.x < r.x + r.width && e.y >= r.y && e.y < r.y + r.height;
/** Each room with what stands in it — held creatures in the room they wait in. */
function rooms(d: Dungeon) {
  return d.rooms.map(r => {
    const here = d.entities.filter(e => inRoom(r, e));
    return {
      room: r, passage: !!(r.isStairwell || (r as { isHallway?: boolean }).isHallway),
      creatures: [...here.filter(e => e.type === 'creature'), ...(d.pendingSpawns ?? []).filter(p => p.roomId === r.id).map(p => ({ name: p.statBlock.name, statBlock: p.statBlock, held: true }))] as (Partial<DungeonEntity> & { held?: boolean })[],
      loot: here.filter(e => e.type === 'loot'), traps: here.filter(e => e.type === 'trap'),
    };
  });
}
const entrance = (d: Dungeon) => d.rooms.find(r => (r as { role?: string }).role === 'entrance') ?? d.rooms[0];
/** Rooms reachable from the entrance by connectsTo and stairs, opening a locked door only once its key's room is reached. */
function reachedWithKeys(d: Dungeon): Set<string> {
  const byId = new Map(d.rooms.map(r => [r.id, r]));
  const near = new Map(d.rooms.map(r => [r.id, new Set<string>()]));
  const byName = new Map(d.rooms.map(r => [r.name, r.id]));
  for (const r of d.rooms) for (const n of r.connectsTo ?? []) { const id = byName.get(n) ?? (byId.has(n) ? n : undefined); if (id) { near.get(r.id)!.add(id); near.get(id)!.add(r.id); } }
  const stairs = d.entities.filter(e => e.type === 'stairs');
  for (const s of stairs) { const a = d.rooms.find(r => inRoom(r, s)); const b = stairs.find(o => o.id === s.linkTo); const rb = b && d.rooms.find(r => inRoom(r, b)); if (a && rb) { near.get(a.id)!.add(rb.id); near.get(rb.id)!.add(a.id); } }
  // A locked door blocks the pair of rooms it sits between.
  const touching = (e: DungeonEntity) => d.rooms.filter(r => e.x >= r.x - 1 && e.x <= r.x + r.width && e.y >= r.y - 1 && e.y <= r.y + r.height).map(r => r.id);
  const locks = d.entities.filter(e => e.type === 'door' && e.doorState === 'locked').map(e => ({ rooms: touching(e), key: d.entities.find(k => k.id === e.requiresKeyId) }));
  const keyRoom = (k?: DungeonEntity) => k && d.rooms.find(r => inRoom(r, k))?.id;
  const start = entrance(d);
  const seen = new Set(start ? [start.id] : []);
  for (let grew = true; grew;) {
    grew = false;
    for (const id of [...seen]) for (const n of near.get(id) ?? []) {
      if (seen.has(n)) continue;
      const lock = locks.find(l => l.rooms.includes(id) && l.rooms.includes(n));
      if (lock && !seen.has(keyRoom(lock.key) ?? '')) continue;
      seen.add(n); grew = true;
    }
  }
  return seen;
}
/** What a judge question is shown: the room text alone, the loot alone, the story alone, or all of it. A 20b judge shown
 * everything read a room's creature list as its description (Castle Black calibration, 2026-10-23). */
type Sees = 'prose' | 'loot' | 'story' | 'entrance' | 'all';
export function dungeonText(d: Dungeon, sees: Sees = 'all'): string {
  const prose = sees === 'prose' || sees === 'all' || sees === 'entrance', story = sees === 'story' || sees === 'all';
  const door = entrance(d);
  const gate = new Set(door ? [door.name, ...door.connectsTo ?? [], ...d.rooms.filter(r => r.connectsTo?.includes(door.name)).map(r => r.name)] : []);
  const shown = rooms(d).filter(x => sees !== 'entrance' || gate.has(x.room.name));
  return [
    `Dungeon: ${d.name}`,
    ...(sees === 'loot' ? rooms(d).flatMap(x => x.loot.map(l => `In ${x.room.name}, the container "${l.name}" holds: ${(l.contents ?? []).join('; ')}`)) : []),
    ...(prose ? shown.map(x => `ROOM ${x.room.name}${x.room.id === entrance(d)?.id ? ' (entrance)' : ''}\n  read-aloud description: ${x.room.description ?? '(none)'}\n  visible details: ${(x.room.dressing ?? []).join(' | ')}\n  found by searching: ${(x.room.hiddenDressing ?? []).map(h => h.text).join(' | ')}${sees === 'all' || sees === 'entrance' ? `\n  (game data, not text the players read) creatures: ${x.creatures.map(c => `${c.name}${c.statBlock?.isBoss ? ' (boss)' : ''}${c.held ? ' (arrives later)' : ''}${c.statBlock?.meets === 'talks' ? ' (talks first)' : ''}`).join(', ') || 'none'}; traps: ${x.traps.map(t => t.name).join(' | ') || 'none'}; loot: ${x.loot.map(l => `${l.name} holding ${(l.contents ?? []).join('; ')}`).join(' | ') || 'none'}` : ''}`) : []),
    ...(story ? [
    ...(d.threads ?? []).map(t => `THREAD ${t.name}${t.revealed ? ' (the party knows it)' : ' (hidden)'}: ${t.premise} Stakes: ${t.stakes}\n  milestones: ${t.milestones.map(m => m.description).join(' | ')}\n  leads: ${(t.leads ?? []).map(l => l.note).join(' | ')}${t.opening ? `\n  opening quest: ${t.opening.name} — ${t.opening.description}` : ''}`),
    d.story ? `STORY core: ${d.story.core}\n  truths: ${d.story.truths.map(t => `${t.statement}${t.known ? '' : ' (hidden)'}`).join(' | ')}\n  triggers: ${d.story.triggers.map(t => `${t.note}${t.setback ? ' (setback)' : ''}`).join(' | ')}` : 'STORY: none'] : []),
  ].join('\n');
}

type Check = { q: string; engine?: (d: Dungeon) => boolean | [boolean, string]; sees?: Sees };
// The engine's questions, then the judge's (no engine). Numbers are positions in this list.
export const CHECKS: Check[] = [
  // The floor plan
  // The entrance is never given one: the narrator writes the arrival (generator.ts / buildingLayout.ts).
  { q: 'Every room but the entrance (narrated on arrival) has a read-aloud description.', engine: d => { const e = entrance(d); const bare = d.rooms.filter(r => r !== e && !r.description?.trim()); return [!bare.length, bare.map(r => r.name).join(', ')]; } },
  { q: 'Every room that is not a passage has at least two always-visible details.', engine: d => rooms(d).every(x => x.passage || (x.room.dressing?.length ?? 0) >= 2) },
  { q: 'At least a third of the rooms hide a detail a search can find.', engine: d => d.rooms.filter(r => r.hiddenDressing?.length).length >= d.rooms.length / 3 },
  { q: 'Every room can be reached from the entrance (locked doors opened by keys found on the way).', engine: d => { const s = reachedWithKeys(d); const cut = d.rooms.filter(r => !s.has(r.id)); return [!cut.length, cut.map(r => r.name).join(', ')]; } },
  { q: 'The dungeon has a marked entrance.', engine: d => d.rooms.some(r => (r as { role?: string }).role === 'entrance') },
  { q: 'There is at least one locked door, and every locked door has a key placed somewhere.', engine: d => { const l = d.entities.filter(e => e.type === 'door' && e.doorState === 'locked'); return l.length > 0 && l.every(e => d.entities.some(k => k.id === e.requiresKeyId)); } },
  { q: 'The floors use at least three different materials.', engine: d => new Set(d.rooms.map(r => r.material).filter(Boolean)).size >= 3 },
  { q: 'No two rooms share a name.', engine: d => new Set(d.rooms.map(r => r.name)).size === d.rooms.length },
  // Fights and the people in it
  { q: 'At least 40% of rooms hold no creature — the place has quiet stretches.', engine: d => rooms(d).filter(x => !x.creatures.length).length >= d.rooms.length * 0.4 },
  { q: 'No room holds more than six creatures.', engine: d => rooms(d).every(x => x.creatures.length <= 6) },
  // A climax needs no boss (Max, 2026-10-30) — a confrontation or a reckoning will do — but never two.
  { q: 'The dungeon has at most one boss.', engine: d => rooms(d).flatMap(x => x.creatures).filter(c => c.statBlock?.isBoss).length <= 1 },
  { q: 'The boss, if there is one, is not waiting in the entrance or a room beside it (unless it arrives later).', engine: d => { const e = entrance(d); const x = rooms(d).find(r => r.creatures.some(c => c.statBlock?.isBoss)); if (!e) return false; if (!x) return true; if (x.creatures.find(c => c.statBlock?.isBoss)?.held) return true; const nearIds = new Set([e.name, ...(e.connectsTo ?? []), ...d.rooms.filter(r => r.connectsTo?.includes(e.name)).map(r => r.name)]); return [!nearIds.has(x.room.name), x.room.name]; } },
  { q: 'At least one creature can be talked to first or is on the party\'s side.', engine: d => rooms(d).flatMap(x => x.creatures).some(c => c.statBlock?.meets === 'talks' || c.statBlock?.side === 'party') },
  { q: 'The creatures fight for at most four distinct sides.', engine: d => new Set(rooms(d).flatMap(x => x.creatures).map(c => c.statBlock?.side)).size <= 4 },
  { q: 'Every creature has a physical appearance written.', engine: d => rooms(d).flatMap(x => x.creatures).every(c => !!c.statBlock?.appearance?.trim()) },
  { q: 'The story can bring in or move a creature by itself (a trigger that spawns or moves someone).', engine: d => !!d.story?.triggers.some(t => t.then.some(c => c.cmd === 'SPAWN' || c.cmd === 'MOVE')) },
  // Things to find
  { q: 'At least a quarter of the rooms hold loot.', engine: d => rooms(d).filter(x => x.loot.length).length >= d.rooms.length / 4 },
  { q: 'There are coins to be found somewhere.', engine: d => d.entities.some(e => e.type === 'loot' && (e.contents ?? []).some(c => /\b(coins?|gold|silver|copper|platinum|electrum)\b|\b\d+\s*(pp|gp|ep|sp|cp)\b/i.test(c))) },
  { q: 'There is at least one trap.', engine: d => d.entities.some(e => e.type === 'trap') },
  { q: 'At least half the traps are obstacles (seal) rather than damage.', engine: d => { const t = d.entities.filter(e => e.type === 'trap'); return t.length > 0 && t.filter(e => e.trap?.kind === 'seal').length >= t.length / 2; } },
  { q: 'Every loot entry says what is inside it.', engine: d => d.entities.filter(e => e.type === 'loot').every(e => (e.contents ?? []).length > 0) },
  // The story
  { q: 'The dungeon has at least three threads.', engine: d => (d.threads?.length ?? 0) >= 3 },
  { q: 'Exactly one thread is known to the party at the start.', engine: d => (d.threads ?? []).filter(t => t.revealed).length === 1 },
  { q: 'Every hidden thread has at least one lead that tells of it.', engine: d => (d.threads ?? []).filter(t => !t.revealed).every(t => (t.leads?.length ?? 0) > 0) },
  { q: 'At least 70% of milestones are marked met by the game itself (have a condition).', engine: d => { const m = (d.threads ?? []).flatMap(t => t.milestones); return [m.length > 0 && m.filter(x => x.condition).length >= m.length * 0.7, `${m.filter(x => x.condition).length}/${m.length}`]; } },
  { q: 'The story beneath it has a core and at least four truths.', engine: d => !!d.story?.core && (d.story.truths.length >= 4) },
  { q: 'The story has a setback trigger.', engine: d => !!d.story?.triggers.some(t => t.setback) },
  { q: 'At least one truth starts hidden from the party.', engine: d => !!d.story?.truths.some(t => !t.known) },
  { q: 'At least two threads rest on a shared truth, so they touch.', engine: d => { const t = (d.threads ?? []).map(x => new Set(x.truths ?? [])); return t.some((a, i) => t.some((b, j) => j > i && [...a].some(x => b.has(x)))); } },
  // Repetition
  { q: 'No always-visible detail is repeated word for word across rooms.', engine: d => { const all = d.rooms.flatMap(r => (r.dressing ?? []).map(x => x.toLowerCase().trim())); return new Set(all).size === all.length; } },
  { q: 'No four-word phrase recurs in the text of three or more rooms.', engine: d => { const r = [...repeatedPhrases(d.rooms.map(x => [x.description ?? '', ...(x.dressing ?? []), ...(x.hiddenDressing ?? []).map(h => h.text)])).keys()]; return [!r.length, r.slice(0, 5).join(' / ')]; } },
  { q: 'No detail is written as "label: detail".', engine: d => !d.rooms.some(r => (r.dressing ?? []).some(x => /^[a-z ]{2,20}:\s/i.test(x))) },
  // The judge's
  { q: 'Each room\'s description is specific to that room: none could be moved onto another room of this dungeon unchanged.', sees: 'prose' },
  { q: 'No read-aloud description names a creature or person standing in the room now, or says what they are doing (traces of the past are fine).', sees: 'prose' },
  { q: 'Room names are names a real place would use (Chapel, Kitchen, Cell A, the owner\'s Study), never poetic ones like "Vault of Weeping Shadows".', sees: 'prose' },
  { q: 'At least five rooms have a striking image a player would remember a month later.', sees: 'prose' },
  { q: 'Most rooms show the place\'s past through objects and traces, rather than by explaining history.', sees: 'prose' },
  { q: 'The rooms together read as one coherent place of a single, believable kind.', sees: 'prose' },
  { q: 'The creatures fit the setting and the story.' },
  { q: 'The thread the party knows about gives them a clear goal they can act on at once.', sees: 'story' },
  { q: 'Every thread\'s stakes say what becomes of the world if it is left unresolved.', sees: 'story' },
  { q: 'The threads are tangled: what the party does in one changes another.', sees: 'story' },
  { q: 'The main threat\'s presence is felt in rooms before the party meets it.' },
  { q: 'The way in — the entrance and the rooms just past it — is guarded or challenging in some way (a creature, an obstacle, a hidden or hazardous entrance).', sees: 'entrance' },
  { q: 'There is at least one challenge that fighting cannot solve — someone to talk round, a puzzle, a trail of clues.' },
  { q: 'There is a trick or setback: something that reverses the party\'s progress or turns a win sour.' },
  { q: 'The final confrontation offers more than a straight fight — terrain, words exchanged, a weakness to find or a choice.' },
  { q: 'Finishing pays off: a reward, a revelation or a turn worth reaching the end for.' },
  { q: 'Loot contents name concrete things you could hold, never just "treasure" or "valuables", and never only the container.', sees: 'loot' },
  { q: 'Leads read as things the party learns and point them somewhere, rather than describing an object.', sees: 'story' },
];

/** Every question answered: the engine's at once, the judge's by a majority of VOTES calls each (in parallel) — one 20b
 * call flipped between runs on the same dungeon. */
const VOTES = Number(process.env.VOTES ?? 3);
export async function score(d: Dungeon, judge: Judge): Promise<Answer[]> {
  return Promise.all(CHECKS.map(async (c, i): Promise<Answer> => {
    if (c.engine) { const r = c.engine(d); const [pass, why] = Array.isArray(r) ? r : [r, undefined]; return { n: i + 1, question: c.q, pass, ...(why ? { why } : {}) }; }
    const ask = (): Promise<{ pass: boolean; why: string }> => judge(`You are reviewing the design of a tabletop dungeon. Answer ONE true/false question about it, strictly: true only when it clearly holds across the dungeon, false when it fails anywhere it matters.

${dungeonText(d, c.sees)}

QUESTION: ${c.q}

Return ONLY JSON, the evidence first: {"why": "one sentence naming the evidence", "answer": true or false}`).then(reply => {
      try { const j = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)) as { answer?: unknown; why?: unknown }; return { pass: j.answer === true, why: String(j.why ?? '') }; }
      catch { return { pass: false, why: `judge reply unreadable: ${reply.slice(0, 120)}` }; }
    });
    const votes = await Promise.all(Array.from({ length: VOTES }, ask));
    const pass = votes.filter(v => v.pass).length * 2 > votes.length;
    return { n: i + 1, question: c.q, pass, why: `${votes.filter(v => v.pass).length}/${votes.length} — ${votes.find(v => v.pass === pass)?.why ?? ''}` };
  }));
}

export const report = (label: string, a: Answer[]) => `${label}: ${a.filter(x => x.pass).length}/${a.length}\n${a.filter(x => !x.pass).map(x => `  ✗ ${x.n}. ${x.question}${x.why ? ` — ${x.why}` : ''}`).join('\n')}`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync } = await import('fs');
  const { localJudge } = await import('./local.ts');
  const cb = 'storage/saved-adventures/castle-black';
  const gen = JSON.parse(readFileSync(`${cb}/crawlgen.json`, 'utf8')) as { dungeonId: string };
  const d = JSON.parse(readFileSync(`${cb}/dungeons/${gen.dungeonId}.json`, 'utf8')) as Dungeon;
  console.log(report('Castle Black (saved)', await score(d, localJudge)));
  process.exit(0);
}
