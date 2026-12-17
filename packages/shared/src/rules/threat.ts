import type { EnemyRole, EnemyStatBlock, PartyMeasure } from "../types/combat.ts";
import type { EncounterGroup, RosterVariant } from "../types/dungeon.ts";
import { attackAverage, attackDamages, wardCut } from "./attackDamage.ts";
import { diceAverage } from "./magicItemPoints.ts";
import { DIFFICULTY_LABELS, type GmDifficulty, type GmUnit, type GmUnitPrice, type GmUnitUpgrades } from "../types/gmEncounter.ts";

// The threat a body brings against a party, in points of the party's pool, and the purses a fight and each of its
// bodies buy out of (Max, 2026-12-05). Shared so Encounter Design prices a creature live in the browser with exactly the
// math a full-AI room is bought with (api dungeon/encounterBudget.ts holds the shop that spends it, and the calibration).

type Tier = GmDifficulty;
type Rank = RosterVariant["rank"];

/** The share of the party's HP each tier's fight should take — the tier's whole modifier. Tuning knobs. */
export const TIER_BAND: Record<Tier, [number, number]> = { low: [0.2, 0.35], moderate: [0.35, 0.55], high: [0.55, 0.8], deadly: [0.8, 1.05] };

/** The lowest AC any body has, however much of it is sold. */
export const UNIT_AC_MIN = 2;

/** A body before upgrades, by rank: HP in rounds of one hero's damage, its round as a share of one hero's HP, and its
 * price on the per-hero pool (a level 1 hero brings 300). Tuning knobs. */
export const UNIT_RANKS: Record<Rank, { hp: number; dmg: number; cost: number; upgrade: number }> = {
  minion: { hp: 0.9, dmg: 0.065, cost: 50, upgrade: 0.7 },
  regular: { hp: 1.8, dmg: 0.12, cost: 100, upgrade: 1.0 },
  heavy: { hp: 3.6, dmg: 0.2, cost: 190, upgrade: 1.3 },
};
/** One body's whole turn, at most this share of one hero's HP — hard, never a one-shot. */
const TURN_CAP = 0.45;
/** An area or debuff hits about this many heroes. */
const AREA_HEROES = 2;

/** What a group is, to the shop and the numbers. */
export interface Option {
  variant: Pick<RosterVariant, "id" | "rank" | "weights">;
  role: EnemyRole;
  /** How many upgrade pieces its kit's ladder holds — the most it can buy. */
  ladder: number;
  /** Actions it has free with the body (a healer's heal) — threat it brings before any upgrade. */
  free?: number;
}
export type Bought = Omit<EncounterGroup, "entities">;

export const noUpgrades = (): Bought["upgrades"] => ({ hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 });

export const hitOn = (bonus: number, ac: number) => Math.max(0.05, Math.min(0.95, (21 - (ac - bonus)) / 20));

