// A shop's own state (Max, 2026-11-04): its stock (limited, restocked weekly), its purse (finite, refilled daily) and
// where haggling stands with each player today. Kept in shops.json per campaign, keyed by place slug; rolled lazily the
// first time anyone opens the shop. Rules — goods, prices, haggling — are shared (shopGoods.ts, shopValue.ts).
import { ITEM_TEMPLATES, POTION_TEMPLATES, TRADES, baseRecipes, buyPriceCp, isSpecialAmmo, designCraft, designTool, itemFromDesign, type Recipe, buysItem, enabledSourceSet, isTrade, looseItems, seededRandom, sellPriceCp, spellEnabled, spellScroll, tradeGoods, type Character, type Item, type ShopProposal, type ShopView, type Trade, type TownTier } from 'shared';
import { listCharacters, readEntity, readManifest, readWorldMap, writeCampaignFile } from '@/storage.ts';
import { outsideMirror } from '@/storage/mirror.ts';
import { campaignWriteQueue, readCampaignFile } from '@/storageWorld.ts';
import { entityField, townTier } from '@/townMap.ts';
import { insideSlug } from '@/establishments/place.ts';
import { LIFESTYLES, PRICE_MOD, type Lifestyle } from '@/establishments/tables/shared.ts';
import { isTestBattle } from '@/testBattle/session.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { getConfig } from '@/storageConfig.ts';
import { toSlug } from '@/combat/dice.ts';
import { savedNpcTrade } from './npcTrade.ts';

const FILE = 'shops.json';
const DAY = 86400;

interface HaggleState { retries: number; locked: boolean; counter?: ShopProposal; last?: string; tradedAt?: number }
export interface ShopRecord {
  purseCp: number;
  purseDay: number;
  stockWeek: number;
  stock: { item: Item; qty: number }[];
  /** By character name. Reset each day. */
  haggle: Record<string, HaggleState>;
  /** Commissions being made here (rules/crafting.ts recipes), each collected by whoever ordered it. */
  orders?: { id: string; charId: string; label: string; item: Item; readyAtSecs: number }[];
}

/** Where a shop is and what it trades — read off its place's profile. */
/** `everything`: every line on the shelf, plenty of each (the Test Battle shop). */
/** `homebrew`: the Homebrew content source is on, so it carries our own lines (special ammunition) too. */
/** `individual`: one trader's own pack, not a shop (an NPC who trades, met outside a shop) — a few lines, a couple of
 * each, a quarter of the purse, nothing made to order. Keyed `npc:<slug>`, so the pack goes wherever they do. */
/** `at`: the place the group stood in when it was resolved — an individual's pack closes when the group walks off. */
export interface ShopPlace { slug: string; name: string; trades: Trade[]; lifestyle: Lifestyle; priceModPct: number; tier: TownTier; seed: string; everything?: true; homebrew?: boolean; individual?: true; at?: string }

/** The purse a shop starts each day with, in gp, by lifestyle; a city doubles it, a capital quadruples it. */
const PURSE_GP: Record<Lifestyle, number> = { Squalid: 20, Poor: 50, Modest: 150, Comfortable: 400, Wealthy: 1000, Aristocratic: 3000 };
const TIER_MULT: Record<TownTier, number> = { town: 1, city: 2, capital: 4 };
/** How many catalog lines one trader's pack holds in a week. */
const PACK_LINES = 6;

/** Admin Test Battle's shop (its stage's Shop button): every trade, every line, wherever the hero stands. */
const TEST_SHOP: ShopPlace = { slug: 'test-shop', name: 'The Test Counter', trades: [...TRADES], lifestyle: 'Aristocratic', priceModPct: 0, tier: 'capital', seed: 'test-shop', everything: true, homebrew: true };

/** Where the character's group stands: the place they're in (if any) and its town's tier. */
async function standing(cid: string, characterName: string) {
  const slug = await insideSlug(cid, characterName);
  const map = await readWorldMap(cid);
  const loc = slug ? map?.locations[slug] : undefined;
  // shortcut: out in the street (no place) a trader is priced as a town's, whatever the town; read the group's town if it matters.
  const tier: TownTier = map && loc?.parent ? townTier(map, loc.parent, await readEntity(cid, 'location', loc.parent)) : 'town';
  return { slug, map, loc, tier };
}
export const tierWhere = async (cid: string, characterName: string) => (await standing(cid, characterName)).tier;

