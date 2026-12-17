import type { BossWeakness, EnemyStatBlock, PartyMeasure } from "../types/combat.ts";
import { BOSS_BRICKS, type BossBrick, type BossPrice } from "../types/gmBoss.ts";
import { CR_XP, crSpace, hitOn, threatCr, writtenNumbers } from "./threat.ts";

// A boss's point-buy prices and the fight its bricks make (api dungeon/bossBudget.ts holds the party measure, the shop
// and the calibration). Shared so Encounter Design prices a boss live in the browser with the VDM's own math.

type Brick = BossBrick;

/** base and k price the nth unit at base × n^k; value is what one is worth to the boss; cap is the most it can have.
 * A setback comes with the moveset it moves to (combat/setback.ts: one per setback). A legendary action point is cheaper
 * the bigger the party (`perHero`: × 4 / their size) — more turns between its own to spend points in, the one-boss-
 * against-many correction. Tuning knobs. */
export const BOSS_BRICK_PRICES: Record<Brick, { base: number; k: number; value: number; cap?: number; stat?: true; perHero?: true; legendary?: true }> = {
  hp: { base: 2, k: 1.45, value: 1.1, stat: true },
  ac: { base: 10, k: 1.9, value: 1.28, stat: true },
  hit: { base: 10, k: 1.9, value: 1.26, stat: true },
  dmg: { base: 12, k: 1.6, value: 1.76, stat: true },
  resist: { base: 80, k: 2.5, value: 1.4, cap: 2, stat: true },
  action: { base: 150, k: 2.0, value: 5.0, cap: 3 },
  setpiece: { base: 260, k: 1.9, value: 7.0, cap: 3 },
  setback: { base: 380, k: 1.9, value: 10.6, cap: 3 },
  // Bought from their own tenth of the pool, and paid for again out of its regular damage (TRADE) — Max, 2026-10-23.
  legendary: { base: 250, k: 2.0, value: 4.0, cap: 3, perHero: true, legendary: true },
  lres: { base: 80, k: 2.0, value: 2.0, cap: 3, legendary: true },
  lair: { base: 80, k: 2.0, value: 5.0, cap: 2, legendary: true },
};
/** The pool's three purses (Max, 2026-10-23: "knock 5% off each and add a final 10% for lair and legendary actions"):
 * its numbers 35%, legendary and lair 10%, its other features the rest — so a feature coming into reach never takes
 * points out of its HP or damage. What one purse can't spend goes on to the next. */
export const BOSS_SHARES = { stat: 0.35, legendary: 0.1 };

/** The nth unit of a brick, at this pool and party size. */
export const brickCost = (b: Brick, n: number, pool: number, size = 4) =>
  Math.ceil(BOSS_BRICK_PRICES[b].base * (BOSS_BRICK_PRICES[b].stat ? pool / 1200 : 1) * (BOSS_BRICK_PRICES[b].perHero ? 4 / Math.max(1, size) : 1) * n ** BOSS_BRICK_PRICES[b].k);

/** What buying `got` cost, brick by brick, at `pool`. Part of a brick (written attacks, attackBricks) costs that part of it. */
export function spentOn(got: Record<Brick, number>, pool: number, size = 4): Record<Brick, number> {
  const cost = (b: Brick, n: number) => Array.from({ length: Math.ceil(n) }, (_, i) => brickCost(b, i + 1, pool, size) * Math.min(1, n - i)).reduce((t, c) => t + c, 0);
  return Object.fromEntries((Object.keys(got) as Brick[]).map(b => [b, Math.round(cost(b, got[b]))])) as Record<Brick, number>;
}

/** Its whole round of attacks, at most this many of one hero's HP: they can all land on the same one, so a big party's
 * boss can't put a big party's worth of damage into one hero a turn. ponytail: a big party is under-threatened as a
 * result (six heroes: 55-80% of their HP over the fight, 2026-10-23) — legendary actions are the answer, phase 2. */
const ROUND_CAP = 0.9;
/** How much more of a lone hero's HP their boss deals a round. Tuning knob. */
export const BOSS_SOLO = 1.5;
/** What each lair action and legendary point takes off its regular damage — they're extra turns of damage, so a boss
 * that buys them hits a little softer the rest of the time. 10% of the pool alone barely moved its threat (the rising
 * cost curve: the last points bought are the dearest), so they pay out of its strength too. Calibrated 2026-10-23:
 * 2019/2100 on the 15-question checklist (every party size 1-6 and the modelled four). Tuning knobs. */
export const BOSS_TRADE = { lair: 0.25, legendary: 0.1 };

