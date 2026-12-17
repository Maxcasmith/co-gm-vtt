import { randomUUID } from 'node:crypto';
import { GM_DIFFICULTIES, type EnemyStatBlock, type GmEncounter, type GmUnit, type GmUnitRole, type GmUnitUpgrades, type RosterVariant } from 'shared';
import { getConfig, getWorldMeta } from '../storage.ts';
import { withUsageTags } from '../usage.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { focused } from '../utils/llmJson.ts';
import { CLEAR_PROSE } from '../clearProse.ts';
import { armRoster, checkRoster, templatesFor, variantsFormat } from '../dungeon/rosterStage.ts';
import { buy, measureParty, poolFor } from '../dungeon/bossBudget.ts';
import { buyEncounter, DIFFICULTY, roomTarget, type Option } from '../dungeon/encounterBudget.ts';
import { fillPurse, MAX_UNITS } from './encounterPrice.ts';
import { partyFor } from './bossPrice.ts';
import { writeBossPart } from './bossAi.ts';
import { aiOffMessage, aiOnFor } from './gate.ts';
import { GmRefusal } from './refusal.ts';

// Encounter Design's AI buttons (docs/CO-GM.md): a whole fight, or one creature, written through the calls a full-AI
// dungeon's roster is written with (dungeon/rosterStage.ts) and bought with its shop — so a GM's generated fight is
// built the way the VDM's are, and both improve together. A boss is the boss builder's parts, every one in a row.
// Behind Encounters and Bosses.

const MAX_IDEA = 1000;
const NOTHING = 'The AI gave nothing usable. Try again';
const SIDE = 'who it fights for — a short name; kinds that fight together in this fight share the EXACT same one';
/** Every part of a boss the AI writes in a row: lair actions need its room, which only the GM knows. */
const BOSS_PARTS = ['concept', 'stats', 'actions', 'setpieces', 'setbacks', 'loot'] as const;
const NONE: GmUnitUpgrades = { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 };
const quiet = () => {};

export interface EncounterAiAsk { encounter?: unknown; unit?: unknown; idea?: unknown }

function ideaOf(idea: unknown): string {
  if (idea === undefined || idea === null || idea === '') return '';
  if (typeof idea !== 'string' || idea.length > MAX_IDEA) throw new GmRefusal(`Describe it in up to ${MAX_IDEA} characters`);
  return idea.trim();
}

/** As much of the encounter as the AI needs: its difficulty and who it's for (it may have no name or creatures yet). */
function shapeOf(raw: unknown): GmEncounter {
  const e = raw as GmEncounter;
  if (!e || typeof e !== 'object' || !GM_DIFFICULTIES.includes(e.difficulty) || !e.party || !Array.isArray(e.units)) throw new GmRefusal('No encounter sent');
  return e;
}

