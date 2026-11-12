// Special ammunition heads (Max, 2026-11-12; after Baldur's Gate 3's special arrows, our own rules): single pieces, 10 gp
// each, that give a martial an element. Every head comes on arrows, bolts, sling bullets and needles. Fired from the
// inventory (its own stack, ammoId); the burst goes off where it lands, hit or miss — like Ice Knife's shard — while the
// weapon's own damage and the on-hit extras still need the hit. Our own material: shops and recipes offer them only with
// the Homebrew content source on. Resolved by api combat/runtime/ammoHeads.ts.
import type { AbilityKey } from "./character.ts";
import { Arrow, Bolt, Needle, SlingBullet } from "./itemCatalog.ts";
import { isAmmunition, type Ammunition, type Item } from "./items.ts";

export const AMMO_HEAD_KEYS = ["fire", "frost", "lightning", "acid", "thunder", "water", "smoke", "radiant", "necrotic"] as const;
export type AmmoHeadKey = (typeof AMMO_HEAD_KEYS)[number];

/** Every head's save DC — the medium tier. */
export const AMMO_HEAD_DC = 13;
/** Price of one piece, in gp. */
export const AMMO_HEAD_COST = 10;
/** How long a head's ground (burning, ice, smoke) lasts. */
export const AMMO_GROUND_ROUNDS = 2;

export interface AmmoHead {
  label: string;
  /** What it does, as the player reads it. */
  effect: string;
  /** The blast where it lands, hit or miss — radius 0 is the creature aimed at alone. With a `save`, each creature in it
   * rolls one: a failure takes `dice` of `damageType` and is pushed `pushFt` from the centre; no save, it just happens. */
  burst?: { radiusFt: number; save?: AbilityKey; dice?: string; damageType?: string; pushFt?: number; wets?: true; obscures?: true };
  /** Ground left over the burst for AMMO_GROUND_ROUNDS: fire burns whoever stands in it, ice is difficult terrain that can
   * knock a creature Prone. */
  ground?: "fire" | "ice";
  /** The burst jumps on to the nearest other creature within this many feet, which saves against it too. */
  arcFt?: number;
  /** More damage to the creature hit, on a hit. */
  onHit?: { dice: string; damageType: string };
  /** What lands on the creature hit, on a hit, until the end of its next turn. */
  rider?: "noReactions" | "acMinus1" | "noHealing" | "revealed";
}

export const AMMO_HEADS: Record<AmmoHeadKey, AmmoHead> = {
  fire: {
    label: "Fire", burst: { radiusFt: 5, save: "dex", dice: "2d4", damageType: "Fire" }, ground: "fire",
    effect: "Bursts in flame where it lands, hit or miss: 2d4 Fire to each creature within 5 ft (Dex save negates). The ground burns for 2 rounds.",
  },
  frost: {
    label: "Frost", burst: { radiusFt: 5, save: "dex", dice: "2d4", damageType: "Cold" }, ground: "ice",
    effect: "Bursts in frost where it lands, hit or miss: 2d4 Cold to each creature within 5 ft (Dex save negates). The ground ices over for 2 rounds — difficult terrain, and a creature entering it can fall Prone.",
  },
  lightning: {
    label: "Lightning", burst: { radiusFt: 0, save: "dex", dice: "2d4", damageType: "Lightning" }, arcFt: 10, rider: "noReactions",
    effect: "Strikes with 2d4 Lightning, hit or miss (Dex save negates), then arcs to the nearest other creature within 10 ft. A creature it hits can't take Reactions until the end of its next turn.",
  },
  acid: {
    label: "Acid", burst: { radiusFt: 5, save: "dex", dice: "2d4", damageType: "Acid" }, rider: "acMinus1",
    effect: "Bursts in acid where it lands, hit or miss: 2d4 Acid to each creature within 5 ft (Dex save negates). A creature it hits has −1 AC until the end of its next turn.",
  },
  thunder: {
    label: "Thunder", burst: { radiusFt: 5, save: "str", dice: "2d4", damageType: "Thunder", pushFt: 10 },
    effect: "Bursts in a thunderclap where it lands, hit or miss: 2d4 Thunder to each creature within 5 ft, and pushed 10 ft away (Str save negates).",
  },
  water: {
    label: "Water", burst: { radiusFt: 5, wets: true },
    effect: "Bursts in water where it lands, hit or miss: each creature within 5 ft is Wet for 2 rounds.",
  },
  smoke: {
    label: "Smoke", burst: { radiusFt: 10, obscures: true },
    effect: "Bursts in thick smoke where it lands, hit or miss: a 10 ft cloud that heavily obscures the area for 2 rounds.",
  },
  radiant: {
    label: "Radiant", onHit: { dice: "1d6", damageType: "Radiant" }, rider: "revealed",
    effect: "On a hit, 1d6 extra Radiant, and the creature glows: until the end of its next turn it can't be Invisible and attacks against it have Advantage.",
  },
  necrotic: {
    label: "Necrotic", onHit: { dice: "1d6", damageType: "Necrotic" }, rider: "noHealing",
    effect: "On a hit, 1d6 extra Necrotic, and the creature can't regain Hit Points until the end of its next turn.",
  },
};

/** How far the selector outlines around the creature aimed at: the burst, or for a head that arcs, where it can arc to. */
export const ammoSplashFt = (head: AmmoHeadKey | undefined): number => {
  const h = head && AMMO_HEADS[head];
  return h ? Math.max(h.burst?.radiusFt ?? 0, h.arcFt ?? 0) : 0;
};

const BASES = () => [new Arrow(), new Bolt(), new SlingBullet(), new Needle()];

/** One piece of `base` with `key`'s head: "Arrow of Fire". */
function headed(base: Ammunition, key: AmmoHeadKey): Ammunition {
  const h = AMMO_HEADS[key];
  return { ...base, id: `${base.usableBySlug}-of-${key}`, name: `${base.name} of ${h.label}`, description: h.effect, quantity: 1, cost: AMMO_HEAD_COST, head: key } as Ammunition; // a plain-object copy, as every catalog item is stored
}

/** Every special piece: each head on each ammunition. Fresh items, one piece each. */
export const specialAmmo = (): Ammunition[] => BASES().flatMap(b => AMMO_HEAD_KEYS.map(k => headed(b, k)));

/** Whether an item is special ammunition — our own material, behind the Homebrew source. */
export const isSpecialAmmo = (item: Item): item is Ammunition => isAmmunition(item) && !!item.head;

/** The tool that makes each ammunition's shaft or shot, by its slug; a special head adds Alchemist's Supplies. */
export const ammoTool = (usableBySlug: string) => usableBySlug === "sling-bullet" || usableBySlug === "firearm-bullet" ? "Smith's Tools" : "Woodcarver's Tools";
