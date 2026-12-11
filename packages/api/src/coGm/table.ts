import { randomUUID } from 'node:crypto';
import { ABILITY_NAMES, DENOMINATIONS, GM_SENDER, SKILL_ABILITY, TRADES, itemFromDesign, tradeGoods, type CheckRequest, type CurrencyDenomination, type Item } from 'shared';
import { listCharacters } from '../storage.ts';
import { postChat } from '../partyGroups.ts';
import { applyEffects } from '../effects.ts';
import { GmRefusal } from './refusal.ts';
import { readGmMagicItem } from '../storageGmItems.ts';

// The GM at the table (docs/CO-GM.md, chunk 2a): asking a player for a check — the GM then says how it went, there is
// no DC — and handing out items and coins. No model call anywhere.

const ABILITIES = Object.values(ABILITY_NAMES);
const MAX_COINS = 1_000_000;

/** Everything the GM can hand out: the shops' full stock, one line per name. */
export function giveableItems(): Item[] {
  const byName = new Map<string, Item>();
  for (const item of tradeGoods(TRADES, [])) if (!byName.has(item.name.toLowerCase())) byName.set(item.name.toLowerCase(), item);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The character `player` names in this game, by its own spelling. */
async function characterName(cid: string, player: unknown): Promise<string> {
  const wanted = typeof player === 'string' ? player.trim().toLowerCase() : '';
  const found = (await listCharacters(cid)).find(c => c.name.toLowerCase() === wanted);
  if (!found) throw new GmRefusal("That character isn't in this game");
  return found.name;
}

export async function gmCheck(cid: string, player: unknown, skill: unknown, type: unknown): Promise<void> {
  if (type !== 'check' && type !== 'save') throw new GmRefusal('Ask for a check or a saving throw');
  const allowed = type === 'save' ? ABILITIES : [...Object.keys(SKILL_ABILITY), ...ABILITIES];
  if (typeof skill !== 'string' || !allowed.includes(skill)) throw new GmRefusal(type === 'save' ? 'A save is rolled on an ability' : 'Pick a skill or an ability');
  const name = await characterName(cid, player);
  const checkRequests: CheckRequest[] = [{ player: name, skill, type }];
  const text = `${name}, make a ${skill} ${type === 'save' ? 'saving throw' : 'check'}.`;
  await postChat(cid, { text, senderName: GM_SENDER, timestamp: Date.now() }, 'all',
    (to, tags) => to.emit('session:recap', { text, senderName: GM_SENDER, checkRequests, ...tags }));
}

/** Hands a player an item off the equipment list, a magic item from the game's library (`magicItemId`), and/or gold. */
/** Coins as sent: each denomination named a whole number from 1 up; anything else is refused. */
function readCoins(coins: unknown): [CurrencyDenomination, number][] {
  if (coins === undefined) return [];
  const entries = coins && typeof coins === 'object' && !Array.isArray(coins) ? Object.entries(coins) : null;
  const bad = !entries?.length || entries.some(([d, n]) => !DENOMINATIONS.includes(d as CurrencyDenomination)
    || typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_COINS);
  if (bad) throw new GmRefusal(`Coins are whole numbers from 1 to ${MAX_COINS.toLocaleString()} of ${DENOMINATIONS.join(', ')}`);
  return entries as [CurrencyDenomination, number][];
}

export async function gmGive(cid: string, player: unknown, item: unknown, coins: unknown, magicItemId?: unknown): Promise<void> {
  if (item === undefined && coins === undefined && magicItemId === undefined) throw new GmRefusal('Pick an item or some coins');
  const purse = readCoins(coins);
  const magic = magicItemId === undefined ? null : typeof magicItemId === 'string' ? await readGmMagicItem(cid, magicItemId) : null;
  if (magicItemId !== undefined && !magic) throw new GmRefusal("That magic item isn't in this game's library");
  const wanted = typeof item === 'string' ? item.trim().toLowerCase() : '';
  const stock = item === undefined ? undefined : giveableItems().find(i => i.name.toLowerCase() === wanted);
  if (item !== undefined && !stock) throw new GmRefusal("That item isn't on the list");
  const name = await characterName(cid, player);
  await applyEffects(cid, [
    ...(stock ? [{ type: 'inventory_add' as const, player: name, items: [{ ...stock, id: randomUUID(), quantity: 1 }] }] : []),
    ...(magic ? [{ type: 'inventory_add' as const, player: name, items: [itemFromDesign(magic.design, randomUUID())] }] : []),
    ...purse.map(([denom, amount]) => ({ type: 'currency_add' as const, player: name, denom, amount })),
  ], 'all');
}
