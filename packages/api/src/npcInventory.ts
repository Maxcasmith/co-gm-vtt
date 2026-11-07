// What an NPC carries (Max, 2026-11-07): entities/npc/<slug>/inventory.json holds the real items and coin, so an item
// handed over keeps its stats, runes and name, and comes back the same. inventory.md is rewritten from it on every
// change — the "## Carrying" list the DM reads. An NPC with only the old md list is read from that, as plain items.
import path from 'path';
import { coinsText, type Coins, type Item } from 'shared';
import { getTextStore } from './storage/index.ts';
import { campaignWriteQueue } from './storageWorld.ts';
import { entityDir } from './storageEntities.ts';
import { toSlug } from './combat/dice.ts';

export interface NpcInventory { items: Item[]; coins: Coins }

const file = (cid: string, slug: string, ext: 'json' | 'md') => path.join(entityDir(cid, 'npc', slug), `inventory.${ext}`);

/** The old md list: `- Potion of Healing ×2` per item under "## Carrying". */
export function carrying(text: string): { name: string; quantity: number }[] {
  return text.split('\n').flatMap(line => {
    const m = line.match(/^- (.+?)(?: ×(\d+))?$/);
    return m ? [{ name: m[1]!.trim(), quantity: Number(m[2] ?? 1) }] : [];
  });
}

/** The DM's view: what they carry, then their coin. */
export const inventoryText = (inv: NpcInventory) => {
  const coin = coinsText(inv.coins);
  return `## Carrying\n${inv.items.map(i => `- ${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`).join('\n')}\n${coin === '0 cp' ? '' : `\nCoin: ${coin}\n`}`;
};

export async function readNpcInventory(cid: string, slug: string): Promise<NpcInventory> {
  const store = getTextStore();
  const json = await store.get(file(cid, slug, 'json'));
  if (json !== null) return JSON.parse(json) as NpcInventory;
  const md = (await store.get(file(cid, slug, 'md'))) ?? '';
  return { items: carrying(md).map(c => ({ id: `npc-${toSlug(c.name)}`, type: 'item', name: c.name, description: '', quantity: c.quantity } as Item)), coins: {} };
}

/** One change at a time per NPC; both files written. Returns what `mutate` returned. */
export async function updateNpcInventory<T>(cid: string, slug: string, mutate: (inv: NpcInventory) => T): Promise<T> {
  let out!: T;
  await campaignWriteQueue(cid, file(cid, slug, 'json'))(async () => {
    const inv = await readNpcInventory(cid, slug);
    out = mutate(inv);
    await getTextStore().put(file(cid, slug, 'json'), JSON.stringify(inv, null, 2));
    await getTextStore().put(file(cid, slug, 'md'), inventoryText(inv));
  });
  return out;
}
