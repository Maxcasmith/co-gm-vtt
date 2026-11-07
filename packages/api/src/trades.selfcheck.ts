// Check for player trades — `LLM_STUB=1 tsx src/trades.selfcheck.ts` from packages/api. Pure: no storage, no sockets.
// Equipped, container and over-count picks are refused; stowed items trade (a stack held loose and in a pack counts
// as one, taken loose first), as are coins not held; a split stack keeps the rest, a stack the
// receiver already carries joins theirs, a weapon moves as the same object, and coin moves coin for coin.
import assert from 'node:assert';
import { Weapon, srdWeapon, type Character } from 'shared';
import { checkPick, swapped, unmet, type Holder } from './trades.ts';
import { inventoryText } from './npcInventory.ts';

const sword = new Weapon({ ...srdWeapon('Longsword'), id: 'my-sword', runes: ['fire'] });
const worn = new Weapon({ ...srdWeapon('Dagger'), id: 'worn' });
const arrows = { id: 'arrows', name: 'Arrow', description: '', quantity: 20, type: 'ammunition' as const };
const bag = { id: 'bag', name: 'Bag', description: '', quantity: 1, type: 'container' as const, contents: [{ id: 'gem', name: 'Gem', description: '', quantity: 1, type: 'item' as const }, { id: 'potion', name: 'Potion', description: '', quantity: 2, type: 'item' as const }] };
const potion = { id: 'potion', name: 'Potion', description: '', quantity: 1, type: 'item' as const };
// Only the fields checkPick and swapped read; the rest of a Character doesn't matter here.
const a = { id: 'a', name: 'Ana', inventory: [sword, worn, arrows, bag, potion], equipment: { mainHand: 'worn' }, gold: 10, silver: 3 } as unknown as Character;
const b = { id: 'b', name: 'Bo', inventory: [{ ...arrows, quantity: 5 }], gold: 1 } as unknown as Character;

const side = (c: Character, items: { itemId: string; qty: number }[], coins = {}) => {
  const s = checkPick(c, { items, coins });
  assert(typeof s !== 'string', `expected a side, got: ${String(s)}`);
  return s as Exclude<typeof s, string>;
};

assert.equal(typeof checkPick(a, { items: [{ itemId: 'worn', qty: 1 }], coins: {} }), 'string', 'equipped refused');
assert.equal(typeof checkPick(a, { items: [{ itemId: 'bag', qty: 1 }], coins: {} }), 'string', 'container refused');
assert.equal(typeof checkPick(a, { items: [{ itemId: 'arrows', qty: 21 }], coins: {} }), 'string', 'more than held refused');
assert.equal(typeof checkPick(a, { items: [{ itemId: 'arrows', qty: 1 }, { itemId: 'arrows', qty: 1 }], coins: {} }), 'string', 'duplicate pick refused');
assert.equal(typeof checkPick(a, { items: [], coins: { gold: 11 } }), 'string', 'coins not held refused');
assert.equal(typeof checkPick(a, { items: [], coins: { gold: 1.5 } }), 'string', 'part coins refused');

assert.equal(typeof checkPick(a, { items: [{ itemId: 'potion', qty: 4 }], coins: {} }), 'string', 'more potions than held, loose and stowed, refused');
const outA = side(a, [{ itemId: 'my-sword', qty: 1 }, { itemId: 'arrows', qty: 8 }, { itemId: 'gem', qty: 1 }, { itemId: 'potion', qty: 2 }], { gold: 4 });
const outB = side(b, [], { gold: 1 });
const na = swapped(a, outA, outB), nb = swapped(b, outB, outA);

assert(!na.inventory!.some(i => i.id === 'my-sword'), 'sword left Ana');
assert.equal(na.inventory!.find(i => i.id === 'arrows')!.quantity, 12, 'split stack keeps the rest');
assert.deepEqual(nb.inventory!.find(i => i.id === 'my-sword'), sword, 'sword arrives as the same item, runes and all');
assert.equal(nb.inventory!.find(i => i.id === 'arrows')!.quantity, 13, 'arrows join the stack Bo had');
assert.equal(nb.inventory!.filter(i => i.id === 'arrows').length, 1, 'no second arrow stack');
const naBag = na.inventory!.find(i => i.id === 'bag') as typeof bag;
assert(!naBag.contents.some(i => i.id === 'gem'), 'stowed gem left the bag');
assert(!na.inventory!.some(i => i.id === 'potion'), 'loose potion went first');
assert.equal(naBag.contents.find(i => i.id === 'potion')!.quantity, 1, 'then one from the bag');
assert.equal(nb.inventory!.find(i => i.id === 'gem')!.quantity, 1, 'gem arrives loose');
assert.equal(nb.inventory!.find(i => i.id === 'potion')!.quantity, 2, 'both potions arrive as one stack');
assert.equal(na.gold, 7, 'Ana: 10 - 4 + 1');
assert.equal(na.silver, 3, 'untouched coin stays');
assert.equal(nb.gold, 4, 'Bo: 1 - 1 + 4');
// A request leaves once the table covers it: all asked, or all held when fewer; coin by the kind.
const asked = side(a, [{ itemId: 'arrows', qty: 5 }, { itemId: 'my-sword', qty: 1 }], { gold: 3, silver: 2 });
const table = { ...side(a, [{ itemId: 'arrows', qty: 5 }], { gold: 3 }), carried: a.inventory! };
const left = unmet(table, asked);
assert.deepEqual(left.items.map(x => x.item.id), ['my-sword'], 'arrows on the table leave the request; the sword stays');
assert.deepEqual(left.coins, { silver: 2 }, 'gold covered, silver still asked');
const few = { ...side(b, [{ itemId: 'arrows', qty: 5 }]), carried: b.inventory! };
assert.equal(unmet(few, { items: [{ item: arrows, qty: 9 }], coins: {} }).items.length, 0, 'all they hold on the table covers an ask for more');
// An NPC ally as a side: its whole items in, a runed sword out the same, coin from its purse; the DM's list follows.
const mira: Holder = { id: 'ally-1', name: 'Mira', inventory: [{ ...potion, quantity: 3 }], silver: 10, npc: { slug: 'mira', owner: 'Ana' } };
assert.equal(typeof checkPick(mira, { items: [{ itemId: 'potion', qty: 4 }], coins: {} }), 'string', 'an NPC gives only what it carries');
const fromMira = side(mira as Character, [{ itemId: 'potion', qty: 2 }], { silver: 4 });
const toMira = side(a, [{ itemId: 'my-sword', qty: 1 }]);
const nm = swapped(mira, fromMira, toMira);
assert.equal(nm.inventory!.find(i => i.id === 'potion')!.quantity, 1, 'Mira keeps one potion');
assert.deepEqual(nm.inventory!.find(i => i.id === 'my-sword'), sword, 'the sword reaches Mira whole');
assert.equal(nm.silver, 6, 'Mira: 10 sp - 4');
assert.equal(inventoryText({ items: nm.inventory!, coins: { silver: 6 } }), '## Carrying\n- Potion\n- Longsword\n\nCoin: 6 sp\n', 'the DM reads what Mira carries');
console.log('trades selfcheck ok');
