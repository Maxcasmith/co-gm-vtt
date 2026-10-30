// The dungeon's puzzle in play (Max, 2026-10-29) — the engine decides, the narrator tells. Written at generation
// (puzzleStage.ts) into Dungeon.puzzle; here it's answered, hinted, revealed by a party vote, or got past another way
// (the Director's PUZZLE_BYPASS: an alternative or a silver bullet, both allowed and logged, so the next
// puzzle in this campaign is set against it).
import { randomUUID } from 'node:crypto';
import type { Dungeon, DungeonPuzzle, PuzzleLayer, PuzzleSolve } from 'shared';
import type { ChatAudience } from '../partyGroups.ts';
import { postChat } from '../partyGroups.ts';
import { listCharacters, saveDungeon, updateCharacter } from '../storage.ts';
import { io, playerSocketIds } from '../state.ts';
import { rollDice } from '../combat/dice.ts';
import { killOutsideFight } from '../combat/runtime/deathSaves.ts';
import { openPoll, openPollOf } from '../polls.ts';
import { applyEffects } from '../effects.ts';
import { broadcastDungeon, roomAt } from './index.ts';
import { recordFact, sameItem } from './facts.ts';
import { teleportPlayer } from './runtime.ts';
import { findFreeCell, occupiedCells } from './placer.ts';
import type { BypassChecks } from 'shared';
import { bypassKind, logBypass, SILVER_BULLETS_ON } from './puzzleBypass.ts';
import { isRight, optionOf } from './puzzleAnswer.ts';
export { isRight } from './puzzleAnswer.ts';
import { logDebug } from '../logger.ts';

/** The puzzles still standing. Several stand at once, each in its own room (puzzlePlace.ts). A use-key one counts as
 * solved once its lock is open, however it was opened (its key, a pick, force — a gate's alternatives). Mutates the
 * puzzle to match. */
export function unsolved(d: Dungeon): PuzzleLayer[] {
  for (const l of d.puzzle?.layers ?? []) {
    if (l.solved || l.shape !== 'use-key') continue;
    const lock = d.entities.find(e => e.id === l.lockId);
    if (lock && (lock.type === 'door' ? lock.doorState === 'open' : !lock.locked)) l.solved = { how: 'answer', by: '' };
  }
  return (d.puzzle?.layers ?? []).filter(l => !l.solved);
}

const roomOfLayer = (d: Dungeon, l: PuzzleLayer) => { const lock = d.entities.find(e => e.id === l.lockId); return lock ? roomAt(d, lock.x, lock.y) : undefined; };

/** The puzzle in the room the speaker stands in, unsolved — undefined anywhere else. */
export function puzzleBy(d: Dungeon | undefined, speaker: string): { puzzle: DungeonPuzzle; layer: PuzzleLayer } | undefined {
  const pos = d?.positions?.[speaker];
  const here = d && pos ? roomAt(d, pos.gx, pos.gy) : undefined;
  const layer = here && unsolved(d!).find(l => roomOfLayer(d!, l)?.id === here.id);
  return layer ? { puzzle: d!.puzzle!, layer } : undefined;
}

/** Solving a layer does what it says: a lock opens, something is found, given, or the solver is carried through. */
async function solveLayer(cid: string, d: Dungeon, layer: PuzzleLayer, solve: PuzzleSolve, audience: ChatAudience): Promise<string> {
  layer.solved = solve;
  const by = solve.by;
  const e = layer.effect;
  let line = '';
  if (e.kind === 'open' || e.kind === 'reveal') {
    const t = d.entities.find(x => x.id === e.targetId);
    if (t?.type === 'door') { t.doorState = 'open'; await recordFact(cid, d, { kind: 'door_state', doorId: t.id, state: 'open' }); line = `${t.name} opens`; }
    else if (t) { t.locked = false; if (!t.discovered) { t.discovered = true; await recordFact(cid, d, { kind: 'entity_discovered', entityId: t.id }); } line = e.kind === 'reveal' ? `${t.name} is revealed` : `${t.name} comes open`; }
  } else if (e.kind === 'give' && by) {
    await applyEffects(cid, [{ type: 'inventory_add', player: by, items: [{ id: randomUUID(), type: 'item', name: e.item, description: '', quantity: 1 } as never] }], audience);
    line = `${by} gains ${e.item}`;
  } else if (e.kind === 'transport' && by) {
    const room = roomAt(d, e.to.gx, e.to.gy);
    const cell = room ? findFreeCell(room, e.to.gx, e.to.gy, occupiedCells(d), d.cells) : null;
    await teleportPlayer(cid, d, by, cell ? { gx: cell.x, gy: cell.y } : e.to);
    line = `${by} is carried through to ${room?.name ?? 'the far side'}`;
  }
  await saveDungeon(cid, d);
  broadcastDungeon(cid, d);
  const left = unsolved(d).length;
  logDebug(`[puzzle] ${d.puzzle!.title}: ${layer.id} solved (${solve.how}${by ? ` by ${by}` : ''})`);
  return `${line || 'the puzzle gives way'}${left ? '' : ` — the last of ${d.puzzle!.title}: ${d.puzzle!.guards ?? 'what it guarded'} is theirs to take`}`;
}