/** One body of a group, as numbers against this party. A weight shifts AC and to-hit by up to ±3, scales HP and damage. */
export function groupNumbers(g: Pick<Bought, "upgrades">, o: Option, p: PartyMeasure) {
  const r = UNIT_RANKS[o.variant.rank], w = o.variant.weights, u = g.upgrades;
  const heroDpr = p.dpr / Math.max(1, p.size);
  const round = Math.min(p.heroHp * r.dmg * w.dmg * (1 + 0.15 * u.dmg), TURN_CAP * p.heroHp);
  return {
    hp: Math.max(1, Math.round(heroDpr * r.hp * w.hp * (1 + 0.15 * u.hp))),
    ac: Math.max(UNIT_AC_MIN, Math.round(p.hit + 7 + 6 * (w.ac - 1) + u.ac)),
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

// ── The purses ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Every fight and every unit in it has a purse, scaled by the fight's difficulty, and pays for what it buys in THREAT —
// the share of the party's HP the expected fight (expectEncounter) takes, in points of the party's pool. Threat counts
// action economy as it is: each body deals its round for as long as it stands while the party works through the rest,
// so the tenth goblin adds more than the first, and a hundred kill a party before it acts. A purse runs to the top of its
// difficulty's band, so no fight it buys comes out easier than it says.

/** The share of the party's HP that a Hard fight's whole purse is worth. */
const HARD_TOP = TIER_BAND.high[1];
/** A fight's difficulty: the name the GM picks it by (DIFFICULTY_LABELS), and what it multiplies both purses by (its band's top against
 * Hard's — the purse buys up to the top of its band). */
export const DIFFICULTY: Record<Tier, { label: string; mult: number }> = Object.fromEntries((Object.keys(TIER_BAND) as Tier[])
  .map(t => [t, { label: DIFFICULTY_LABELS[t], mult: TIER_BAND[t][1] / HARD_TOP }])) as Record<Tier, { label: string; mult: number }>;
/** How far past itself as it comes one body may be bought, at Hard (the difficulty scales it): Easy
 * leaves a plain body about nothing to spend, Deadly about three times itself. Past it, its bricks are paid from what
 * the fight's purse has left (as a boss's purses pass on what they can't spend). Tuning knob. */
export const UNIT_PURSE = { headroom: 2.4 };

/** A share of the party's HP, in points of their pool. */
export const threatPoints = (share: number, partyPool: number) => Math.round(share * partyPool / HARD_TOP);
/** The fight's purse: what all of it together may threaten. */
export const encounterPurse = (partyPool: number, tier: Tier) => Math.round(partyPool * DIFFICULTY[tier].mult);
/** One body's own purse — the same for every body in its group, since they share a stat block. Measured from that
 * body as it comes, nothing bought, against this party, so it holds the same room at any party size and level (one body
 * threatens a lone hero far more than a party of six) and a body with nothing bought is never over it. */
export const unitPurse = (o: Pick<Option, "variant" | "role">, p: PartyMeasure, partyPool: number, tier: Tier) =>
  Math.round(unitThreat(groupNumbers({ upgrades: noUpgrades() }, { variant: o.variant, role: o.role, ladder: 0 }, p), p, partyPool) * UNIT_PURSE.headroom * DIFFICULTY[tier].mult);
/** What one body brings on its own, in points: its turn's damage for as long as it stands, half a round's grace on —
 * smooth, so every brick it buys shows (a lone body the party drops inside a round would otherwise price the same at
 * any HP). */
export const unitThreat = (n: GroupNumbers, p: PartyMeasure, partyPool: number) => threatPoints(bodyTurn(n, p) * (bodyKill(n, p) + 0.5) / p.hp, partyPool);
/** What a whole fight threatens, in points. */
export const fightThreat = (groups: { numbers: GroupNumbers; count: number }[], p: PartyMeasure, partyPool: number) => threatPoints(expectEncounter(groups, p).share, partyPool);

// ── The fight it should make (the checklist's model) ───────────────────────────────────────────────────────────────

/**
 * How the fight should go on average: the party kills the bodies one at a time, most dangerous for its HP first, and
 * each body deals its round (or, on its action turns, its area on about two heroes) while it stands. Averages only.
 */
/** What one body deals the party a turn, on average. */
export function bodyTurn(n: GroupNumbers, p: PartyMeasure): number {
  const fail = (dc: number) => Math.max(0.05, Math.min(0.95, (dc - p.save - 1) / 20));
  const f = Math.min(0.5, n.actions / 3); // its action takes its attacks' place on up to half its turns
  const saveAvg = fail(n.dc) + (1 - fail(n.dc)) / 2;
  return n.round * hitOn(n.hit, p.ac) * (1 - f) + f * n.actionDamage * Math.min(AREA_HEROES, p.size) * saveAvg;
}
/** How many of the party's rounds one body takes to kill. */
export const bodyKill = (n: GroupNumbers, p: PartyMeasure) => n.hp / (p.dpr * hitOn(p.hit, n.ac));

export function expectEncounter(groups: { numbers: GroupNumbers; count: number }[], p: PartyMeasure) {
  const bodies = groups.flatMap(g => Array.from({ length: g.count }, () => g.numbers));
  const turn = (n: GroupNumbers) => bodyTurn(n, p), kill = (n: GroupNumbers) => bodyKill(n, p);
  const order = [...bodies].sort((a, b) => turn(b) / kill(b) - turn(a) / kill(a));
  let t = 0, dealt = 0;
  for (const n of order) { t += kill(n); dealt += turn(n) * Math.ceil(t); }
  const focus = Math.max(0, ...bodies.map(n => n.actions ? Math.max(n.round, n.actionDamage) : n.round));
  return { rounds: t, share: dealt / p.hp, focus, bodies: bodies.length };
}

// ── CR ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const CR_XP: [number, number][] = [
  [0, 10], [0.125, 25], [0.25, 50], [0.5, 100],
  [1, 200], [2, 450], [3, 700], [4, 1100], [5, 1800],
  [6, 2300], [7, 2900], [8, 3900], [9, 5000], [10, 5900],
  [11, 7200], [12, 8400], [13, 10000], [14, 11500], [15, 13000], [16, 15000], [17, 18000], [18, 20000], [19, 22000], [20, 25000],
  [21, 33000], [22, 41000], [23, 50000], [24, 62000], [25, 75000], [26, 90000], [27, 105000], [28, 120000], [29, 135000], [30, 155000],
];

/**
 * What a monster of this CR looks like in numbers — the space a model writes in, not a cap. HP and damage per round are
 * fits to the 2024 Monster Manual (Blog of Holding); AC one above the 2014 DMG's "Monster Statistics by Challenge
 * Rating" (the 2024 books print no such table); to-hit and save DC as that table.
 */
export function crSpace(cr: number): { hp: number; ac: number; bonus: number; dc: number; dpr: number } {
  const low: Record<number, [number, number]> = { 0: [3, 2], 0.125: [9, 4], 0.25: [15, 6], 0.5: [24, 8] };
  const [hp, dpr] = low[cr] ?? (cr <= 20 ? [15 + 15 * cr, Math.ceil(7.5 * cr / 5) * 5] : [315 + 50 * (cr - 20), Math.ceil((150 + 12.5 * (cr - 20)) / 5) * 5]);
  const step = (table: [number, number][]) => table.find(([upTo]) => cr <= upTo)?.[1] ?? table.at(-1)![1];
  return {
    hp, dpr,
    ac: step([[3, 14], [4, 15], [7, 16], [9, 17], [12, 18], [16, 19], [30, 20]]),
    bonus: step([[2, 3], [3, 4], [4, 5], [7, 6], [10, 7], [15, 8], [16, 9], [20, 10], [30, 12]]),
    dc: step([[3, 13], [4, 14], [7, 15], [10, 16], [12, 17], [16, 18], [20, 19], [30, 21]]),
  };
}

/**
 * The CR whose plain monster (crSpace) would threaten this party as much: what it deals them a turn for as long as it
 * stands, hit chances in - what its points are spent on, so everything that raises its threat raises its CR. A GM's creatures
 * and bosses (Encounter Design) read theirs here; a full-AI one's is crOf / effectiveCr, its HP and damage alone, which
 * dungeon XP is paced on (this pays about half at level 1 and near double at level 10, 2026-12-17).
 */
export function threatCr(threat: number, p: PartyMeasure, min = 0): number {
  const off = (cr: number) => { const s = crSpace(cr); return Math.abs(Math.log(Math.max(0.001, threat) / (s.dpr * hitOn(s.bonus, p.ac) * s.hp / (p.dpr * hitOn(p.hit, s.ac))))); };
  return CR_XP.map(([cr]) => cr).filter(cr => cr >= min).reduce((a, b) => (off(b) < off(a) ? b : a));
}
/** A GM's ordinary creature's CR (threatCr). */
export const unitCr = (n: GroupNumbers, p: PartyMeasure) => threatCr(bodyTurn(n, p) * bodyKill(n, p), p);

/** The CR its numbers match (crSpace), so XP, parley and loot read what it really is. */
export function crOf(n: GroupNumbers): number {
  const off = (cr: number) => { const s = crSpace(cr); return Math.abs(Math.log(n.hp / s.hp)) + Math.abs(Math.log(Math.max(1, n.round) / Math.max(1, s.dpr))); };
  return CR_XP.map(([cr]) => cr).reduce((a, b) => (off(b) < off(a) ? b : a));
}

/**
 * A template's stats against what its CR expects (crSpace), each on its own — tough but easy to hit is HP high and AC
 * low, its attack whatever its attack is. Shifted the way groupNumbers reads them (AC and to-hit: 6 a whole weight).
 */
export function weightsOf(b: Pick<EnemyStatBlock, "cr" | "hp" | "ac" | "attacks" | "multiattack">): RosterVariant["weights"] {
  const s = crSpace(b.cr);
  const clamp = (x: number) => Math.round(Math.max(0.5, Math.min(1.5, Number.isFinite(x) ? x : 1)) * 100) / 100;
  const best = b.attacks.reduce((t, a) => Math.max(t, attackAverage(a)), 0);
  const bonus = b.attacks.reduce((t, a) => Math.max(t, a.bonus), -Infinity);
  return {
    hp: clamp(b.hp / s.hp),
    ac: clamp(1 + (b.ac - s.ac) / 6),
    hit: clamp(Number.isFinite(bonus) ? 1 + (bonus - s.bonus) / 6 : 1),
    dmg: clamp(best ? (best * (b.multiattack ?? 1)) / Math.max(1, s.dpr) : 1),
  };
}

// ── A GM's unit (Encounter Design) ─────────────────────────────────────────────────────────────────────────────────

/** Attacks the GM wrote, as numbers against this party: its strongest swing on average (to-hit against their AC, what their
 * wards cut off each type taken away) made every time it swings. Its save DC moves with that swing's to-hit, as a bought one's does. */
export function writtenNumbers(b: Pick<EnemyStatBlock, "attacks" | "multiattack">, p: PartyMeasure): Pick<GroupNumbers, "hit" | "dc" | "round" | "attacks"> {
  const plain = p.ac - 11; // the to-hit a body has with nothing bought (groupNumbers, bossThreat toNumbers)
  const best = b.attacks
    .map(a => ({ hit: a.bonus, deals: attackDamages(a).reduce((t, d) => t + Math.max(0, diceAverage(d.damage) - wardCut(p.wards, d.damageType)), 0) }))
    .reduce((x, y) => (y.deals * hitOn(y.hit, p.ac) > x.deals * hitOn(x.hit, p.ac) ? y : x), { hit: b.attacks[0]?.bonus ?? Math.round(plain), deals: 0 });
  const attacks = Math.max(1, b.multiattack ?? 1);
  return { hit: best.hit, dc: Math.round(p.save + 9 + best.hit - plain), round: best.deals * attacks, attacks };
}

export const UNIT_STEPS: (keyof GmUnitUpgrades)[] = ["hp", "ac", "hit", "dmg", "actions"];
/** The fewest steps of a stat a GM's unit may take — below zero is weaker than it comes, for more budget elsewhere.
 * HP and damage scale by 1 + 0.15 a step, so -4 leaves 40% of either and never reaches zero. AC is a point a step, so
 * it may go down until the AC itself reaches UNIT_AC_MIN (UNIT_AC_STEP_MIN only bounds what is saved). */
export const UNIT_STEP_MIN = -4;
export const UNIT_AC_STEP_MIN = -40;
/** The fewest steps `k` may take. */
export const unitStepFloor = (k: keyof GmUnitUpgrades) => (k === "actions" ? 0 : k === "ac" ? UNIT_AC_STEP_MIN : UNIT_STEP_MIN);
/** A unit as the shop reads it: a kind of its own, its weights from its block (its attacks' held where they were once the
 * GM writes them), its written actions its ladder. */
export const optionOf = (u: GmUnit): Option => ({ variant: { id: u.id, rank: u.rank, weights: { ...weightsOf(u.base), ...u.attackWeights } }, role: u.role, ladder: u.base.actions?.length ?? 0 });
/** What it bought, with every action written for it in use — writing one is buying one. */
export const upgradesOf = (u: GmUnit): GmUnitUpgrades => ({ ...u.upgrades, actions: u.base.actions?.length ?? 0 });
/** A unit's numbers with `had` bought. Written attacks are what they are: no cap, and to-hit and damage steps don't apply. */
function numbersWith(u: GmUnit, had: GmUnitUpgrades, p: PartyMeasure): GroupNumbers {
  const n = groupNumbers({ upgrades: had }, optionOf(u), p);
  if (!u.written) return n;
  const w = writtenNumbers(u.base, p);
  return { ...n, ...w, actionDamage: Math.min(w.round * 1.25, TURN_CAP * p.heroHp) };
}
export const unitNumbers = (u: GmUnit, p: PartyMeasure) => numbersWith(u, upgradesOf(u), p);

/** One ordinary (not boss) unit against its own purse: what one body spends, what each next step adds, its numbers and CR. */
export function priceUnit(u: GmUnit, p: PartyMeasure, partyPool: number, tier: Tier): GmUnitPrice {
  const o = optionOf(u), n = unitNumbers(u, p), spent = unitThreat(n, p, partyPool), had = upgradesOf(u);
  const next = Object.fromEntries(UNIT_STEPS.map(k => [k, unitThreat(numbersWith(u, { ...had, [k]: had[k] + 1 }, p), p, partyPool) - spent])) as GmUnitPrice["next"];
  return { budget: unitPurse(o, p, partyPool, tier), spent, next, numbers: { hp: n.hp, ac: n.ac, hit: n.hit, dc: n.dc, attacks: n.attacks, round: Math.round(n.round) }, cr: unitCr(n, p) };
}
