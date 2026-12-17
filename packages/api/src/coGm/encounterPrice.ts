import { GM_DIFFICULTIES, PICKABLE_ROLES, optionOf, priceUnit, unitStepFloor, UNIT_STEPS as STEPS, unitCr, unitNumbers, upgradesOf, type BossParty, type Character, type GmPartyMeasure, type EnemyStatBlock, type GmBossDraft, type GmEncounter, type GmEncounterPrice, type GmUnit, type GmUnitPrice, type GmUnitUpgrades } from 'shared';
import { inflicts, measureParty, poolFor } from '../dungeon/bossBudget.ts';
import { DIFFICULTY, encounterPurse, expectEncounter, fightThreat, groupNumbers, TIER_BAND, unitPurse, unitThreat, type GroupNumbers } from '../dungeon/encounterBudget.ts';
import { composeUnit } from '../dungeon/encounterBuild.ts';
import { settle } from '../dungeon/bossKit.ts';
import { checkDraft, checkWritten, draftPurchase, partyFor } from './bossPrice.ts';
import { GmRefusal } from './refusal.ts';
import { safe } from '../storageArenas.ts';

// The encounter designer's Price (docs/CO-GM.md, Encounter Design): every unit priced out of its own purse and the
// whole out of the fight's, in threat — the purses and model a full-AI room is bought with (dungeon/encounterBudget.ts).
// A score, never a limit: the GM may spend past either purse, and sees it.

/** Most kinds of creature one encounter holds, and most bodies (coGm/fight.ts MAX_FIGHT_CREATURES). */
export const MAX_UNITS = 20;
const MAX_BODIES = 30;
const RANKS = ['minion', 'regular', 'heavy'] as const;
const ROLES = PICKABLE_ROLES.filter(r => r !== 'Civilian');
// optionOf, upgradesOf, unitNumbers and priceUnit are shared (shared/src/rules/threat.ts): the browser prices the open
// creature live with them (priceGmUnit), so a creature is priced the same on both sides.

/** Who an encounter is priced against, measured once for the browser's live pricing (GET gm/encounters/party). */
export async function partyMeasureFor(cid: string, who: BossParty): Promise<GmPartyMeasure> {
  const chars = await partyFor(cid, who);
  if (!chars.length) throw new GmRefusal('There is no one to price it against');
  return { measure: measureParty(chars), pool: poolFor(chars.map(c => c.level ?? 1)), inflicts: inflicts(chars) };
}

/** A unit's steps bought one by one, cheapest first, until the next would carry one body past its own purse — how the
 * AI's creatures arrive priced. */
export function fillPurse(u: GmUnit, p: ReturnType<typeof measureParty>, pool: number, difficulty: GmEncounter['difficulty']): GmUnitUpgrades {
  const budget = unitPurse(optionOf(u), p, pool, difficulty), stats = STEPS.filter(k => k !== 'actions');
  let had = upgradesOf(u);
  for (let i = 0; i < 40; i++) {
    const spent = unitThreat(groupNumbers({ upgrades: had }, optionOf(u), p), p, pool);
    // Only a step that adds threat is worth buying: one that changes nothing against this party is skipped.
    const steps = stats.map(k => ({ k, at: unitThreat(groupNumbers({ upgrades: { ...had, [k]: had[k] + 1 } }, optionOf(u), p), p, pool) }))
      .filter(s => s.at > spent && s.at <= budget).sort((a, b) => a.at - b.at);
    if (!steps.length) break;
    had = { ...had, [steps[0]!.k]: had[steps[0]!.k] + 1 };
  }
  return { ...had, actions: 0 };
}

/** A boss's numbers as a body in the fight (its set pieces and lair aren't counted). */
const bossBody = (n: Awaited<ReturnType<typeof draftPurchase>>['n']): GroupNumbers =>
  ({ hp: n.hp, ac: n.ac, hit: n.hit, dc: n.dc, round: n.round, attacks: n.attacks, actions: n.actions, actionDamage: n.actionDamage, wards: n.wards });

/** A boss unit as the boss builder's draft: its block, what it bought, the encounter's party. */
export const bossDraft = (u: GmUnit, enc: Pick<GmEncounter, 'party'>): GmBossDraft => ({ ...u.boss!, boss: { ...u.base, isBoss: true }, party: enc.party, ...(u.written ? { written: true } : {}) });

