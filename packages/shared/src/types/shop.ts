import type { Item } from "./items.ts";

export class Shop {
  items: Item[] = [];
  buybackPercent: number;

  constructor(props: { buybackPercent: number }) {
    this.buybackPercent = props.buybackPercent;
  }

  addItem(item: Item): void {
    this.items.push(item);
  }

  /** Whole gold, like buying: a sub-gp item (a Club's 1 sp) sells back for the 1 gp it was bought at. */
  sellPriceFor(item: Item): number {
    return Math.ceil((item.cost ?? 0) * this.buybackPercent / 100);
  }
}

// ── In-game shops (Max, 2026-11-04) — the server side is api/src/shops/. Money in copper pieces.

/** One line of a shop's stock as a buyer sees it. */
export interface ShopStockLine { item: Item; qty: number; priceCp: number }

/** One item and how many of it, in a proposal. */
export interface ShopPick { itemId: string; qty: number }

/** A trade put to the shopkeeper: what the player hands over against what they take. A plain buy is take + coin, a
 * plain sell is give alone. */
export interface ShopProposal { give: ShopPick[]; giveCp: number; take: ShopPick[]; takeCp: number }

/** A shop as one player sees it: the stock, the shopkeeper's purse, what they'd pay for each of the player's carried
 * items, and where haggling stands with them today. */
export interface ShopView {
  placeSlug: string;
  placeName: string;
  keeper: string;
  trades: string[];
  priceModPct: number;
  purseCp: number;
  stock: ShopStockLine[];
  /** Top-level inventory item id → what the shop pays for one unit of it (one arrow, not a pack). Missing = they don't want it. */
  buys: Record<string, number>;
  haggle: {
    /** Retries today (each one raises the DC). */
    retries: number;
    /** Failed Intimidation: no more haggling with them today. */
    locked: boolean;
    /** The deal on the table after a failed check — trading exactly this goes through. */
    counter?: ShopProposal;
    /** The last thing the shopkeeper said about a proposal, for the haggle panel. */
    last?: string;
  };
}
