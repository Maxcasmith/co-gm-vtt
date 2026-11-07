import type { Character, EncounterGroup, EncounterTier, EnemyRole, PartyMeasure, RosterVariant } from 'shared';
import { seededRandom } from 'shared';
import { hitOn, measureParty, poolFor } from './bossBudget.ts';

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
/** The share of the party's HP each tier's fight should take — the tier's whole modifier. Tuning knobs. */
export const TIER_BAND: Record<Tier, [number, number]> = { low: [0.2, 0.35], moderate: [0.35, 0.55], high: [0.55, 0.8], deadly: [0.8, 1.05] };
/** The longest a fight may run: past it, the shop buys damage instead of toughness. */
const MAX_ROUNDS = 5;

/** A room's target: a point inside its tier's band, kept off the edges, varied by the room (seeded, so a re-buy at the
 * same levels matches) — two moderate rooms differ. */
export function roomTarget(tier: Tier, seed: string): number {
  const [lo, hi] = TIER_BAND[tier];
  return lo + (hi - lo) * (0.15 + 0.7 * seededRandom(seed)());
}

// ── Bodies and their numbers ───────────────────────────────────────────────────────────────────────────────────────

type Rank = RosterVariant['rank'];
type Stat = 'hp' | 'ac' | 'hit' | 'dmg';
const STATS: Stat[] = ['hp', 'ac', 'hit', 'dmg'];

/** A body before upgrades, by rank: HP in rounds of one hero's damage, its round as a share of one hero's HP, and its
 * price on the per-hero pool (a level 1 hero brings 300). Tuning knobs. */
export const RANKS: Record<Rank, { hp: number; dmg: number; cost: number; upgrade: number }> = {
  minion: { hp: 0.9, dmg: 0.065, cost: 50, upgrade: 0.7 },
  regular: { hp: 1.8, dmg: 0.12, cost: 100, upgrade: 1.0 },
  heavy: { hp: 3.6, dmg: 0.2, cost: 190, upgrade: 1.3 },
};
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
/** One body's whole turn, at most this share of one hero's HP — hard, never a one-shot. */
const TURN_CAP = 0.45;
/** An area or debuff hits about this many heroes. */
const AREA_HEROES = 2;

/** What a group is, to the shop and the numbers. */
export interface Option {
  variant: Pick<RosterVariant, 'id' | 'rank' | 'weights'>;
  role: EnemyRole;
  /** How many upgrade pieces its kit's ladder holds — the most it can buy. */
  ladder: number;
  /** Actions it has free with the body (a healer's heal) — threat it brings before any upgrade. */
  free?: number;
}
export type Bought = Omit<EncounterGroup, 'entities'>;

/** One body of a group, as numbers against this party. A weight shifts AC and to-hit by up to ±3, scales HP and damage. */
export function groupNumbers(g: Pick<Bought, 'upgrades'>, o: Option, p: PartyMeasure) {
  const r = RANKS[o.variant.rank], w = o.variant.weights, u = g.upgrades;
  const heroDpr = p.dpr / Math.max(1, p.size);
  const round = Math.min(p.heroHp * r.dmg * w.dmg * (1 + 0.15 * u.dmg), TURN_CAP * p.heroHp);
  return {
    hp: Math.max(1, Math.round(heroDpr * r.hp * w.hp * (1 + 0.15 * u.hp))),
    ac: Math.round(p.hit + 7 + 6 * (w.ac - 1) + u.ac),
    hit: Math.round(p.ac - 11 + 6 * (w.hit - 1) + u.hit),
    dc: Math.round(p.save + 9 + 6 * (w.hit - 1) + u.hit),
    round,
    attacks: round > 0.3 * p.heroHp ? 2 : 1,
    actions: u.actions + (o.free ?? 0),
    actionDamage: Math.min(round * 1.25, TURN_CAP * p.heroHp),
    wards: p.wards ?? {},
  };
}
export type GroupNumbers = ReturnType<typeof groupNumbers>;

// ── The shop ───────────────────────────────────────────────────────────────────────────────────────────────────────

const none = (): Bought['upgrades'] => ({ hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 });

/**
 * Buys a room's fight for `target` (roomTarget). `cast` are the story's own fighters here, bought first whatever they
 * cost. A fight above low opens with one body in each of two roles when its options hold two. Then it buys by value per
 * point — bodies alone to SHOP.bodyShare of the target, then bodies and upgrades — skipping anything that would carry
 * the fight past its band or MAX_ROUNDS, until the fight reaches its target or nothing more fits. No purse: prices only
 * rank the buys (a roster of few roles climbs its curves fast and must still reach its tier). They're on the party's
 * whole pool (poolFor) per hero, so a bigger party's room fields more before it gets dear; `maxBodies` is the room's limit.
 */