/** The shop the character's group is standing in, or the pack of the trader they're dealing with (`keeper`) — null
 * when it's neither. Old equipment places with no Trades line trade their Kind. A trader standing in a shop adds their
 * trades to it, on the shop's own stock and purse: the shop wins (Max, 2026-11-26). */
export async function shopPlace(cid: string, characterName: string, keeper?: string): Promise<ShopPlace | null> {
  if (await isTestBattle(cid)) return TEST_SHOP;
  const { slug, map, loc, tier } = await standing(cid, characterName);
  if (!map) return null;
  const md = slug && loc ? await readEntity(cid, 'location', slug, ['profile']) : null;
  const own = keeper ? await savedNpcTrade(cid, keeper) : null;
  const homebrew = enabledSourceSet((await getConfig()).enabledSources).has('homebrew');
  const trades = tradesOf(md);
  if (slug && loc && trades.length) {
    const word = entityField(md, 'Lifestyle')?.split(' ')[0] as Lifestyle | undefined;
    const lifestyle = word && LIFESTYLES.includes(word) ? word : 'Modest';
    // shortcut: lines a visiting trader's trades rolled onto the shop stay on its shelf after they go (read as sold in); fine while traders seldom stand in shops.
    const all = [...new Set([...trades, ...(own?.trades ?? [])])];
    return { slug, name: loc.name, trades: all, lifestyle, priceModPct: PRICE_MOD[lifestyle], tier, seed: `${map.seed}:shop:${slug}`, homebrew, at: slug };
  }
  if (!keeper || !own?.trades.length) return null;
  const key = `npc:${toSlug(keeper)}`;
  return { slug: key, name: keeper, trades: own.trades, lifestyle: own.lifestyle, priceModPct: PRICE_MOD[own.lifestyle], tier, seed: `${map.seed}:shop:${key}`, homebrew, individual: true, ...(slug ? { at: slug } : {}) };
}

/** A place profile's trades: its Trades line, else its Kind when that's a trade. */
const tradesOf = (md: string | null): Trade[] => (entityField(md, 'Trades')?.split(/,\s*/) ?? [entityField(md, 'Kind')]).filter(isTrade);

/** What the place at `slug` trades — none for anything that isn't a shop. */
export const shopTrades = async (cid: string, slug: string): Promise<Trade[]> => tradesOf(await readEntity(cid, 'location', slug, ['profile']));

const today = async (cid: string) => Math.floor(((await readManifest(cid))?.worldTimeSecs ?? 43200) / DAY);

/** Special ammunition by how fancy the bowyer is: a Squalid or Poor one rarely has a given head and then a piece or
 * two; a Wealthy or Aristocratic one always has it, by the dozen in a capital. */
const SPECIAL_ODDS: Record<Lifestyle, number> = { Squalid: 0.2, Poor: 0.3, Modest: 0.5, Comfortable: 0.75, Wealthy: 1, Aristocratic: 1 };
const SPECIAL_MOST: Record<Lifestyle, number> = { Squalid: 1, Poor: 2, Modest: 3, Comfortable: 6, Wealthy: 10, Aristocratic: 15 };
function specialAmmoQty(rand: () => number, place: ShopPlace): number {
  if (rand() >= SPECIAL_ODDS[place.lifestyle]) return 0;
  const most = SPECIAL_MOST[place.lifestyle] + (place.tier === 'capital' ? 6 : place.tier === 'city' ? 3 : 0);
  return 1 + Math.floor(rand() * most);
}

/** The catalog lines on the shelf this week: all of them in a shop, a seeded handful in one trader's pack. */
export function shelfLines(place: ShopPlace, lines: Item[], week: number): Item[] {
  if (!place.individual) return lines;
  const pick = seededRandom(`${place.seed}:${week}:pack`);
  return lines.map(g => ({ g, r: pick() })).sort((a, b) => a.r - b.r).slice(0, PACK_LINES).map(({ g }) => g);
}

