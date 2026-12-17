import type { Bought, Character, EncounterTier, EnemyRole, Option, PartyMeasure } from 'shared';
import { bodyKill, bodyTurn, encounterPurse, expectEncounter, fightThreat, groupNumbers, noUpgrades as none, seededRandom, TIER_BAND, UNIT_RANKS as RANKS, unitPurse, unitThreat } from 'shared';
import { measureParty, poolFor } from './bossBudget.ts';

// The pure threat math — bodies' numbers, the purses, the fight model — is shared (shared/src/rules/threat.ts), so
// Encounter Design prices live in the browser; it's re-exported here for the dungeon code and experiments.
export { bodyKill, bodyTurn, DIFFICULTY, encounterPurse, expectEncounter, fightThreat, groupNumbers, TIER_BAND, threatPoints, UNIT_PURSE, UNIT_RANKS as RANKS, unitPurse, unitThreat } from 'shared';
export type { Bought, GroupNumbers, Option } from 'shared';

/**
 * A room's fight bought for the party that will meet it (Max, 2026-10-28) — the boss's point-buy (bossBudget.ts) spread
 * over a group. Points buy bodies of the roster's variants in the roles each may fill, then upgrades for each group: stat
 * bricks and the pieces of its kit's ladder. The shop stops on the fight, not the purse: the room's tier is a share of the
 * party's HP the fight should take (TIER_BAND), and it buys its best value per point until the expected fight
 * (expectEncounter) reaches its target — a fight's threat grows with the square of its bodies (more of them, alive
 * longer), so no fixed pool lands every party size in its band. Prices still decide what is bought. The nth body of a role costs
 * base × n^k (and a little more again for the nth of one variant), so a room comes out mixed; heavy variants are dearer
 * and upgraded first. Stats are in the party's own units, per hero — a body's HP is a share of one hero's round, its
 * damage a share of one hero's HP — so a bigger party gets more bodies, not bigger ones. Each variant's weights (its
 * template against its CR) bend its stats and which bricks it prefers: a soft, tough one buys HP, not AC.
 * Calibrated on the checklist below (experiments/encounter-build).
 */

// ── The pool ───────────────────────────────────────────────────────────────────────────────────────────────────────

type Tier = Exclude<EncounterTier, 'none'>;
/** The longest a fight may run: past it, the shop buys damage instead of toughness. */
const MAX_ROUNDS = 5;

/** A room's target: a point inside its tier's band, kept off the edges, varied by the room (seeded, so a re-buy at the
 * same levels matches) — two moderate rooms differ. */
export function roomTarget(tier: Tier, seed: string): number {
  const [lo, hi] = TIER_BAND[tier];
  return lo + (hi - lo) * (0.15 + 0.7 * seededRandom(seed)());
}

// ── Bodies and their numbers ───────────────────────────────────────────────────────────────────────────────────────

type Stat = 'hp' | 'ac' | 'hit' | 'dmg';
const STATS: Stat[] = ['hp', 'ac', 'hit', 'dmg'];

/** How steeply the next body of one role, and of one variant, costs more — counted per four heroes, so a big party's
 * room fields more of each before it gets dear. */
export const CURVE = { role: 1.6, variant: 0.6 };
/** A stat brick (one step, per body in the group): base × n^k on the per-hero pool; what one step does. */
export const BRICKS: Record<Stat | 'action', { base: number; k: number; value: number }> = {
  hp: { base: 10, k: 1.5, value: 1.0 },
  ac: { base: 14, k: 1.9, value: 1.0 },
  hit: { base: 14, k: 1.9, value: 1.0 },
  dmg: { base: 12, k: 1.6, value: 1.1 },
  action: { base: 40, k: 2.0, value: 3.0 },
};
/** What a body is worth to the shop against an upgrade, by role — the roles a fight wants more than one of. */
const BODY_VALUE: Partial<Record<EnemyRole, number>> = { Infantry: 5, Ranged: 5, Brute: 6, Cavalry: 5, Artillery: 5.5, Conjurer: 5, Healer: 4, Commander: 4 };
/** Bodies alone are bought until the fight reaches this share of its target; then bodies and upgrades together. Low on
 * purpose: weak bodies barely move the fight, so a long bodies-only phase filled rooms with bare minions (nine 3 HP
 * goblins for four level 3s, The Tribe Must Die, 2026-10-28). */
export const SHOP = { bodyShare: 0.2 };


