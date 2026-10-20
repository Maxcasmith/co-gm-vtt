// Establishment tables — the dice side. A table is rolled with XdY (X ≥ 2, so the middle rows come up most:
// the likeliest result sits in the middle of the range, the rare ones at the ends) and every roll is seeded,
// so the same place always rolls the same way.

/** [from, to, result] — inclusive range on the table's dice total. */
export type Row = readonly [from: number, to: number, text: string];

export interface Table {
  name: string;
  /** 'XdY' or 'XdY+Z'. */
  dice: string;
  rows: readonly Row[];
  /** Roll this many different results (products on the shelf, rooms in the house). Default 1. */
  picks?: number;
}

export type Rand = () => number;

export const table = (name: string, dice: string, rows: Row[], picks?: number): Table => ({ name, dice, rows, ...(picks ? { picks } : {}) });

/** Lowest and highest total the dice can show. */
export function diceRange(dice: string): [number, number] {
  const m = dice.match(/^(\d+)d(\d+)(?:([+-])(\d+))?$/);
  if (!m) throw new Error(`bad dice "${dice}"`);
  const [n, sides, mod] = [Number(m[1]), Number(m[2]), (m[3] === '-' ? -1 : 1) * Number(m[4] ?? 0)];
  return [n + mod, n * sides + mod];
}

export function rollDice(dice: string, rand: Rand, bonus = 0): number {
  const [, n, sides, sign, mod] = dice.match(/^(\d+)d(\d+)(?:([+-])(\d+))?$/)!;
  let total = (sign === '-' ? -1 : 1) * Number(mod ?? 0) + bonus;
  for (let i = 0; i < Number(n); i++) total += 1 + Math.floor(rand() * Number(sides));
  return total;
}

/** The row a total lands on — clamped to the table's ends, so a bonus can push past them. */
export function rowFor(table: Table, total: number): Row {
  const rows = table.rows;
  return rows.find(r => total >= r[0] && total <= r[1]) ?? (total < rows[0]![0] ? rows[0]! : rows[rows.length - 1]!);
}

/** One roll, or `picks` different ones (re-rolled on a repeat). */
export function roll(table: Table, rand: Rand, bonus = 0): string[] {
  const want = Math.min(table.picks ?? 1, table.rows.length);
  const got: Row[] = [];
  for (let tries = 0; got.length < want && tries < want * 20; tries++) {
    const row = rowFor(table, rollDice(table.dice, rand, bonus));
    if (!got.includes(row)) got.push(row);
  }
  return got.map(r => r[2]);
}

/** Authoring check: rows cover the dice range exactly, in order, no gaps or overlaps. Empty = fine. */
export function tableProblems(table: Table): string[] {
  const [lo, hi] = diceRange(table.dice);
  const out: string[] = [];
  if (Number(table.dice.split('d')[0]) < 2) out.push(`${table.name}: ${table.dice} is a flat die — use 2 or more`);
  let next = lo;
  for (const [from, to, text] of table.rows) {
    if (from !== next || to < from) out.push(`${table.name}: row "${text}" is ${from}-${to}, expected to start at ${next}`);
    if (!text.trim()) out.push(`${table.name}: empty row at ${from}`);
    next = to + 1;
  }
  if (next !== hi + 1) out.push(`${table.name}: rows end at ${next - 1}, dice reach ${hi}`);
  return out;
}
