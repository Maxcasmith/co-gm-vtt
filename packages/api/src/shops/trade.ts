// Trading at a shop (Max, 2026-11-04): who has which shop open, and carrying out a proposal — what the player hands
// over (items, coin) against what they take. A trade goes through when the shopkeeper doesn't lose on it, or when it's
// the deal a haggle settled (haggle.ts). Everything is checked against the shop's record and the character inside one
// write each, so a stale screen or two players at once can't buy what's gone or spend what isn't there.
import { randomUUID } from 'node:crypto';
import { DENOMINATIONS, addCoins, payCoins, buysItem, coinText, coinsText, holdsCoins, isArmor, isContainer, isWeapon, lessCoins, looseItems, purseCp, sellPriceCp, type Character, type Coins, type Item, type ShopProposal } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { io, playerSocketIds } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { commissionsAt, packOf, shopPlace, tierWhere, unitBuyCp, viewOf, withShop, type ShopPlace, type ShopRecord } from './state.ts';
import { npcTrades } from './npcTrade.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { applyEffects } from '@/effects.ts';

/** Who has a shop open: character id → the place and who they're dealing with. In memory — a restart closes them. */
const open = new Map<string, { cid: string; slug: string; keeper: string; at?: string }>();

/** One of a kind: each bought one is its own item (its own legend, runes, name). Everything else stacks. */
const unique = (i: Item) => isWeapon(i) || isArmor(i) || isContainer(i) || !!i.spellcastingFocus || !!i.wandCore;


/** Each side of a proposal in cp, or why it can't be weighed (an item gone, more than there is, one they won't take). */
export function weigh(place: ShopPlace, rec: ShopRecord, char: Character, p: ShopProposal): { mine: number; theirs: number } | string {
  const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
  const coins = (c: unknown) => !!c && typeof c === 'object' && Object.entries(c).every(([d, n]) => DENOMINATIONS.includes(d as never) && whole(n));
  if (!coins(p.giveCoins) || !coins(p.takeCoins) || ![...p.give, ...p.take].every(x => whole(x.qty) && x.qty > 0)) return 'That offer makes no sense.';
  if (!p.give.length && !p.take.length) return 'Nothing to trade.';
  const carried = looseItems(char);
  const giveCp = purseCp(p.giveCoins), takeCp = purseCp(p.takeCoins);
  let mine = giveCp, theirs = takeCp;
  for (const g of p.give) {
    const item = carried.find(i => i.id === g.itemId);
    if (!item || g.qty > item.quantity) return 'You no longer have that.';
    if (!buysItem(place.trades, item)) return `They don't deal in ${item.name}.`;
    mine += unitBuyCp(place, item) * g.qty;
  }
  for (const t of p.take) {
    const line = rec.stock.find(l => l.item.id === t.itemId);
    if (!line || t.qty > line.qty) return 'They have no more of that.';
    theirs += sellPriceCp(line.item, place.priceModPct) * t.qty;
  }
  if (!holdsCoins(char, p.giveCoins)) return "You don't have those coins.";
  if (rec.purseCp + giveCp < takeCp) return `They only have ${coinText(rec.purseCp + giveCp)} to pay you.`;
  return { mine, theirs };
}

/** The character's inventory after the trade: given items out, taken ones in. */
export function swapItems(inventory: Item[], rec: ShopRecord, p: ShopProposal): { inventory: Item[]; got: string[] } {
  let inv = inventory.flatMap(i => {
    const g = p.give.find(x => x.itemId === i.id);
    if (!g) return [i];
    return i.quantity - g.qty > 0 ? [{ ...i, quantity: i.quantity - g.qty }] : [];
  });
  const got: string[] = [];
  for (const t of p.take) {
    const item = rec.stock.find(l => l.item.id === t.itemId)!.item; // weigh found it
    got.push(item.name);
    if (unique(item)) { for (let n = 0; n < t.qty; n++) inv.push({ ...item, id: `${item.id}-${randomUUID().slice(0, 8)}` }); continue; }
    const units = t.qty * item.quantity;
    inv = inv.some(i => i.id === item.id) ? inv.map(i => i.id === item.id ? { ...i, quantity: i.quantity + units } : i) : [...inv, { ...item, quantity: units }];
  }
  return { inventory: inv, got };
}

