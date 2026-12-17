import { BOSS_AI_PARTS, type BossAiPart, type EnemyStatBlock } from 'shared';
import { getConfig } from '../storageConfig.ts';
import { withUsageTags } from '../usage.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { theirDamage } from '../dungeon/bossBudget.ts';
import { setbackCommandsFor, writeBossConcept, writeHolds, writeLoot, writePieces, writeStats, type BossMissing } from '../dungeon/bossKit.ts';
import { draftPurchase } from './bossPrice.ts';
import { aiOffMessage, aiOnFor } from './gate.ts';
import { GmRefusal } from './refusal.ts';

// The boss builder's AI helpers (docs/CO-GM.md, chunk 2c): one call fills one part of the GM's boss through the same
// calls the VDM builds its bosses with (dungeon/bossKit.ts), so they improve together. Behind Encounters and Bosses. What
// comes back is the GM's draft with that part added — numbers are only refitted when the GM presses Price.

const MAX_IDEA = 1000;
const NOTHING = 'The AI gave nothing usable. Try again';
const NONE: BossMissing = { actions: 0, setPieces: 0, setbacks: 0, lairActions: 0 };

export interface BossAiAsk { draft?: unknown; part?: unknown; idea?: unknown; index?: unknown }

function ideaOf(idea: unknown): string {
  if (idea === undefined || idea === null || idea === '') return '';
  if (typeof idea !== 'string' || idea.length > MAX_IDEA) throw new GmRefusal(`Describe it in up to ${MAX_IDEA} characters`);
  return idea.trim();
}

/** One part of the draft's boss written by the model: its concept (from the GM's idea), stats, the actions, set pieces,
 * setbacks or lair actions bought and not yet written, a setback's commands from the GM's own words (`index`), its
 * loot, or which part holds what. */
export async function writeBossPart(cid: string, ask: BossAiAsk): Promise<EnemyStatBlock> {
  if (!aiOnFor(cid, 'dungeonGeneration', 'encounters')) throw new GmRefusal(aiOffMessage('encounters'));
  const part = BOSS_AI_PARTS.find(p => p === ask.part) as BossAiPart | undefined;
  if (!part) throw new GmRefusal('Pick a part of the boss to write');
  const idea = ideaOf(ask.idea);
  const { d, build, n, missing } = await draftPurchase(cid, part === 'stats' && ask.draft ? { ...(ask.draft as object), written: undefined } : ask.draft);
  const boss: EnemyStatBlock = { ...d.boss, ...(d.weakness ? { weakness: d.weakness } : {}) };
  const lore = boss.lore ?? boss.appearance ?? boss.name;
  const adapter = getFeatureProvider(await getConfig(), 'dungeonGeneration', 'encounters');
  const quiet = () => {};
  const got = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new GmRefusal(NOTHING); return v; };
  /** Writes `want` of one kind of piece, refusing when every one bought is already written. */
  const pieces = (want: Partial<BossMissing>, room?: string) => {
    if (!Object.values(want).some(v => (v ?? 0) > 0)) throw new GmRefusal('Every one bought is written: buy another first');
    return writePieces(boss, lore, n, { ...NONE, ...want }, adapter, quiet, room);
  };

  return withUsageTags({ campaign: cid }, async (): Promise<EnemyStatBlock> => {
    switch (part) {
      case 'concept': return writeBossConcept(boss, idea, adapter);
      case 'stats': return { ...boss, ...got(await writeStats(boss, lore, n, theirDamage(build.party), adapter, quiet)) };
      case 'loot': return { ...boss, loot: got(await writeLoot(boss, lore, adapter, quiet)) };
      case 'parts': {
        const { holds, parts } = await writeHolds(boss, boss.parts ?? [], boss.battlefieldActions ?? [], adapter, quiet);
        got(holds);
        return { ...boss, parts };
      }
      case 'actions': return { ...boss, actions: [...boss.actions ?? [], ...got((await pieces({ actions: missing.actions })).actions)] };
      case 'setpieces': return { ...boss, battlefieldActions: [...boss.battlefieldActions ?? [], ...got((await pieces({ setPieces: missing.setPieces })).pieces)] };
      case 'lair': {
        if (!idea) throw new GmRefusal('Describe its lair first: what is in the room it fights in');
        return { ...boss, lairActions: [...boss.lairActions ?? [], ...got((await pieces({ lairActions: missing.lairActions }, idea)).lair)] };
      }
      case 'setbacks': return typeof ask.index === 'number' ? commandsFor(boss, ask.index) : moreSetbacks(boss, await pieces({ setbacks: missing.setbacks }));
    }
  });

  /** The GM's own setback (its name, line and idea) turned into the game's commands. */
  async function commandsFor(b: EnemyStatBlock, i: number): Promise<EnemyStatBlock> {
    const s = b.setbacks?.[i];
    if (!s) throw new GmRefusal('No such setback');
    if (!s.name?.trim() || !s.idea?.trim()) throw new GmRefusal('Give the setback a name and say what changes first');
    const commands = got(await setbackCommandsFor(b, s, i, adapter, quiet));
    return { ...b, setbacks: b.setbacks!.map((x, j) => (j === i ? { ...x, commands } : x)) };
  }
}

/** New setbacks beside the GM's own; their movesets only line up when every setback before has its own. */
function moreSetbacks(b: EnemyStatBlock, got: Awaited<ReturnType<typeof writePieces>>): EnemyStatBlock {
  if (!got.turns?.setbacks.length) throw new GmRefusal(NOTHING);
  const lined = (b.movesets?.length ?? 0) === (b.setbacks?.length ?? 0);
  return {
    ...b,
    setbacks: [...b.setbacks ?? [], ...got.turns.setbacks],
    ...(lined && got.turns.movesets ? { movesets: [...b.movesets ?? [], ...got.turns.movesets] } : {}),
  };
}
