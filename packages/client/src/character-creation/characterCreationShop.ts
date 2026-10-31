import { Shop, SRD_WEAPONS, Weapon, Shield, LeatherArmour, PotionOfHealing, Arrow, Bolt, SlingBullet, Needle, FirearmBullet, ScaleMail, ChainMail, Torch, HealersKit, Lockpick, TrapDisarmKit, Orb, CORED_WANDS, Crystal, Rod, Staff, HolySymbol, DruidicFocus, Lute, hasOriginFeat } from 'shared';
import type { Character, InventoryItem } from 'shared';

export const CHARACTER_CREATION_SHOP = new Shop({ buybackPercent: 100 });
[
  ...Object.values(SRD_WEAPONS).map(w => new Weapon(w)),
  new Shield(), new LeatherArmour(), new PotionOfHealing(),
  new Arrow(), new Bolt(), new SlingBullet(), new Needle(), new FirearmBullet(), new ScaleMail(), new ChainMail(),
  new Torch(), new HealersKit(), new Lockpick(), new TrapDisarmKit(),
  new Orb(), ...CORED_WANDS, new Crystal(), new Rod(), new Staff(), new HolySymbol(), new DruidicFocus(), new Lute(),
].forEach(item => CHARACTER_CREATION_SHOP.addItem(item));

/** Shop folders: clicked into instead of bought; their items show only inside. `category` is the group the folder sits in. */
export const SHOP_FOLDERS = [
  { id: 'wands', name: 'Wands', icon: 'Wand', category: 'gear', itemIds: CORED_WANDS.map(w => w.id) },
];

type Buyer = Pick<Character, 'background' | 'species' | 'speciesOriginFeat'> & { gold: number; inventory: InventoryItem[] };

/** Origin feat Crafter: 20% off nonmagical items — everything in this shop qualifies (starting gear only).
 * Creation gold is whole gp, so a sub-gp item (a Club's 1 sp) costs 1 gp here. */
export function creationPrice(cost: number, buyer: Pick<Buyer, 'background' | 'species' | 'speciesOriginFeat'>): number {
  return Math.ceil(hasOriginFeat(buyer, 'Crafter') ? cost * 0.8 : cost);
}

/** One pack of `itemId` bought — the new gold and inventory, or null when unknown or unaffordable. */
export function buyItem(buyer: Buyer, itemId: string): { gold: number; inventory: InventoryItem[] } | null {
  const item = CHARACTER_CREATION_SHOP.items.find(i => i.id === itemId);
  const price = item ? creationPrice(item.cost ?? 0, buyer) : 0;
  if (!item || buyer.gold < price) return null;
  const existing = buyer.inventory.find(i => i.id === item.id);
  const inventory: InventoryItem[] = existing
    ? buyer.inventory.map(i => i.id === item.id ? { ...i, quantity: i.quantity + item.quantity } : i)
    : [...buyer.inventory, { ...item, quantity: item.quantity }];
  return { gold: buyer.gold - price, inventory };
}