/**
 * Buys a room's fight for `target` (roomTarget). `cast` are the story's own fighters here, bought first whatever they
 * cost. A fight above low opens with one body in each of two roles when its options hold two. Then it buys by value per
 * point — bodies alone to SHOP.bodyShare of the target, then bodies and upgrades — skipping anything that would carry
 * the fight past its band or MAX_ROUNDS, until the fight reaches its target or nothing more fits. Prices only rank the
 * buys (a roster of few roles climbs its curves fast and must still reach its tier); what is paid is threat, out of the
 * purses (shared rules/threat.ts): the band's top is the fight's purse, and a body's upgrades come from its own purse before they spill
 * into the fight's. Prices are on the party's whole pool (poolFor) per hero, so a bigger party's room fields more before
 * it gets dear; `maxBodies` is the room's limit.
 */
export function buyEncounter(target: number, partyPool: number, p: PartyMeasure, options: Option[], tier: Tier, maxBodies: number, cast: Option[] = []): { groups: Bought[]; spent: number; budget: number } {
  const unit = partyPool / Math.max(1, p.size) / 300; // the per-hero pool against a level 1 hero's
  const groups = new Map<string, Bought & { o: Option }>();
  const keyOf = (o: Option) => `${o.variant.id}:${o.role}`;
  const group = (o: Option) => groups.get(keyOf(o)) ?? groups.set(keyOf(o), { variant: o.variant.id, role: o.role, count: 0, upgrades: none(), o }).get(keyOf(o))!;
  const live = () => [...groups.values()].filter(g => g.count);
  const bodies = () => live().reduce((t, g) => t + g.count, 0);
  const ofRole = (role: EnemyRole) => live().filter(g => g.role === role).reduce((t, g) => t + g.count, 0);
  const ofVariant = (id: string) => live().filter(g => g.variant === id).reduce((t, g) => t + g.count, 0);
  const fight = () => expectEncounter(live().map(g => ({ numbers: groupNumbers(g, g.o, p), count: g.count })), p);
  const threat = () => fight().share;

  const per4 = 4 / Math.max(1, p.size);
  const bodyCost = (o: Option) => Math.ceil(RANKS[o.variant.rank].cost * unit * (ofRole(o.role) * per4 + 1) ** CURVE.role * (ofVariant(o.variant.id) * per4 + 1) ** CURVE.variant);
  const brickCost = (g: Bought, b: Stat | 'action') => Math.ceil(BRICKS[b].base * (b === 'action' ? 1 : unit) * ((b === 'action' ? g.upgrades.actions : g.upgrades[b]) + 1) ** BRICKS[b].k * g.count);
  for (const o of cast) group(o).count++;

  /** `own`: an upgrade a body pays from its own purse (unitPurse) — bought before any that spill into the fight's. */
  type Buy = { cost: number; value: number; own?: boolean; take: () => void; undo: () => void };
  const bodyBuys = (): Buy[] => bodies() >= maxBodies ? [] : options.map(o => ({ cost: bodyCost(o), value: BODY_VALUE[o.role] ?? 5, take: () => { group(o).count++; }, undo: () => { group(o).count--; } }));
  /** Whether one more step of a stat still does anything: to-hit, damage and the AC the party can miss all top out, and
   * a step past that would be bought forever, as it never brings the fight nearer its target. HP always counts. */
  const works = (g: Bought & { o: Option }, s: Stat) => {
    if (s === 'hp') return true;
    const was = groupNumbers(g, g.o, p), now = groupNumbers({ upgrades: { ...g.upgrades, [s]: g.upgrades[s] + 1 } }, g.o, p);
    return bodyTurn(now, p) > bodyTurn(was, p) || bodyKill(now, p) > bodyKill(was, p);
  };
  const upgradeBuys = (): Buy[] => live().flatMap(g => {
    const lean = RANKS[g.o.variant.rank].upgrade;
    const stats = STATS.filter(s => works(g, s)).map(s => ({ cost: brickCost(g, s), value: BRICKS[s].value * g.o.variant.weights[s] * lean * g.count, take: () => { g.upgrades[s]++; }, undo: () => { g.upgrades[s]--; } }));
    const action = g.upgrades.actions < g.o.ladder ? [{ cost: brickCost(g, 'action'), value: BRICKS.action.value * lean * g.count, take: () => { g.upgrades.actions++; }, undo: () => { g.upgrades.actions--; } }] : [];
    const purse = unitPurse(g.o, p, partyPool, tier);
    return [...stats, ...action].map(b => { b.take(); const own = unitThreat(groupNumbers(g, g.o, p), p, partyPool) <= purse; b.undo(); return { ...b, own }; });
  });
  const hi = TIER_BAND[tier][1];
  /** Whether it would keep the fight inside its band and its length — tried, measured and put back. A fight the story's
   * own fighters already make long may still be made harder, only never longer. */
  const under = (b: Buy) => { const was = fight().rounds; b.take(); const f = fight(); b.undo(); return f.share <= hi && f.rounds <= Math.max(MAX_ROUNDS, was); };
  const shop = (buys: () => Buy[], until: number) => {
    while (threat() < until) {
      const all = buys().filter(under);
      const mine = all.filter(b => b.own !== false);
      const fits = mine.length ? mine : all;
      if (!fits.length) return;
      const best = fits.reduce((a, b) => (b.value / b.cost > a.value / a.cost ? b : a));
      best.take();
    }
  };
  // Above low, one body in each of two roles first — the cheapest of each, so long as it keeps the fight in its band.
  if (tier !== 'low') {
    for (const role of [...new Set(options.map(o => o.role))]) {
      if (new Set(live().map(g => g.role)).size >= 2 || bodies() >= maxBodies || threat() >= target) break;
      if (ofRole(role)) continue;
      const o = options.filter(x => x.role === role).sort((a, b) => bodyCost(a) - bodyCost(b))[0]!;
      const b: Buy = { cost: bodyCost(o), value: 0, take: () => { group(o).count++; }, undo: () => { group(o).count--; } };
      if (under(b)) b.take();
    }
  }
  shop(bodyBuys, target * SHOP.bodyShare);
  shop(() => [...bodyBuys(), ...upgradeBuys()], target);
  // What it came to, in threat: the fight's purse is the top of its band, so `spent` never passes `budget`.
  const done = live();
  return {
    groups: done.map(({ o: _, ...g }) => g), budget: encounterPurse(partyPool, tier),
    spent: fightThreat(done.map(g => ({ numbers: groupNumbers(g, g.o, p), count: g.count })), p, partyPool),
  };
}

