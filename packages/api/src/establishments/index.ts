// Establishments — the ordinary buildings of a town, rolled on the spot when the party looks around or walks into one
// nobody generated. Every roll is seeded (campaign seed + place slug), so a place rolls the same way every time; the
// result is written once as the place's profile and never re-rolled. Only the vibe changes: it's rolled per band of the
// day (vibeAt), from the same seed, so nothing about it is stored and walking out and straight back in finds it unchanged.
import { EQUIPMENT_TRADES, seededRandom, type TownTier, type Trade } from 'shared';
import { roll, rollDice, rowFor, type Rand } from './roll.ts';
import { BANDS, CLOSED, HOOK, INN_STAY, LIFESTYLE, LIFESTYLES, MEAL, PRICE_MOD, SHARED_TABLES, CONDITION, SECURITY, TIER_BONUS, bandOf, type Band, type EstablishmentType, type Lifestyle } from './tables/shared.ts';
import { LODGING } from './tables/lodging.ts';
import { TRADE } from './tables/trade.ts';
import { SPECIALTY } from './tables/specialty.ts';
import { FOOD } from './tables/food.ts';
import { SERVICES } from './tables/services.ts';
import { CIVIC } from './tables/civic.ts';
import { INDUSTRY } from './tables/industry.ts';
import { HOMES } from './tables/homes.ts';

/** Homes last, so a tie in typeOf goes to the trade over the home. */
export const TYPES: readonly EstablishmentType[] = [...LODGING, ...FOOD, ...TRADE, ...SPECIALTY, ...SERVICES, ...CIVIC, ...INDUSTRY, ...HOMES];

export const typeById = (type: string): EstablishmentType | undefined => TYPES.find(e => e.type === type);
/** The type the words name — a player's "the bakery", world gen's "coaching inn". Undefined for "that building". The
 * longest keyword match wins ("townhouse" over "house", "boarding house" over "house"); a tie goes to the earlier type. */
export function typeOf(words: string | undefined): EstablishmentType | undefined {
  let best: EstablishmentType | undefined, length = 0;
  for (const e of TYPES) {
    const hit = words?.match(e.keywords)?.[0].length ?? 0;
    if (hit > length) [best, length] = [e, hit];
  }
  return best;
}
export const labelOf = (e: EstablishmentType) => e.type.replace(/-/g, ' ');

/** A building nobody named: weighted by how common each type is (homes most). */
export function randomType(rand: Rand): EstablishmentType {
  let n = rand() * TYPES.reduce((s, e) => s + e.weight, 0);
  return TYPES.find(e => (n -= e.weight) < 0) ?? TYPES[TYPES.length - 1]!;
}

export interface Establishment {
  type: string;
  lifestyle: Lifestyle;
  /** [table name, result] in roll order. */
  facts: Array<[string, string]>;
  hook?: string;
  /** An equipment shop's trades (smithy / armourer / bowyer, any mix, its own Kind always): what it sells and buys. */
  trades?: Trade[];
}

const cp = (amount: number, unit: string) => amount * ({ cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }[unit] ?? 1);
/** 137 → "1 gp 3 sp 7 cp", rounded coarser as it grows (whole sp past a gold piece, whole gp past ten). */
export function coins(total: number): string {
  const c = total >= 1000 ? Math.round(total / 100) * 100 : total >= 100 ? Math.round(total / 10) * 10 : Math.max(1, Math.round(total));
  return [[Math.floor(c / 100), 'gp'], [Math.floor((c % 100) / 10), 'sp'], [c % 10, 'cp']].filter(([n]) => n).map(([n, u]) => `${n} ${u}`).join(' ');
}

/** `{inn}` / `{meal}` → the RAW price for the lifestyle; `{5 sp}` → scaled by its PRICE_MOD. */
export const priced = (text: string, life: Lifestyle) =>
  text.replace(/\{inn\}/g, INN_STAY[life]).replace(/\{meal\}/g, MEAL[life])
    .replace(/\{(\d[\d,]*(?:\.\d+)?) ?(cp|sp|ep|gp|pp)\}/g, (_, n: string, u: string) => coins(cp(Number(n.replace(/,/g, '')), u) * (1 + PRICE_MOD[life] / 100)));

