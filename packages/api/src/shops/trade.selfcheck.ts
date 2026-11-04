// Check for weighing and carrying out a shop trade — `LLM_STUB=1 tsx src/shops/trade.selfcheck.ts` from packages/api.
// Pure: no storage. A fair buy weighs even, a short one comes up short, a stale pick or a trade they don't deal in is
// refused, a bought weapon is its own item, arrows stack by the pack, and what's sold in lands on the shelf.
import assert from 'node:assert';
import { Weapon, srdWeapon, type Character } from 'shared';
import { swapItems, swapStock, weigh } from './trade.ts';
import type { ShopPlace, ShopRecord } from './state.ts';

const place: ShopPlace = { slug: 's', name: 'The Forge', trades: ['smithy', 'bowyer'], lifestyle: 'Modest', priceModPct: 0, tier: 'town', seed: 'x' };
const sword = new Weapon({ ...srdWeapon('Greatsword'), id: 'my-sword', attackBonus: 1, runes: ['fire'] });
const rec = (): ShopRecord => ({ purseCp: 10000, purseDay: 0, stockWeek: 0, haggle: {}, stock: [
  { item: new Weapon(srdWeapon('Longsword')), qty: 1 },
  { item: { id: 'arrows', name: 'Arrow', description: '', quantity: 20, cost: 1, type: 'ammunition' }, qty: 3 },
] });
// Only the fields weigh and the swaps read; the rest of a Character doesn't matter here.
const char = { name: 'Vance', gold: 20, inventory: [sword, { ...new Weapon(srdWeapon('Dagger')), id: 'dagger' }], equipment: {} } as unknown as Character;

assert.deepStrictEqual(weigh(place, rec(), char, { give: [], giveCoins: { gold: 15 }, take: [{ itemId: 'longsword', qty: 1 }], takeCoins: {} }), { mine: 1500, theirs: 1500 });
// Coin for coin: 15 gp is fifteen gold pieces — the same worth in copper the character doesn't hold is refused.
assert.match(String(weigh(place, rec(), char, { give: [], giveCoins: { bronze: 1500 }, take: [{ itemId: 'longsword', qty: 1 }], takeCoins: {} })), /those coins/);
assert.match(String(weigh(place, rec(), char, { give: [], giveCoins: { gold: -1 } as never, take: [{ itemId: 'longsword', qty: 1 }], takeCoins: {} })), /no sense/);
assert.match(String(weigh(place, rec(), char, { give: [], giveCoins: { rubies: 1 } as never, take: [{ itemId: 'longsword', qty: 1 }], takeCoins: {} })), /no sense/);
// Selling the +1 runed greatsword: half of 500 gp.
assert.deepStrictEqual(weigh(place, rec(), char, { give: [{ itemId: 'my-sword', qty: 1 }], giveCoins: {}, take: [], takeCoins: {} }), { mine: 25000, theirs: 0 });
assert.match(String(weigh(place, rec(), char, { give: [], giveCoins: {}, take: [{ itemId: 'longsword', qty: 2 }], takeCoins: {} })), /no more/);
assert.match(String(weigh(place, rec(), char, { give: [], giveCoins: { gold: 50 }, take: [{ itemId: 'longsword', qty: 1 }], takeCoins: {} })), /those coins/);
assert.match(String(weigh({ ...place, trades: ['apothecary'] }, rec(), char, { give: [{ itemId: 'dagger', qty: 1 }], giveCoins: {}, take: [], takeCoins: {} })), /don't deal/);
// They can't pay out more than their purse plus what they're handed.
assert.match(String(weigh(place, rec(), char, { give: [{ itemId: 'my-sword', qty: 1 }], giveCoins: {}, take: [], takeCoins: { platinum: 20 } })), /only have/);

const r = rec();
const p = { give: [{ itemId: 'my-sword', qty: 1 }], giveCoins: {}, take: [{ itemId: 'longsword', qty: 1 }, { itemId: 'arrows', qty: 2 }], takeCoins: {} };
const { inventory, got } = swapItems(char.inventory ?? [], r, p);
assert.deepStrictEqual(got, ['Longsword', 'Arrow']);
assert.ok(!inventory.some(i => i.id === 'my-sword'));
assert.ok(inventory.some(i => i.id.startsWith('longsword-')), 'a bought weapon is its own item');
assert.strictEqual(inventory.find(i => i.id === 'arrows')?.quantity, 40, 'two packs of 20');
swapStock(r, char, p);
assert.strictEqual(r.stock.find(l => l.item.id === 'longsword')?.qty, 0);
assert.strictEqual(r.stock.find(l => l.item.id === 'arrows')?.qty, 1);
assert.ok(r.stock.some(l => l.item.id === 'my-sword' && l.qty === 1), 'the sold sword is on the shelf, runes and all');

console.log('trade selfcheck: OK');