/** The whole purchase for a party: their target at this tier, bought. */
export function budgetEncounter(chars: Character[], tier: Tier, seed: string, options: Option[], maxBodies: number, cast: Option[] = []) {
  const party = measureParty(chars);
  const target = roomTarget(tier, seed);
  return { target, party, ...buyEncounter(target, poolFor(chars.map(c => c.level ?? 1)), party, options, tier, maxBodies, cast) };
}


// ── The fight it should make (the checklist's model: bodyTurn, bodyKill, expectEncounter in shared) ──────────────────

/** A bought fight, expected: expectEncounter on its groups' numbers, and every body's HP together. */
export function measureFight(groups: Bought[], options: Option[], p: PartyMeasure) {
  const numbers = groups.map(g => ({ numbers: groupNumbers(g, options.find(o => o.variant.id === g.variant && o.role === g.role)!, p), count: g.count }));
  return { ...expectEncounter(numbers, p), hp: numbers.reduce((t, g) => t + g.numbers.hp * g.count, 0) };
}

/**
 * The questions a bought fight is judged on (calibration: this file's selfcheck, experiments/encounter-build): its length,
 * its tier's threat, no one-shot, a mixed room above low, never weaker a level up, and the weights
 * showing — a variant's best stat above what a plain body has. Each is [question, passed].
 */
export function checklist(tier: Tier, groups: Bought[], options: Option[], p: PartyMeasure, prev?: { share: number; hp: number }): [string, boolean][] {
  const opt = (g: Bought) => options.find(o => o.variant.id === g.variant && o.role === g.role)!;
  const f = measureFight(groups, options, p);
  const [lo, hi] = TIER_BAND[tier];
  const roles = new Set(options.map(o => o.role)).size;
  const plain = (g: Bought) => groupNumbers({ upgrades: none() }, { ...opt(g), variant: { ...opt(g).variant, weights: { hp: 1, ac: 1, hit: 1, dmg: 1 } } }, p);
  const best = (g: Bought) => STATS.reduce((a, b) => (opt(g).variant.weights[b] > opt(g).variant.weights[a] ? b : a));
  const shown = (g: Bought) => {
    const n = groupNumbers(g, opt(g), p), base = plain(g), s = best(g);
    return s === 'hp' ? n.hp >= base.hp : s === 'ac' ? n.ac >= base.ac : s === 'hit' ? n.hit >= base.hit : n.round >= base.round;
  };
  return [
    ['lasts 2-5 rounds', f.rounds >= 2 && f.rounds <= 5],
    [`deals ${Math.round(lo * 100)}-${Math.round(hi * 100)}% of party HP`, f.share >= lo && f.share <= hi],
    ['no body\'s turn >= 50% of a hero\'s HP', f.focus < 0.5 * p.heroHp],
    ['two roles above low', tier === 'low' || roles < 2 || new Set(groups.map(g => g.role)).size >= 2],
    ['threat and HP never drop a level up', !prev || (f.share >= prev.share * 0.95 && f.hp >= prev.hp)],
    ['each variant\'s best stat above a plain body\'s', groups.every(shown)],
  ];
}