/** A wrong answer costs what the puzzle said it would. Lethal kills — its danger was telegraphed in the room. */
async function wrong(cid: string, layer: PuzzleLayer, speaker: string): Promise<string> {
  const char = (await listCharacters(cid)).find(c => c.name === speaker);
  if (!char || layer.stakes === 'none') return `the answer is wrong: ${layer.penalty || 'nothing happens'}`;
  if (layer.stakes === 'lethal') {
    await killOutsideFight(cid, char.id, layer.penalty || 'a wrong answer');
    return `the answer is wrong, and deadly: ${layer.penalty}. ${speaker} dies`;
  }
  // Harmful: hurts, never kills (as the Director's DAMAGE).
  const amount = rollDice('2d6');
  const hp = Math.max(1, (char.currentHp ?? char.maxHp ?? 1) - amount);
  await updateCharacter(cid, char.id, c => ({ ...c, currentHp: hp }));
  const sid = playerSocketIds.get(char.id);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: char.id });
  return `the answer is wrong: ${layer.penalty} (${speaker} takes ${amount} damage, now ${hp} HP)`;
}

/** The classifier's `answer`: right or wrong, the game settles it. An option the speaker carries and names (a thing
 * they drink, set down or use) is used up. Returns the line for the narrator's game results. */
export async function answerPuzzle(cid: string, d: Dungeon, speaker: string, given: string[], audience: ChatAudience): Promise<string> {
  const at = puzzleBy(d, speaker);
  if (!at) return `${speaker}'s answer meets no puzzle here`;
  const { layer } = at;
  if (layer.shape === 'use-key') return `${speaker} tries an answer, but this one wants its key — nothing changes`;
  const char = (await listCharacters(cid)).find(c => c.name === speaker);
  // Setting a thing in place takes having it: the object another puzzle gave up, or one set out here.
  const placing = layer.shape === 'place-item' ? optionOf(layer, given[0] ?? '') : undefined;
  if (layer.shape === 'place-item' && !(placing && char?.inventory?.some(i => sameItem(i.name, placing)))) return `${speaker} has nothing like that to set in place — it must be in hand first`;
  for (const g of given) {
    const option = optionOf(layer, g);
    const held = option && char?.inventory?.find(i => sameItem(i.name, option));
    if (held) await applyEffects(cid, [{ type: 'item_remove', holder: speaker, itemName: held.name, quantity: 1 }], audience);
  }
  if (isRight(layer, given)) return `${speaker} answers right — ${await solveLayer(cid, d, layer, { how: 'answer', by: speaker }, audience)}`;
  return `${speaker}: ${await wrong(cid, layer, speaker)}`;
}

/** The classifier's `hint`: the next hint, each more direct than the last. */
/** The next rung of the hint ladder for the puzzle beside `speaker` — asked for, or (`how`) handed to them by the story
 * (the Director's HINT). */
export async function hintPuzzle(cid: string, d: Dungeon, speaker: string, how?: string): Promise<string> {
  const at = puzzleBy(d, speaker);
  if (!at) return `${speaker} asks for a hint, but no puzzle is here`;
  const { layer } = at;
  layer.hintsGiven = Math.min(layer.hints.length, layer.hintsGiven + 1);
  await saveDungeon(cid, d);
  return `${how ? `${speaker} gets a hint: ${how}` : `${speaker} asked for a hint.`} Give this one, in the game master's voice, and no more: "${layer.hints[layer.hintsGiven - 1] ?? layer.hints.at(-1)}"`;
}

/** The classifier's `reveal`: the party votes (a majority of who's online). Yes: the answer is told — nothing solved,
 * nothing lost; they still have to act on it. Runs in the background — the turn doesn't wait on the vote. */
