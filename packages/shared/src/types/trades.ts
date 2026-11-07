// A trade between two party members in the same group (api/src/trades.ts): each side puts unequipped items and coin on
// the table, and it goes through only once both have accepted the table as it stands. Either can also ask the other for
// items or coin — a request only shows what you want; its owner adds it to their side or doesn't.
import type { Coins } from "./characterTraits.ts";
import type { Item } from "./items.ts";
import type { ShopPick } from "./shop.ts";

/** Items and coin as sent — the whole of a side's offer, or the whole of a request, every time. */
export interface TradeOffer { items: ShopPick[]; coins: Coins }

/** Items as carried with a count, so the other side sees what each is. */
export type TradeItems = { item: Item; qty: number }[];

export interface TradeSide {
  id: string;
  name: string;
  /** What this side puts on the table. */
  items: TradeItems;
  coins: Coins;
  /** Everything this side could put down (tradableItems), and its purse — what the other can ask for. */
  carried: Item[];
  purse: Coins;
  /** An NPC ally (api trades.ts Holder): offers nothing, and on your accept puts down what you asked and accepts. */
  npc?: true;
  /** An NPC ally's portrait (a server path) — a player's comes from the party's own portraits. */
  portrait?: string;
  /** What the other player asks this side for. Never on the table until this side adds it. */
  requested: { items: TradeItems; coins: Coins };
}

export interface TradeView {
  id: string;
  /** Who opened it, then who they asked. */
  sides: [TradeSide, TradeSide];
  /** Character ids that accepted the table as it stands — any change clears it. */
  accepted: string[];
}

const picks = (items: TradeItems) => items.map(x => ({ itemId: x.item.id, qty: x.qty }));
/** The offer a side stands for — what its owner would send to put it down again. */
export const offerOf = (s: TradeSide): TradeOffer => ({ items: picks(s.items), coins: s.coins });
/** The request made of a side, as it would be sent again. */
export const requestOf = (s: TradeSide): TradeOffer => ({ items: picks(s.requested.items), coins: s.requested.coins });
