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