/** The shop's stock after the trade: taken lines down, given items on the shelf (a pack item sold by the piece isn't). */
export function swapStock(rec: ShopRecord, char: Character, p: ShopProposal): void {
  for (const t of p.take) rec.stock.find(l => l.item.id === t.itemId)!.qty -= t.qty; // weigh found every line
  for (const g of p.give) {
    const item = (char.inventory ?? []).find(i => i.id === g.itemId)!; // weigh found every given item
    if (packOf(item) > 1) continue;
    const line = !unique(item) && rec.stock.find(l => l.item.id === item.id);
    if (line) line.qty += g.qty;
    else rec.stock.push({ item: { ...item, quantity: 1 }, qty: g.qty });
  }
  rec.purseCp += purseCp(p.giveCoins) - purseCp(p.takeCoins);
}

/** The character's purse after the trade: the coins given out, the coins taken in — coin for coin. */
const purseAfter = (c: Character, p: ShopProposal): Required<Coins> => {
  const purse = addCoins(lessCoins(c, p.giveCoins), p.takeCoins);
  return { platinum: purse.platinum ?? 0, gold: purse.gold ?? 0, electrum: purse.electrum ?? 0, silver: purse.silver ?? 0, bronze: purse.bronze ?? 0 };
};

/** Carries out `p` inside a shop write. `deal`: a settled haggle — goes through though the shopkeeper loses on it.
 * Returns why it didn't, or null once done. */
export async function applyTrade(cid: string, place: ShopPlace, rec: ShopRecord, charId: string, p: ShopProposal, deal: boolean): Promise<string | null> {
  let refused: string | null = null, got: string[] = [], before: Character | null = null;
  const updated = await updateCharacter(cid, charId, c => {
    const w = weigh(place, rec, c, p);
    if (typeof w === 'string') { refused = w; return c; }
    if (!deal && w.mine < w.theirs) { refused = `${coinText(w.theirs - w.mine)} short.`; return c; }
    before = c;
    const swapped = swapItems(c.inventory ?? [], rec, p);
    got = swapped.got;
    return { ...c, ...purseAfter(c, p), inventory: swapped.inventory };
  });
  if (refused || !updated || !before) return refused ?? 'No such character.';
  swapStock(rec, before, p);
  (rec.haggle[updated.name] ??= { retries: 0, locked: false }).tradedAt = Date.now();
  const sid = playerSocketIds.get(charId);
  if (sid) {
    io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [], ...(got.length ? { received: got } : {}) });
    io.to(sid).emit('character:reward:update', { characterId: charId });
  }
  // `before` is set whenever the trade went through; weigh found every given item in it.
  const gave = [...p.give.map(g => (before!.inventory ?? []).find(i => i.id === g.itemId)!.name), ...(purseCp(p.giveCoins) ? [coinsText(p.giveCoins)] : [])];
  const took = [...got, ...(purseCp(p.takeCoins) ? [coinsText(p.takeCoins)] : [])];
  await postChat(cid, { text: `${updated.name} trades ${gave.join(', ') || 'nothing'} for ${took.join(', ') || 'nothing'} at ${place.name}.`, senderName: 'System', timestamp: Date.now() }, [updated.name]);
  return null;
}

/** Sends everyone with this shop open its new state. */
export async function refreshViewers(cid: string, place: ShopPlace, rec: ShopRecord): Promise<void> {
  for (const [charId, o] of open) {
    if (o.cid !== cid || o.slug !== place.slug) continue;
    const char = await getCharacter(cid, charId);
    const sid = playerSocketIds.get(charId);
    if (char && sid) io.to(sid).emit('shop:update', viewOf(place, rec, char, o.keeper, await getWorldTimeSecs(cid)));
  }
}

/** The shop open for `charId`, checked against where their group stands now — null when they've left it. */
export async function openShop(cid: string, charId: string): Promise<{ place: ShopPlace; keeper: string; char: Character } | null> {
  const o = open.get(charId);
  const char = o?.cid === cid ? await getCharacter(cid, charId) : null;
  const place = char && await shopPlace(cid, char.name, o!.keeper); // char is only set when o is
  if (!o || !char || !place || place.slug !== o.slug || place.at !== o.at) return null;
  return { place, keeper: o.keeper, char };
}

/** The classifier's `shop`: opens the shop the speaker's group is in, else the pack of the trader they're talking with
 * (`talking`) — whether that one trades is decided here the first time anyone asks (npcTrade.ts). Returns a line for
 * the DM, or null when it's no shop. */