/** What its lair and legendary points leave of its regular damage. */
const tradedOf = (got: Record<Brick, number>) => 1 - BOSS_TRADE.lair * got.lair - BOSS_TRADE.legendary * got.legendary;
const soloOf = (p: PartyMeasure) => (p.size <= 1 ? BOSS_SOLO : 1);
type Written = ReturnType<typeof writtenNumbers>;

/** What written attacks come to in To-hit and Damage bricks, so they're paid for on the same rising curve: the bricks that
 * would have bought them, lair and legendary points' share of its damage added back. Weaker than it comes costs nothing
 * and gives nothing back. */
const attackBricks = (w: Written, got: Record<Brick, number>, p: PartyMeasure): Pick<Record<Brick, number>, "hit" | "dmg"> => ({
  hit: Math.max(0, w.hit - Math.round(p.ac - 11)),
  dmg: Math.max(0, (w.round / Math.max(0.1, tradedOf(got)) / (p.hp * soloOf(p)) - 0.10) / 0.025),
});

/** What was bought, as numbers against this party. Its round is split into attacks no bigger than 40% of a hero's HP;
 * an action or set piece hits one hero for at most 45% of theirs — a big move, never a one-shot. `written`: attacks the
 * GM wrote, as they are. */
export function toNumbers(got: Record<Brick, number>, p: PartyMeasure, written?: Written) {
  // Against a lone hero its round counts for more of their HP: its areas catch one, not two, and its legendary points
  // come four times dear (perHero) — solo bosses dealt 45-79% against the 80-130% asked; two and three heroes were in
  // band already (calibrate, 2026-10-29).
  const round = written?.round ?? Math.min(p.hp * (0.10 + 0.025 * got.dmg) * soloOf(p), ROUND_CAP * p.heroHp) * tradedOf(got);
  return {
    hp: Math.round(p.dpr * (1.2 + 0.12 * got.hp)),
    ac: Math.round(p.hit + 7 + got.ac),
    hit: written?.hit ?? Math.round(p.ac - 11 + got.hit),
    dc: written?.dc ?? Math.round(p.save + 9 + got.hit),
    round,
    attacks: written?.attacks ?? Math.max(1, Math.min(4, Math.ceil(round / (0.4 * p.heroHp)))),
    actionDamage: Math.min(round * 0.75, 0.45 * p.heroHp),
    setPieceDamage: Math.min(round * 1.25, 0.45 * p.heroHp),
    resistances: got.resist, actions: got.action, setPieces: got.setpiece, setbacks: got.setback,
    legendary: got.legendary, legendaryResistance: got.lres, lairActions: got.lair,
    // Its room lands at once, every round, untelegraphed — a nudge, not a second set piece (as D&D's lair actions are
    // mostly control): a tenth of a hero's HP.
    lairDamage: Math.min(round * 0.3, 0.1 * p.heroHp),
    wards: p.wards ?? {},
  };
}
export type BossNumbers = ReturnType<typeof toNumbers>;

/** How the fight should go on average: rounds it lasts, the share of the party's HP it deals, its average turn on one
 * hero. Averages only — the calibration's model, not a simulation. */
export function expectFight(b: BossNumbers, p: PartyMeasure) {
  const pHit = hitOn(p.hit, b.ac);
  // A setback's temp HP and healing; a legendary resistance shrugging off a control spell; legendary moves stepping out
  // of the press — each a share of its HP, a move worth more the more heroes there are to crowd it.
  const ehp = b.hp * (1 + 0.1 * b.setbacks + 0.04 * b.legendaryResistance + 0.03 * b.legendary * (p.size / 4));
  const rounds = ehp / (p.dpr * pHit * (1 - 0.1 * b.resistances));
  const bHit = hitOn(b.hit, p.ac);
  const fail = Math.max(0.05, Math.min(0.95, (b.dc - p.save - 1) / 20));
  const saveAvg = fail + (1 - fail) / 2;
  // Its action takes its attacks' place on up to half its turns; set pieces cycle, one landing about every 2 rounds. An
  // area catches about 2 heroes (a set piece, telegraphed, 1.5) — never more than there are.
  const f = Math.min(0.5, b.actions / 3);
  const late = 1 + 0.1 * b.setbacks; // a setback and its moveset, over the second half
  // Legendary points: a strike once between its turns, a second point most often a cast off recharge (a third a move).
  const legendary = (b.legendary ? (b.round / b.attacks) * bHit : 0) + (b.legendary >= 2 ? 0.3 * b.actionDamage * saveAvg : 0);
  // Its room, every round, on about two heroes.
  const lair = b.lairActions ? b.lairDamage * Math.min(2, p.size) * saveAvg * (1 + 0.1 * (b.lairActions - 1)) : 0;
  const dpr = (b.round * bHit * (1 - f) + f * b.actionDamage * Math.min(2, p.size) * saveAvg
    + (b.setPieces ? (b.setPieceDamage * Math.min(1.5, p.size) * saveAvg * 0.5) / 2 * (1 + 0.1 * (b.setPieces - 1)) : 0) + legendary + lair) * late;
  // Focusing one hero: its attacks, a set piece landing on them, and a legendary strike after their turn.
  const focus = b.round * bHit + (b.setPieces ? b.setPieceDamage * saveAvg : 0) + (b.legendary ? (b.round / b.attacks) * bHit : 0);
  return { rounds, share: (dpr * rounds) / p.hp, pHit, bHit, fail, focus, dpr };
}

