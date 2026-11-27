// Check for one trader's pack (an NPC who trades outside a shop) — `LLM_STUB=1 tsx src/shops/npcShop.selfcheck.ts` from
// packages/api. Pure: no storage. A pack carries a seeded handful of its trade's lines, the same handful all week, at
// most two of each, and makes nothing to order; the same trade as a shop has the whole catalog.
import assert from 'node:assert';
import { tradeGoods } from 'shared';
import { commissionsAt, rollQty, shelfLines, type ShopPlace } from './state.ts';

const shop: ShopPlace = { slug: 'general', name: 'The Corner Store', trades: ['general-store', 'smithy'], lifestyle: 'Wealthy', priceModPct: 0, tier: 'capital', seed: 'x' };
const pack: ShopPlace = { ...shop, slug: 'npc:someone', name: 'Someone', individual: true };
const lines = tradeGoods(shop.trades, []);

assert.deepStrictEqual(shelfLines(shop, lines, 3), lines, 'a shop shelves its whole catalog');
const handful = shelfLines(pack, lines, 3);
assert.ok(handful.length > 0 && handful.length <= 6 && handful.length < lines.length, 'a pack holds a handful');
assert.deepStrictEqual(shelfLines(pack, lines, 3), handful, 'the same handful all week');
assert.notDeepStrictEqual(shelfLines(pack, lines, 4).map(g => g.id), handful.map(g => g.id), 'a new handful next week');
for (const g of lines) assert.ok(rollQty(g, pack, 3) <= 2, `at most two ${g.name}`);
assert.ok(lines.some(g => rollQty(g, shop, 3) > 2), 'a capital shop has more than two of something');
assert.deepStrictEqual(commissionsAt(pack), [], 'a pack makes nothing to order');
assert.ok(commissionsAt(shop).length > 0);

console.log('npc shop selfcheck: OK');
