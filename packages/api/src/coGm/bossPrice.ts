import { DAMAGE_TYPES, MAX_WRITTEN, priceBoss, WRITTEN_DICE, trackOf, type BossBrick, type BossBuild, type BossParty, type BossPrice, type BossWeakness, type Character, type EnemyStatBlock, type GmBossDraft } from 'shared';
import { inflicts, measureParty, poolFor, type BossNumbers } from '../dungeon/bossBudget.ts';
import { fitToPurchase, settle, type BossMissing } from '../dungeon/bossKit.ts';
import { getPartyGroups } from '../partyGroups.ts';
import { listCharacters } from '../storage.ts';
import { GmRefusal } from './refusal.ts';

// The boss builder's Price (docs/CO-GM.md, chunk 2c). The same pool and prices a VDM boss is bought with
// (dungeon/bossBudget.ts), but the GM does the buying: any count of any brick, past the pool too — a score, not a limit.

/** What `bought` costs against `chars`, and the numbers it gives against them. */
export function priceFor(chars: Character[], bought: Record<BossBrick, number>, weakness?: BossWeakness): BossPrice {
  return purchase(chars, bought, weakness).price;
}

/** Attacks the GM wrote, checked before they're priced, saved or rolled: they reach the dice as they are. */
export function checkWritten(name: string, b: Pick<EnemyStatBlock, 'attacks' | 'multiattack'>): void {
  const whole = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  const dice = (v: unknown) => { const m = typeof v === 'string' ? WRITTEN_DICE.exec(v) : null; return !!m && whole(Number(m[1]), 1, MAX_WRITTEN.dice) && whole(Number(m[2]), 2, 100) && whole(Number(m[3] ?? 0), -MAX_WRITTEN.bonus, MAX_WRITTEN.bonus); };
  const typed = (v: unknown) => (DAMAGE_TYPES as readonly string[]).some(t => t.toLowerCase() === String(v).toLowerCase());
  if (!b.attacks.length || b.attacks.length > MAX_WRITTEN.attacks) throw new GmRefusal(`${name}: give it 1 to ${MAX_WRITTEN.attacks} attacks`);
  if (!whole(b.multiattack ?? 1, 1, MAX_WRITTEN.perTurn)) throw new GmRefusal(`${name}: attacks per turn must be 1 to ${MAX_WRITTEN.perTurn}`);
  for (const a of b.attacks) {
    const what = `${name}'s ${typeof a?.name === 'string' && a.name.trim() ? a.name : 'unnamed attack'}`;
    if (typeof a?.name !== 'string' || !a.name.trim() || a.name.length > 80) throw new GmRefusal(`${name}: every attack needs a name up to 80 characters`);
    if (!whole(a.bonus, -MAX_WRITTEN.bonus, MAX_WRITTEN.bonus)) throw new GmRefusal(`${what}: to-hit must be a whole number from -${MAX_WRITTEN.bonus} to ${MAX_WRITTEN.bonus}`);
    if (a.extra !== undefined && (!Array.isArray(a.extra) || a.extra.length >= MAX_WRITTEN.types)) throw new GmRefusal(`${what}: up to ${MAX_WRITTEN.types} damage types`);
    if (!dice(a.damage) || a.extra?.some(e => !dice(e?.damage))) throw new GmRefusal(`${what}: damage is dice like 2d6+3, up to ${MAX_WRITTEN.dice} dice`);
    if ((a.damageType !== undefined && !typed(a.damageType)) || a.extra?.some(e => !typed(e?.damageType))) throw new GmRefusal(`${what}: pick each damage type from the list`);
  }
}

/** `scale`: an encounter's difficulty on the boss's pool (encounterBudget.ts DIFFICULTY) — 1, Hard, is the pool itself. */
function purchase(chars: Character[], bought: Record<BossBrick, number>, weakness?: BossWeakness, scale = 1, written?: EnemyStatBlock): { price: BossPrice; build: BossBuild; n: BossNumbers } {
  if (!chars.length) throw new GmRefusal('There is no one to price it against');
  const party = measureParty(chars);
  // The pricing is shared (priceBoss), so Encounter Design's browser prices a boss live with the same math.
  const { price, got, n } = priceBoss(party, Math.round(poolFor(chars.map(c => c.level ?? 1)) * scale), inflicts(chars), bought, weakness, written);
  return { price, build: { pool: price.pool, refund: price.refund, bought: got, party, ...(written ? { written: true } : {}) }, n };
}

/** A boss with a name and at least one attack: what the builder may price or save. */
export function checkDraft(draft: unknown): GmBossDraft {
  const d = draft as GmBossDraft;
  const b = d?.boss as EnemyStatBlock | undefined;
  if (!b || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw new GmRefusal('The boss needs a name up to 80 characters');
  if (!Array.isArray(b.attacks)) throw new GmRefusal('The boss needs its attacks');
  if (!d.bought || typeof d.bought !== 'object') throw new GmRefusal('Nothing bought');
  if (d.written) checkWritten(b.name, b);
  return d;
}

/** The builder's Price button: the price, and the boss fitted to what was bought against that party (its numbers set,
 * its pieces' dice fitted, extra written pieces kept spare). The only thing that reprices a boss. */
export async function priceDraft(cid: string, draft: unknown, scale = 1): Promise<{ price: BossPrice; boss: EnemyStatBlock; missing: BossMissing }> {
  const { price, missing, fitted } = await draftPurchase(cid, draft, scale);
  return { price, missing, boss: settle({ ...fitted, isBoss: true, kitStage: 'built', cr: price.cr }) };
}

/** A draft priced: the checked draft, its purchase against its party, the boss fitted to it and what's still unwritten. */
export async function draftPurchase(cid: string, draft: unknown, scale = 1): Promise<{ d: GmBossDraft; price: BossPrice; build: BossBuild; n: BossNumbers; fitted: EnemyStatBlock; missing: BossMissing }> {
  const d = checkDraft(draft);
  const { price, build, n } = purchase(await partyFor(cid, d.party), d.bought, d.weakness, scale, d.written ? d.boss : undefined);
  const fit = fitToPurchase({ ...d.boss, ...(d.weakness ? { weakness: d.weakness } : {}) }, build, n, (build.bought.lair ?? 0) > 0);
  return { d, price, build, n, fitted: fit.boss, missing: fit.missing };
}

/** The characters a boss is priced against: the whole party, or one current group. */
export async function partyFor(cid: string, who: BossParty | undefined): Promise<Character[]> {
  const chars = await listCharacters(cid);
  if (!who || who.kind === 'all') return chars;
  const groups = await getPartyGroups(cid);
  return chars.filter(c => trackOf(groups, c.name) === who.track);
}

/** The groups a boss can be priced against: each current group with anyone in it, and who. */
export async function partyGroupsFor(cid: string): Promise<{ track: string; members: string[] }[]> {
  const [chars, groups] = await Promise.all([listCharacters(cid), getPartyGroups(cid)]);
  return groups.tracks.map(track => ({ track, members: chars.filter(c => trackOf(groups, c.name) === track).map(c => c.name) })).filter(g => g.members.length);
}