/**
 * The CR its whole threat matches (crSpace), so everything keyed to a boss's CR — the XP it gives, its setbacks' sizes,
 * DCs and reinforcements, its loot, talking it down, a nemesis's return — reads what it really is. Whole threat: its HP
 * with what setbacks and legendary resistance add, and every damage it deals in an average round before hit chances
 * (as the CR table counts it) — attacks, actions, set pieces, legendary strikes, lair — from the fight model. Its basic
 * attacks alone read a level 10 boss as CR 4; this reads CR 13, the 2024 DMG's High budget for four level 10s.
 */
export function effectiveCr(n: BossNumbers, party: PartyMeasure): number {
  const f = expectFight(n, party);
  const hp = n.hp * (1 + 0.1 * n.setbacks + 0.04 * n.legendaryResistance);
  const dpr = f.dpr / f.bHit;
  const off = (cr: number) => { const s = crSpace(cr); return Math.abs(Math.log(hp / s.hp)) + Math.abs(Math.log(dpr / Math.max(1, s.dpr))); };
  return CR_XP.map(([cr]) => cr).filter(cr => cr >= 0.125).reduce((a, b) => (off(b) < off(a) ? b : a));
}

/**
 * The points its weakness gives back, priced against the party that will exploit it — worth nothing if they can't:
 *  - double damage from a type: what that does to its HP against them (their share of that type, half its stat purse);
 *  - a condition it barely resists: a fixed share, only if one of them can lay it (`inflicts`: the conditions they can);
 *  - a part that breaks easily: a fixed share. ponytail: flat — its worth turns on what the part holds, which isn't
 *    built yet; price by the part's held attack once holds come before the budget.
 * Never more than a quarter of the pool.
 */
export function weaknessRefund(weakness: BossWeakness | undefined, party: PartyMeasure, inflicts: readonly string[], pool: number): number {
  if (!weakness) return 0;
  const share = weakness.kind === "vulnerability" ? (party.damageTypes[weakness.damageType] ?? 0) * BOSS_SHARES.stat * 0.5
    : weakness.kind === "condition" ? (inflicts.includes(weakness.condition) ? 0.08 : 0)
    : 0.06;
  return Math.round(pool * Math.min(0.25, share));
}

/** What `bought` costs out of a party's pool (`basePool`: poolFor their levels, already scaled by the fight's
 * difficulty) plus what its weakness gives back, and the numbers it gives against them. A score, never a limit. `written`: its
 * block, when the GM wrote its attacks — they cost the To-hit and Damage they come to, not what was bought. */
export function priceBoss(party: PartyMeasure, basePool: number, inflicts: readonly string[], bought: Partial<Record<Brick, number>>, weakness?: BossWeakness, written?: Pick<EnemyStatBlock, "attacks" | "multiattack">): { price: BossPrice; got: Record<Brick, number>; n: BossNumbers } {
  const refund = weaknessRefund(weakness, party, inflicts, basePool);
  const pool = basePool + refund;
  const got = Object.fromEntries(BOSS_BRICKS.map(b => [b, Math.max(0, Math.floor(Number(bought?.[b]) || 0))])) as Record<Brick, number>;
  const w = written && writtenNumbers(written, party);
  const each = spentOn({ ...got, ...(w ? attackBricks(w, got, party) : {}) }, pool, party.size);
  const spent = BOSS_BRICKS.reduce((t, b) => t + each[b], 0);
  const n = toNumbers(got, party, w), fight = expectFight(n, party);
  const price: BossPrice = {
    pool, refund, spent, left: pool - spent, spentOn: each,
    next: Object.fromEntries(BOSS_BRICKS.map(b => [b, brickCost(b, got[b] + 1, pool, party.size)])) as Record<Brick, number>,
    numbers: { hp: n.hp, ac: n.ac, hit: n.hit, dc: n.dc, attacks: n.attacks, round: Math.round(n.round), actionDamage: Math.round(n.actionDamage), setPieceDamage: Math.round(n.setPieceDamage), lairDamage: Math.round(n.lairDamage) },
    cr: threatCr(fight.dpr * fight.rounds, party, 0.125), partySize: party.size,
  };
  return { price, got, n };
}