export function rollEstablishment(seed: string, type: EstablishmentType, tier: TownTier): Establishment {
  const rand = seededRandom(seed);
  const [lo, hi] = (type.lifestyle ?? ['Squalid', 'Aristocratic']).map(l => LIFESTYLES.indexOf(l));
  const rolled = LIFESTYLES.indexOf(roll(LIFESTYLE, rand, TIER_BONUS[tier])[0] as Lifestyle);
  const lifestyle = LIFESTYLES[Math.min(hi!, Math.max(lo!, rolled))]!;
  const offset = LIFESTYLES.indexOf(lifestyle) - 2;
  const facts: Array<[string, string]> = [];
  for (const table of [...SHARED_TABLES, ...type.tables]) {
    const bonus = table === CONDITION || table === SECURITY ? offset : 0;
    facts.push([table.name, roll(table, rand, bonus).map(r => priced(r, lifestyle)).join('; ')]);
  }
  const hook = rollDice('2d6', rand) >= 10 ? roll(HOOK, rand)[0] : undefined;
  // Its own seed, so places rolled before trades existed keep every other fact.
  const tradeRand = seededRandom(`${seed}:trades`);
  const trades = EQUIPMENT_TRADES.includes(type.type as Trade)
    ? EQUIPMENT_TRADES.filter(t => t === type.type || tradeRand() < 0.25)
    : undefined;
  return { type: type.type, lifestyle, facts, ...(hook ? { hook } : {}), ...(trades ? { trades } : {}) };
}

const fact = (e: Establishment, name: string) => e.facts.find(([n]) => n === name)?.[1];

/** What anyone in the street sees: the trade, the state of it, the sign and one detail. For "you see X, Y, Z". */
export function exterior(e: Establishment): string {
  const type = typeById(e.type);
  return [`a ${type ? labelOf(type) : e.type} (${e.lifestyle.toLowerCase()})`, fact(e, 'Condition'), fact(e, 'Sign'), fact(e, 'Out front')]
    .filter(Boolean).join(' — ');
}

/** The place's profile part. The intro (players may read it) is the outside only; everything else is DM Notes. */
export function renderProfile(e: Establishment, name: string, town: string): string {
  return [
    `# ${name}`,
    '',
    `${exterior(e).replace(/^a/, 'A')}.`,
    '',
    '## DM Notes',
    [`**Kind:** ${e.type}`, `**In:** [[${town}]]`, `**Lifestyle:** ${e.lifestyle} (prices ${PRICE_MOD[e.lifestyle] >= 0 ? '+' : ''}${PRICE_MOD[e.lifestyle]}%)`, ...(e.trades ? [`**Trades:** ${e.trades.join(', ')}`] : [])].join(' | '),
    'Rolled on the establishment tables — play it as written. Name its people as you like; prices are already set.',
    'It has no name yet — name it in the narration and emit [[PLACE_NAME:the name]] once.',
    ...e.facts.map(([n, v]) => `- **${n}:** ${v}`),
    ...(e.hook ? [`- **Hook (secret):** ${e.hook}`] : []),
    '',
  ].join('\n');
}

/** The mood inside right now. Same place + same day + same band = same vibe. Shut outside its hours. */
export function vibeAt(seed: string, type: EstablishmentType, worldTimeSecs: number): { band: Band; vibe: string } {
  const hour = Math.floor((worldTimeSecs % 86400) / 3600);
  const band = bandOf(hour);
  const rand = seededRandom(`${seed}:vibe:${Math.floor(worldTimeSecs / 86400)}:${band}`);
  const [from, to] = type.hours ?? [0, 24];
  const open = from <= to ? hour >= from && hour < to : hour >= from || hour < to;
  if (!open) return { band, vibe: roll(CLOSED, rand)[0]! };
  return { band, vibe: rowFor(type.vibe, rollDice(type.vibe.dice, rand, type.busy[BANDS.indexOf(band)]))[2] };
}
