// Standalone check for Rank — `tsx src/rules/itemRank.selfcheck.ts` from packages/shared.
// Asserts: a weapon's Rank is its legend tier and a wand's its respect tier (dead included), +0 shows no label, and the
// read-time repair takes the old +N off names (in containers too) without touching a name that only starts with a sign.
import { Container, type Item, type Weapon } from "../types/items.ts";
import { itemRank, rankLabel, stripRankFromNames } from "./itemRank.ts";

const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const sword = (name: string, extra: Partial<Weapon> = {}): Weapon => ({ id: name, type: "weapon", name, description: "", quantity: 1, damage: "1d8", damageType: "slashing", attackBonus: 0, range: 5, properties: [], isFinesse: false, ...extra });
const wand = (name: string, respect: number): Item => ({ id: name, type: "item", name, description: "", quantity: 1, wandCore: "dragon", respect });

check(itemRank(sword("a", { legend: 520 })) === 2 && rankLabel(sword("a", { legend: 520 })) === "+2", "a weapon's Rank is its legend tier");
check(rankLabel(sword("a")) === undefined, "+0 shows nothing");
check(rankLabel(wand("w", 120)) === "+1" && rankLabel(wand("w", 30)) === "−1" && rankLabel(wand("w", 0)) === "Dead" && rankLabel(wand("w", 60)) === undefined, "a wand's Rank is its respect tier");
check(rankLabel({ id: "x", name: "Rope", description: "", quantity: 1 }) === undefined, "an ordinary item has no Rank");

const old = sword("+1 Longsword");
const named = sword("+2 Windbreaker", { legend: 600, attackBonus: 2 });
const pouch = new Container({ id: "p", name: "Pouch", description: "", quantity: 1, maxWeight: 5, contents: [wand("Dead Dragon Horn Wand", 0), wand("-1 Dragon Horn Wand", 20)] });
const plain = sword("+ Spiky Thing");
const inv: Item[] = [old, named, pouch, plain];
stripRankFromNames(inv);
check(old.name === "Longsword" && old.attackBonus === 1, `"+1 Longsword" becomes a Longsword of Rank +1: ${JSON.stringify(old)}`);
check(named.name === "Windbreaker" && named.attackBonus === 2, "a weapon with a meter keeps its meter's Rank");
check(pouch.contents.map(i => i.name).join("|") === "Dragon Horn Wand|Dragon Horn Wand", `wands in a container lose their tier word: ${pouch.contents.map(i => i.name)}`);
check(plain.name === "+ Spiky Thing", "a name that only starts with a sign stays");

console.log("itemRank selfcheck ok");