export async function startShopping(cid: string, char: Character, keeper: string, openTab?: 'commission', talking?: boolean): Promise<string | null> {
  let place = await shopPlace(cid, char.name, keeper);
  if (!place && talking && (await npcTrades(cid, keeper, await tierWhere(cid, char.name))).length) place = await shopPlace(cid, char.name, keeper);
  if (!place) return null;
  open.set(char.id, { cid, slug: place.slug, keeper, ...(place.at ? { at: place.at } : {}) });
  const now = await getWorldTimeSecs(cid);
  const view = await withShop(cid, place, async rec => ({ ...viewOf(place, rec, char, keeper, now), ...(openTab ? { openTab } : {}) }));
  const sid = playerSocketIds.get(char.id);
  if (sid) io.to(sid).emit('shop:open', view);
  return `${char.name} looks over what ${keeper} has for sale — the game shows them the wares and prices, so don't list stock or name prices`;
}

/** Shuts the shop for everyone whose group is no longer standing in it (called when a group moves). */
export async function closeLeftShops(cid: string): Promise<void> {
  for (const [charId, o] of open) {
    if (o.cid !== cid || await openShop(cid, charId)) continue;
    open.delete(charId);
    const sid = playerSocketIds.get(charId);
    if (sid) io.to(sid).emit('shop:close');
  }
}

/** A plain trade from the overlay, or the shopkeeper's counter-offer taken. */
export async function trade(cid: string, charId: string, p: ShopProposal): Promise<string | null> {
  const at = await openShop(cid, charId);
  if (!at) return 'You are not in a shop.';
  return withShop(cid, at.place, async rec => {
    const h = rec.haggle[at.char.name];
    const deal = !!h?.counter && JSON.stringify(h.counter) === JSON.stringify(p);
    const refused = await applyTrade(cid, at.place, rec, charId, p, deal);
    if (!refused && h) delete h.counter;
    await refreshViewers(cid, at.place, rec);
    return refused;
  });
}

/** A commission (the shop overlay's Commission tab): pay the shop's price now; it's ready after the recipe's days of the
 * shopkeeper's work (8 hours a day) on the world clock, collected here. */
export async function commission(cid: string, charId: string, recipeId: string): Promise<string | null> {
  const at = await openShop(cid, charId);
  if (!at) return 'You are not in a shop.';
  const offer = commissionsAt(at.place).find(c => c.recipeId === recipeId);
  if (!offer) return `${at.keeper} doesn't make that.`;
  const now = await getWorldTimeSecs(cid);
  return withShop(cid, at.place, async rec => {
    let paid = false;
    await updateCharacter(cid, charId, c => {
      const purse = payCoins(c, offer.priceCp);
      paid = !!purse;
      return purse ? { ...c, ...purse } : c;
    });
    if (!paid) return `Not enough coin — ${offer.name} costs ${coinText(offer.priceCp)}.`;
    rec.purseCp += offer.priceCp;
    (rec.orders ??= []).push({ id: randomUUID(), charId, label: offer.name, item: offer.recipe.make(), readyAtSecs: now + offer.days * 86400 });
    const sid = playerSocketIds.get(charId);
    if (sid) io.to(sid).emit('character:reward:update', { characterId: charId });
    await postChat(cid, { text: `${at.char.name} commissions ${offer.name} from ${at.keeper} — ready in ${offer.days} day${offer.days === 1 ? '' : 's'}.`, senderName: 'System', timestamp: Date.now() }, [at.char.name]);
    await refreshViewers(cid, at.place, rec);
    return null;
  });
}

/** Collecting a finished commission: into the pack (a weapon or armour as its own item). */
export async function collect(cid: string, charId: string, orderId: string): Promise<string | null> {
  const at = await openShop(cid, charId);
  if (!at) return 'You are not in a shop.';
  const now = await getWorldTimeSecs(cid);
  return withShop(cid, at.place, async rec => {
    const order = rec.orders?.find(o => o.id === orderId && o.charId === charId);
    if (!order) return 'No such order here.';
    if (order.readyAtSecs > now) return `${order.label} isn't ready yet.`;
    rec.orders = rec.orders!.filter(o => o !== order);
    const item = isWeapon(order.item) || isArmor(order.item) ? { ...order.item, id: randomUUID() } : order.item;
    await applyEffects(cid, [{ type: 'inventory_add', player: at.char.name, items: [item] }], [at.char.name]);
    await refreshViewers(cid, at.place, rec);
    return null;
  });
}
