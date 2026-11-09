// Runnable check for shop prices and haggling: `npx tsx src/types/shopValue.selfcheck.ts` from packages/shared.
const assert = { ok(v: unknown, m = "assertion failed") { if (!v) throw new Error(m); }, equal(a: unknown, b: unknown) { if (a !== b) throw new Error(`${String(a)} !== ${String(b)}`); }, deepEqual(a: unknown, b: unknown) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} !== ${JSON.stringify(b)}`); } };
import { Weapon, type Item } from "./items.ts";
import { spellScroll, stampScroll } from "../rules/spellScrolls.ts";
import { srdWeapon } from "./itemCatalog.ts";
import { buyPriceCp, counterOfferCp, haggleDc, itemWorthGp, sellPriceCp } from "./shopValue.ts";
import { buysItem, tradeGoods } from "./shopGoods.ts";
import { HEALING_POTIONS } from "./itemCatalog.ts";

// A +1 Greatsword with a Fire Rune is 50 + 400 (+1, Uncommon) + 400 gp (the rune, an Uncommon design — 2026-11-09).
const sword = new Weapon({ ...srdWeapon("Greatsword"), attackBonus: 1, runes: ["fire"] });
assert.equal(itemWorthGp(sword), 850);
assert.equal(sellPriceCp(sword, 0), 85000);
assert.equal(sellPriceCp(sword, 100), 170000);
assert.equal(buyPriceCp(sword, 0), 42500);
assert.equal(sellPriceCp({ id: "x", name: "x", description: "", quantity: 1, cost: 0.001 }, -50), 1); // never under 1 cp

const even = { greed: 0.5, bargaining: 0.5, relationship: 50 };
assert.deepEqual(haggleDc(0, 1000, even, 0), { gapPct: 0, dc: 0 });            // fair deal: no roll
assert.equal(haggleDc(100, 1000, even, 0).dc, 15);                               // 10% gap
assert.equal(haggleDc(300, 1000, even, 0).dc, 25);                               // 30% gap, the edge
assert.equal(haggleDc(301, 1000, even, 0).dc, null);                             // past it: refused
assert.equal(haggleDc(100, 1000, even, 2).dc, 19);                               // retries cost
assert.equal(haggleDc(100, 1000, { greed: 1, bargaining: 0, relationship: 50 }, 0).dc, 19); // greedy, stubborn
assert.equal(haggleDc(100, 1000, { ...even, relationship: 80 }, 0).dc, 12);       // a friend: -3
assert.equal(haggleDc(100, 1000, { ...even, relationship: 0 }, 0).dc, 20);        // hated: +5, capped
assert.equal(haggleDc(100, 1000, { ...even, relationship: 100 }, 0).dc, 10);      // adored: -5, capped
assert.equal(counterOfferCp(1000, 1), 100);
assert.equal(counterOfferCp(1000, 15), 1000);

// Trades: a smithy wants a sword, not a potion; a bowyer sells arrows.
assert.ok(buysItem(["smithy"], sword));
assert.ok(!buysItem(["smithy"], HEALING_POTIONS[0]!));
assert.ok(buysItem(["apothecary"], HEALING_POTIONS[1]!));
assert.ok(tradeGoods(["bowyer"], []).some(i => i.name === "Arrow"));
assert.ok(tradeGoods(["armourer"], []).some(i => i.name === "Plate Armour"));
// Spell Scrolls: a Mystic buys them back (a looted one is worth its scroll price); a bookseller sells Calligrapher's Supplies.
const scrollItem = spellScroll({ name: "Fireball", level: 3, classes: ["Wizard"], castingTime: "Action" });
assert.ok(buysItem(["mystic"], scrollItem) && !buysItem(["smithy"], scrollItem));
assert.ok(buysItem(["mystic"], stampScroll({ id: "x", name: "Scroll of Fireball", description: "", quantity: 1 } as Item, n => (n === "Fireball" ? { name: "Fireball", level: 3, classes: ["Wizard"], castingTime: "Action" } : undefined))));
assert.ok(tradeGoods(["bookseller"], []).some(i => i.name === "Calligrapher's Supplies"));
// Materials only for spells the party knows, at the trade that sells them.
assert.ok(tradeGoods(["jeweller"], ["Identify"]).some(i => i.name === "Pearl"));
assert.ok(!tradeGoods(["jeweller"], []).some(i => i.name === "Pearl"));
assert.ok(!tradeGoods(["herbalist"], ["Identify"]).some(i => i.name === "Pearl"));

console.log("shopValue selfcheck: OK");
