import { priceBoss, trackOf, type BossBrick, type BossBuild, type BossParty, type BossPrice, type BossWeakness, type Character, type EnemyStatBlock, type GmBossDraft } from 'shared';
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

/** `scale`: an encounter's difficulty on the boss's pool (encounterBudget.ts DIFFICULTY) — 1, Hard, is the pool itself. */
function purchase(chars: Character[], bought: Record<BossBrick, number>, weakness?: BossWeakness, scale = 1): { price: BossPrice; build: BossBuild; n: BossNumbers } {
  if (!chars.length) throw new GmRefusal('There is no one to price it against');
  const party = measureParty(chars);
  // The pricing is shared (priceBoss), so Encounter Design's browser prices a boss live with the same math.
  const { price, got, n } = priceBoss(party, Math.round(poolFor(chars.map(c => c.level ?? 1)) * scale), inflicts(chars), bought, weakness);
  return { price, build: { pool: price.pool, refund: price.refund, bought: got, party }, n };
}

/** A boss with a name and at least one attack: what the builder may price or save. */
export function checkDraft(draft: unknown): GmBossDraft {
  const d = draft as GmBossDraft;
  const b = d?.boss as EnemyStatBlock | undefined;
  if (!b || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw new GmRefusal('The boss needs a name up to 80 characters');
  if (!Array.isArray(b.attacks)) throw new GmRefusal('The boss needs its attacks');
  if (!d.bought || typeof d.bought !== 'object') throw new GmRefusal('Nothing bought');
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
  const { price, build, n } = purchase(await partyFor(cid, d.party), d.bought, d.weakness, scale);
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