export function buyEncounter(target: number, partyPool: number, p: PartyMeasure, options: Option[], tier: Tier, maxBodies: number, cast: Option[] = []): { groups: Bought[]; spent: number } {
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
  let spent = 0;

  for (const o of cast) { spent += bodyCost(o); group(o).count++; }

  type Buy = { cost: number; value: number; take: () => void; undo: () => void };
  const bodyBuys = (): Buy[] => bodies() >= maxBodies ? [] : options.map(o => ({ cost: bodyCost(o), value: BODY_VALUE[o.role] ?? 5, take: () => { group(o).count++; }, undo: () => { group(o).count--; } }));
  const upgradeBuys = (): Buy[] => live().flatMap(g => {
    const lean = RANKS[g.o.variant.rank].upgrade;
    const stats = STATS.map(s => ({ cost: brickCost(g, s), value: BRICKS[s].value * g.o.variant.weights[s] * lean * g.count, take: () => { g.upgrades[s]++; }, undo: () => { g.upgrades[s]--; } }));
    const action = g.upgrades.actions < g.o.ladder ? [{ cost: brickCost(g, 'action'), value: BRICKS.action.value * lean * g.count, take: () => { g.upgrades.actions++; }, undo: () => { g.upgrades.actions--; } }] : [];
    return [...stats, ...action];
  });
  const hi = TIER_BAND[tier][1];
  /** Whether it would keep the fight inside its band and its length — tried, measured and put back. A fight the story's
   * own fighters already make long may still be made harder, only never longer. */
  const under = (b: Buy) => { const was = fight().rounds; b.take(); const f = fight(); b.undo(); return f.share <= hi && f.rounds <= Math.max(MAX_ROUNDS, was); };
  const shop = (buys: () => Buy[], until: number) => {
    while (threat() < until) {
      const fits = buys().filter(under);
      if (!fits.length) return;
      const best = fits.reduce((a, b) => (b.value / b.cost > a.value / a.cost ? b : a));
      spent += best.cost;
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
      if (under(b)) { spent += b.cost; b.take(); }
    }
  }
  shop(bodyBuys, target * SHOP.bodyShare);
  shop(() => [...bodyBuys(), ...upgradeBuys()], target);
  return { groups: live().map(({ o: _, ...g }) => g), spent };
}

/** The whole purchase for a party: their target at this tier, bought. */
export function budgetEncounter(chars: Character[], tier: Tier, seed: string, options: Option[], maxBodies: number, cast: Option[] = []) {
  const party = measureParty(chars);
  const target = roomTarget(tier, seed);
  return { target, party, ...buyEncounter(target, poolFor(chars.map(c => c.level ?? 1)), party, options, tier, maxBodies, cast) };
}

// ── The fight it should make (the checklist's model) ───────────────────────────────────────────────────────────────

/**
 * How the fight should go on average: the party kills the bodies one at a time, most dangerous for its HP first, and
 * each body deals its round (or, on its action turns, its area on about two heroes) while it stands. Averages only.
 */
export function expectEncounter(groups: { numbers: GroupNumbers; count: number }[], p: PartyMeasure) {
  const bodies = groups.flatMap(g => Array.from({ length: g.count }, () => g.numbers));
  const fail = (dc: number) => Math.max(0.05, Math.min(0.95, (dc - p.save - 1) / 20));
  const turn = (n: GroupNumbers) => {
    const f = Math.min(0.5, n.actions / 3); // its action takes its attacks' place on up to half its turns
    const saveAvg = fail(n.dc) + (1 - fail(n.dc)) / 2;
    return n.round * hitOn(n.hit, p.ac) * (1 - f) + f * n.actionDamage * Math.min(AREA_HEROES, p.size) * saveAvg;
  };
  const kill = (n: GroupNumbers) => n.hp / (p.dpr * hitOn(p.hit, n.ac));
  const order = [...bodies].sort((a, b) => turn(b) / kill(b) - turn(a) / kill(a));
  let t = 0, dealt = 0;
  for (const n of order) { t += kill(n); dealt += turn(n) * Math.ceil(t); }
  const focus = Math.max(0, ...bodies.map(n => n.actions ? Math.max(n.round, n.actionDamage) : n.round));
  return { rounds: t, share: dealt / p.hp, focus, bodies: bodies.length };
}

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