/** An encounter that can be priced, saved and fought — or the reason it can't. */
export function checkEncounter(raw: unknown): GmEncounter {
  const e = raw as GmEncounter;
  if (!e || typeof e !== 'object') throw new GmRefusal('No encounter sent');
  if (typeof e.name !== 'string' || !e.name.trim() || e.name.length > 80) throw new GmRefusal('The encounter needs a name up to 80 characters');
  if (!GM_DIFFICULTIES.includes(e.difficulty)) throw new GmRefusal('Pick Easy, Medium, Hard or Deadly');
  if (!Array.isArray(e.units) || e.units.length > MAX_UNITS) throw new GmRefusal(`An encounter holds up to ${MAX_UNITS} kinds of creature`);
  let bodies = 0;
  for (const u of e.units) {
    if (!u || typeof u.id !== 'string' || !safe(u.id)) throw new GmRefusal('A creature has no id');
    const name = u.base?.name;
    if (typeof name !== 'string' || !name.trim() || name.length > 80) throw new GmRefusal('Every creature needs a name up to 80 characters');
    if (!Number.isInteger(u.count) || u.count < 1 || u.count > MAX_BODIES) throw new GmRefusal(`${name}: how many must be 1 to ${MAX_BODIES}`);
    if (u.boss && u.count !== 1) throw new GmRefusal(`${name}: a boss fights alone — one of it`);
    if (!RANKS.includes(u.rank) || !(ROLES as string[]).includes(u.role)) throw new GmRefusal(`${name}: pick its rank and unit type`);
    if (!Array.isArray(u.base.attacks)) throw new GmRefusal(`${name}: it needs its attacks`);
    if (!STEPS.every(k => Number.isInteger(u.upgrades?.[k]) && u.upgrades[k] >= unitStepFloor(k) && u.upgrades[k] <= 40)) throw new GmRefusal(`${name}: what it bought doesn't add up`);
    if (u.written) checkWritten(name, u.base);
    if (u.attackWeights && ![u.attackWeights.hit, u.attackWeights.dmg].every(w => typeof w === 'number' && w >= 0.5 && w <= 1.5)) throw new GmRefusal(`${name}: its budget doesn't add up`);
    if (u.boss) checkDraft(bossDraft(u, e));
    bodies += u.count;
  }
  if (bodies > MAX_BODIES) throw new GmRefusal(`A fight takes at most ${MAX_BODIES} creatures`);
  return e;
}

/** The band a fight's share of the party's HP lands in. */
const landsIn = (share: number): GmEncounterPrice['lands'] =>
  ([...GM_DIFFICULTIES].reverse().find(t => share >= TIER_BAND[t][0])) ?? 'trivial';

/** Price: every unit against its purse, the whole against the fight's, and each boss fitted to what it bought (as the
 * boss builder's Price fits it). The party is the encounter's own, as it stands. */
export async function priceEncounter(cid: string, raw: unknown): Promise<{ price: GmEncounterPrice; bosses: Record<string, EnemyStatBlock> }> {
  const enc = checkEncounter(raw);
  const chars = await partyFor(cid, enc.party);
  return priceFor(cid, enc, chars);
}

async function priceFor(cid: string, enc: GmEncounter, chars: Character[]) {
  if (!chars.length) throw new GmRefusal('There is no one to price it against');
  const p = measureParty(chars), pool = poolFor(chars.map(c => c.level ?? 1)), scale = DIFFICULTY[enc.difficulty].mult;
  const units: Record<string, GmUnitPrice> = {}, bosses: Record<string, EnemyStatBlock> = {};
  const groups: { numbers: GroupNumbers; count: number }[] = [];
  for (const u of enc.units) {
    if (u.boss) {
      const { price, n, fitted } = await draftPurchase(cid, bossDraft(u, enc), scale);
      bosses[u.id] = settle({ ...fitted, isBoss: true, kitStage: 'built', cr: price.cr });
      const { hp, ac, hit, dc, attacks, round } = price.numbers;
      units[u.id] = { budget: price.pool, spent: price.spent, next: Object.fromEntries(STEPS.map(k => [k, 0])) as GmUnitPrice['next'], numbers: { hp, ac, hit, dc, attacks, round }, cr: price.cr, boss: price };
      groups.push({ numbers: bossBody(n), count: 1 });
      continue;
    }
    units[u.id] = priceUnit(u, p, pool, enc.difficulty);
    groups.push({ numbers: unitNumbers(u, p), count: u.count });
  }
  const price: GmEncounterPrice = {
    budget: encounterPurse(pool, enc.difficulty), spent: fightThreat(groups, p, pool),
    lands: landsIn(groups.length ? expectEncounter(groups, p).share : 0), units, partySize: p.size,
  };
  return { price, bosses };
}

/** The encounter's creatures for a fight against `chars`: each unit's block fitted to what it bought, one per body. */
export async function encounterBlocks(cid: string, enc: GmEncounter, chars: Character[]): Promise<{ block: EnemyStatBlock; count: number }[]> {
  const { bosses } = await priceFor(cid, enc, chars);
  const p = measureParty(chars);
  return enc.units.map(u => {
    if (u.boss) return { block: bosses[u.id]!, count: 1 };
    const b = u.base;
    const who = { name: b.name, appearance: b.appearance ?? b.name, side: b.side ?? '', ...(b.temperament ? { temperament: b.temperament } : {}) };
    const g = { variant: u.id, role: u.role, count: u.count, upgrades: upgradesOf(u) };
    const block = composeUnit(b, who, u.role, { attacks: b.attacks, actions: [], ladder: b.actions ?? [] }, g, unitNumbers(u, p));
    return { block: { ...block, cr: unitCr(unitNumbers(u, p), p), ...(u.written ? { attacks: b.attacks } : {}) }, count: u.count };
  });
}