/** How many of a catalog line a shop has this week: dear things are rarer, and a bigger town has more of everything. */
export function rollQty(item: Item, place: ShopPlace, week: number): number {
  if (place.everything) return 99;
  if (place.individual) { const { individual: _, ...shop } = place; return Math.min(2, rollQty(item, shop, week)); }
  const rand = seededRandom(`${place.seed}:${week}:${item.id}`);
  if (isSpecialAmmo(item)) return specialAmmoQty(rand, place);
  const gp = item.cost ?? 0;
  const odds = gp >= 1000 ? [0.2, 0.4, 0.7] : gp >= 200 ? [0.5, 0.7, 0.9] : [1, 1, 1];
  const t = place.tier === 'capital' ? 2 : place.tier === 'city' ? 1 : 0;
  if (rand() >= odds[t]!) return 0;
  const most = gp >= 200 ? 2 : [3, 5, 8][t]!;
  return 1 + Math.floor(rand() * most);
}

const partySpells = async (cid: string) => (await listCharacters(cid)).flatMap(c => c.spells ?? []);

/** A Mystic's Spell Scrolls this week: a few of the spells the engine casts (a combat entry, not a reaction) from the enabled
 * content sources, more and higher in a bigger town — rollQty then makes the dear ones rare. The test counter has them all. */
async function mysticScrolls(place: ShopPlace, week: number): Promise<Item[]> {
  if (!place.trades.includes('mystic')) return [];
  const enabled = enabledSourceSet((await getConfig()).enabledSources);
  const pool = ALL_SPELLS.filter(s => s.combat && !s.combat.reactionTrigger && spellEnabled(s, enabled));
  if (place.everything) return pool.map(spellScroll);
  const rand = seededRandom(`${place.seed}:${week}:scrolls`);
  const t = place.tier === 'capital' ? 2 : place.tier === 'city' ? 1 : 0;
  const count = 4 + 3 * t;
  const top = [3, 5, 9][t]!; // a town's Mystic has nothing above level 3, a city's above 5
  return pool.filter(s => s.level <= top).map(s => ({ s, r: rand() })).sort((a, b) => a.r - b.r).slice(0, count).map(({ s }) => spellScroll(s));
}

/** Brings a record up to today: the purse refilled, a new week's stock (what was sold in stays), a material a party
 * member's new spell needs added, yesterday's haggling forgotten. */
async function freshen(cid: string, place: ShopPlace, rec: ShopRecord | undefined): Promise<ShopRecord> {
  const day = await today(cid), week = Math.floor(day / 7);
  const lines = [...tradeGoods(place.trades, await partySpells(cid)).filter(g => place.homebrew || !isSpecialAmmo(g)), ...await mysticScrolls(place, week), ...apothecaryPotions(place)];
  // The whole catalog, so last week's lines aren't kept as if sold in; one trader carries a new handful of it each week.
  const catalog = new Set(lines.map(g => g.id));
  const goods = shelfLines(place, lines, week);
  const out: ShopRecord = rec ?? { purseCp: 0, purseDay: -1, stockWeek: week, stock: [], haggle: {} };
  if (out.purseDay !== day) {
    out.purseCp = PURSE_GP[place.lifestyle] * TIER_MULT[place.tier] * 100 / (place.individual ? 4 : 1);
    out.purseDay = day;
    out.haggle = {};
  }
  if (out.stockWeek !== week) {
    // ponytail: last week's scrolls go with the week, a scroll a player sold in too — a stock line doesn't say which it was.
    out.stock = out.stock.filter(l => !catalog.has(l.item.id) && !l.item.scrollSpell && l.qty > 0);
    out.stockWeek = week;
  }
  for (const g of goods) if (!out.stock.some(l => l.item.id === g.id)) out.stock.push({ item: g, qty: rollQty(g, place, week) });
  return out;
}

/** Read-modify-write of one shop, one at a time per campaign — every trade goes through here, so two players can't
 * both buy the last one. `fn` returns its result; the record it was handed is saved. */
export async function withShop<T>(cid: string, place: ShopPlace, fn: (rec: ShopRecord) => Promise<T>): Promise<T> {
  return outsideMirror(() => campaignWriteQueue(cid, FILE)(async () => {
    const raw = await readCampaignFile(cid, FILE);
    const all = raw ? JSON.parse(raw) as Record<string, ShopRecord> : {};
    const rec = await freshen(cid, place, all[place.slug]);
    const result = await fn(rec);
    all[place.slug] = rec;
    await writeCampaignFile(cid, FILE, JSON.stringify(all));
    return result;
  }));
}