export function revealVote(cid: string, d: Dungeon, speaker: string, audience: ChatAudience): string {
  const at = puzzleBy(d, speaker);
  if (!at) return `${speaker} asks for the answer, but no puzzle is here`;
  if (openPollOf(cid, 'puzzle-answer')) return 'a vote on being told the answer is already open';
  const { puzzle, layer } = at;
  void openPoll(cid, { kind: 'puzzle-answer', question: `${speaker} wants to be told the answer to ${puzzle.title}. Tell the party?`, options: ['Yes', 'No'], rule: 'majority' })
    .then(async r => {
      if (r.winner !== 'Yes') { await postChat(cid, { text: `The party chose not to be told the answer${r.outcome === 'cancelled' ? ' (no majority)' : ''}.`, senderName: 'System', timestamp: Date.now() }, audience); return; }
      if (!puzzle.revealed.includes(layer.id)) puzzle.revealed.push(layer.id);
      await saveDungeon(cid, d);
      const said = layer.shape === 'match' ? layer.answer.join(', ') : layer.answer.join(layer.shape === 'order' ? ', then ' : ' ');
      await postChat(cid, { text: `The party voted to be told: the answer is ${said}.`, senderName: 'System', timestamp: Date.now() }, audience);
    });
  return `${speaker} asked to be told the answer — the party is voting on it now. Tell nothing of the answer yourself`;
}

/** The Director's PUZZLE_BYPASS: a reasonable way past the game didn't plan for — it works. Labelling and logging it as
 * a silver bullet or alternative is orphaned for the trial (SILVER_BULLETS_ON, puzzleBypass.ts). */
export async function bypassPuzzle(cid: string, d: Dungeon, layerId: string, checks: BypassChecks, how: string, by: string, audience: ChatAudience): Promise<string | null> {
  const layer = d.puzzle?.layers.find(l => l.id === layerId && !l.solved);
  if (!layer) return null;
  const kind = SILVER_BULLETS_ON ? bypassKind(checks) : 'alternative';
  if (SILVER_BULLETS_ON) await logBypass(cid, { kind, layer: `${layer.role} layer (${layer.shape}) of "${d.puzzle!.title}"`, how, by, checks, at: new Date().toISOString() });
  return `${by} got past the puzzle another way (${how}) — ${await solveLayer(cid, d, layer, { how: kind, by, account: how }, audience)}`;
}

/** What the narrator is told while the speaker stands at the puzzle (session-processor prompts, last — live state). */
export function puzzleBlock(d: Dungeon | undefined, speaker: string): string {
  const at = d && puzzleBy(d, speaker);
  if (!at) return '';
  const { puzzle, layer } = at;
  const hints = layer.hints.slice(0, layer.hintsGiven);
  return `\nThe puzzle here (DM eyes only) — part of "${puzzle.title}", made by ${puzzle.builder}${puzzle.why ? ` (${puzzle.why})` : ''}, guarding ${puzzle.guards ?? 'something the story needs'}:
- What they see: ${layer.spotlight}${layer.telegraph ? `\n- Its danger, which you show plainly whenever they look: ${layer.telegraph}` : ''}
- Clear before clever: say what the mechanism seems to want whenever they look at it.${hints.length ? `\n- Hints the party already has: ${hints.join(' / ')}` : ''}
- Never say or hint the answer beyond those, never decide it's solved or failed — the game does, and tells you in the game results.${puzzle.revealed.includes(layer.id) ? `\n- The party voted to be told the answer: ${layer.answer.join(', ')}.` : ''}
`;
}

/** What the Director sees of the puzzle: every layer, solved or not, with how. */
export function puzzleLines(d: Dungeon): string {
  const p = d.puzzle;
  if (!p) return '';
  unsolved(d);
  return `\nTHE PUZZLE "${p.title}" (by ${p.builder}${p.why ? ` — ${p.why}` : ''}), guarding ${p.guards ?? 'something the story needs'} — the game settles answers; you judge only a way past it the game didn't plan for (PUZZLE_BYPASS):\n${p.layers.map(l => `- ${l.id} in ${roomOfLayer(d, l)?.name ?? '?'} [${l.role}, ${l.shape}${l.stakes !== 'none' ? `, ${l.stakes}` : ''}]: ${l.spotlight}${l.solved ? ` — SOLVED (${l.solved.how}${l.solved.by ? ` by ${l.solved.by}` : ''})` : ''}`).join('\n')}`;
}