function fightPrompt(level: number, idea: string, job: string, rule: string, others: GmUnit[]): string {
  const there = others.length ? `\nAlready in this fight:\n${others.map(u => `- ${u.base.name}: ${u.base.appearance ?? ''}`).join('\n')}\n` : '';
  return `You are helping a Game Master build one fight for a party of level ${level} D&D 2024 characters.
${CLEAR_PROSE}
${idea ? `The Game Master's idea for it: "${idea}"` : 'The Game Master left the idea to you: a fight that would fit an ordinary adventure.'}
${there}
YOUR JOB: ${job}

${variantsFormat(SIDE)}

${rule}`;
}

/** A roster kind in one of its roles, as a unit: its block, its kit's attacks and actions, the ladder it bought. */
function unitOf(v: RosterVariant, role: GmUnitRole, count: number, upgrades: GmUnitUpgrades): GmUnit {
  const kit = v.kits[role];
  const base: EnemyStatBlock = {
    ...v.block, id: randomUUID(), name: v.name, appearance: v.appearance, side: v.side, role,
    ...(v.temperament ? { temperament: v.temperament } : {}),
    attacks: kit?.attacks.length ? kit.attacks : v.block.attacks,
    actions: [...kit?.actions ?? [], ...kit?.ladder.slice(0, upgrades.actions) ?? []],
  };
  return { id: randomUUID(), count, rank: v.rank, role, ...(v.block.templateKey ? { template: v.block.templateKey } : {}), base, upgrades: { ...upgrades, actions: 0 } };
}

async function setup(cid: string, ask: EncounterAiAsk) {
  if (!aiOnFor(cid, 'dungeonGeneration', 'encounters')) throw new GmRefusal(aiOffMessage('encounters'));
  const enc = shapeOf(ask.encounter), idea = ideaOf(ask.idea);
  const chars = await partyFor(cid, enc.party);
  if (!chars.length) throw new GmRefusal('There is no one to build it for');
  const levels = chars.map(c => c.level ?? 1);
  return {
    enc, idea, chars, p: measureParty(chars), pool: poolFor(levels), level: Math.round(levels.reduce((t, l) => t + l, 0) / levels.length),
    adapter: getFeatureProvider(await getConfig(), 'dungeonGeneration', 'encounters'), genre: (await getWorldMeta(cid))?.genre,
  };
}

/** Kinds of enemy written and armed — their templates and kits — as a full-AI roster is. */
async function writeKinds(s: Awaited<ReturnType<typeof setup>>, job: string, rule: string, fewest: number, most: number, others: GmUnit[]): Promise<RosterVariant[]> {
  const raw = await focused('gm encounter kinds', s.adapter, quiet, fightPrompt(s.level, s.idea, job, rule, others), checkRoster(fewest));
  if (!raw?.length) throw new GmRefusal(NOTHING);
  const kinds = raw.slice(0, most);
  return armRoster(kinds, await templatesFor(kinds, s.genre, s.adapter), s.adapter, quiet);
}

/** A whole fight: its kinds written, then how many of each and what they buy, by the shop a full-AI room is bought with,
 * at the encounter's difficulty. Its name, difficulty and party stay; its creatures are replaced. */
export async function writeEncounter(cid: string, ask: EncounterAiAsk): Promise<GmEncounter> {
  const s = await setup(cid, ask);
  return withUsageTags({ campaign: cid }, async () => {
    const kinds = await writeKinds(s,
      'the kinds of enemy in this fight — what would really be there together. How many of each is decided after you, from the party\'s strength.',
      '1-3 variants. A variant is one kind of creature: its roles are only the ways that same creature could fight — one that swings a weapon or draws a bow is never also the one casting spells; a spellcaster is a variant of its own.',
      1, 3, []);
    const options: Option[] = kinds.flatMap(v => v.roles.map(role => ({ variant: v, role, ladder: v.kits[role]?.ladder.length ?? 0, free: v.kits[role]?.actions.length ?? 0 })));
    const { groups } = buyEncounter(roomTarget(s.enc.difficulty, randomUUID()), s.pool, s.p, options, s.enc.difficulty, Math.min(30, s.p.size * 2 + 2));
    const units = groups.slice(0, MAX_UNITS).map(g => unitOf(kinds.find(v => v.id === g.variant)!, g.role as GmUnitRole, g.count, g.upgrades));
    if (!units.length) throw new GmRefusal(NOTHING);
    return { ...s.enc, units };
  });
}

/** One creature, in place of `unit`: an ordinary one written as one roster kind and bought up to its own purse; a boss
 * bought as the VDM buys one (no lair) at the encounter's difficulty, then every part of it written in a row. A part the
 * AI can't write is left for the GM. */
export async function writeUnit(cid: string, ask: EncounterAiAsk): Promise<GmUnit> {
  const s = await setup(cid, ask);
  const unit = ask.unit as GmUnit;
  if (!unit || typeof unit.id !== 'string' || !unit.base || typeof unit.base.name !== 'string') throw new GmRefusal('No creature sent');
  if (unit.boss) {
    const bought = buy(Math.round(s.pool * DIFFICULTY[s.enc.difficulty].mult), s.p.size, false);
    let base: EnemyStatBlock = { ...unit.base, isBoss: true }, weakness = unit.boss.weakness;
    for (const part of BOSS_PARTS) {
      try {
        base = await writeBossPart(cid, { draft: { boss: base, bought, party: s.enc.party, ...(weakness ? { weakness } : {}) }, part, idea: s.idea });
        weakness = base.weakness ?? weakness;
      } catch (err) { if (!(err instanceof GmRefusal)) throw err; }
    }
    const { written: _w, attackWeights: _a, ...rest } = unit; // its attacks are the AI's now, fitted to the party
    return { ...rest, count: 1, base, boss: { bought, ...(weakness ? { weakness } : {}) } };
  }
  return withUsageTags({ campaign: cid }, async () => {
    const [kind] = await writeKinds(s, 'ONE kind of enemy for this fight.', 'Exactly 1 variant. Its roles are only the ways that same creature could fight.', 1, 1, s.enc.units.filter(u => u.id !== unit.id));
    const made = { ...unitOf(kind!, kind!.roles[0]!, unit.count, NONE), id: unit.id };
    return { ...made, upgrades: fillPurse(made, s.p, s.pool, s.enc.difficulty) };
  });
}