/** How many units a catalog line sells as one (20 arrows, 5 lockpicks); its price is for the lot. */
const PACKS = new Map(tradeGoods(TRADES, []).map(g => [g.id, g.quantity]));
export const packOf = (i: Item) => PACKS.get(i.id) ?? 1;
/** What the shop pays for one unit of a carried item — a pack item by the piece, rounded down. */
export const unitBuyCp = (place: ShopPlace, i: Item) => Math.floor(buyPriceCp(i, place.priceModPct) / packOf(i));

const slugId = (prefix: string, name: string) => `${prefix}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
/** The rune templates as recipes (a Flame Tongue, a Fire Rune): a Mystic makes them to order, as a smithy does its weapons. */
const RUNE_RECIPES: Recipe[] = ITEM_TEMPLATES.filter(t => t.base.kind === 'rune').map(t => {
  const id = slugId('design', t.name);
  const craft = designCraft(t)!; // every template is within the cap (magicItemPoints.selfcheck.ts)
  return { id, tab: 'equipment', name: t.name, tool: designTool(t), trades: ['mystic'], costGp: craft.gp, hours: craft.days * 8, make: () => itemFromDesign(t, id) };
});
/** The Alchemy templates an Apothecary or Herbalist brews to order — never a poison, which nobody brews over the counter. */
const POTION_RECIPES: Recipe[] = POTION_TEMPLATES.filter(t => t.group !== 'Poisons').map(t => {
  const id = slugId('potion', t.name);
  const craft = designCraft(t)!; // every template is within the cap (potionTemplates.selfcheck.ts)
  return { id, tab: 'consumables', name: t.name, tool: designTool(t), trades: ['apothecary', 'herbalist'], costGp: craft.gp, hours: craft.days * 8, make: () => itemFromDesign(t, id) };
});
/** What an Apothecary keeps on the shelf beside its healing potions: the Common and Uncommon templates that aren't healing
 * (the catalog's healing potions are) or poison. */
const apothecaryPotions = (place: ShopPlace): Item[] => !place.trades.includes('apothecary') ? [] : POTION_RECIPES
  .filter(r => { const t = POTION_TEMPLATES.find(x => x.name === r.name)!; return t.group !== 'Healing' && (t.rarity === 'Common' || t.rarity === 'Uncommon'); })
  .map(r => r.make());
const RECIPES = [...baseRecipes(), ...RUNE_RECIPES, ...POTION_RECIPES];
/** What a shop makes to order: every recipe whose supplies its trades sell, at its shop price, one day per 8 hours. */
export const commissionsAt = (place: ShopPlace) => place.individual ? [] : RECIPES.filter(r => r.trades.some(t => place.trades.includes(t)) && (!r.source || (r.source === 'homebrew' && place.homebrew)))
  .map(r => ({ recipe: r, recipeId: r.id, name: r.name, priceCp: sellPriceCp(r.make(), place.priceModPct), days: Math.ceil(r.hours / 8) }));

/** The shop as `char` sees it, at world time `nowSecs`. */
export function viewOf(place: ShopPlace, rec: ShopRecord, char: Character, keeper: string, nowSecs: number): ShopView {
  const h = rec.haggle[char.name];
  return {
    placeSlug: place.slug, placeName: place.name, keeper, trades: place.trades, priceModPct: place.priceModPct,
    purseCp: rec.purseCp,
    stock: rec.stock.filter(l => l.qty > 0).map(l => ({ item: l.item, qty: l.qty, priceCp: sellPriceCp(l.item, place.priceModPct) })),
    buys: Object.fromEntries(looseItems(char).filter(i => buysItem(place.trades, i)).map(i => [i.id, unitBuyCp(place, i)])),
    commissions: commissionsAt(place).map(({ recipeId, name, priceCp, days }) => ({ recipeId, name, priceCp, days })),
    orders: (rec.orders ?? []).filter(o => o.charId === char.id).map(o => ({ id: o.id, label: o.label, readyAtSecs: o.readyAtSecs, ready: o.readyAtSecs <= nowSecs })),
    haggle: { retries: h?.retries ?? 0, locked: h?.locked ?? false, ...(h?.counter?.giveCoins ? { counter: h.counter } : {}) /* one saved as a cp total, before coins were exact, lapses */, ...(h?.last ? { last: h.last } : {}), ...(h?.tradedAt ? { tradedAt: h.tradedAt } : {}) },
  };
}
