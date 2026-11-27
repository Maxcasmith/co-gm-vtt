// Traders who aren't shops (Max, 2026-11-26): an NPC can sell from their own pack — someone met in a house, on the road,
// at a door. Whether they trade, and what, is decided once, the first time anyone asks to buy from them, by one small
// classifier call over what the world says of them; kept in the entity's meta.json (as its languages are), never asked
// again. A call that fails leaves them no trader, unsaved, so the next ask tries again.
import { TRADES, isTrade, seededRandom, type TownTier, type Trade } from 'shared';
import { getConfig, readEntity, readEntityMeta, updateEntityMeta } from '@/storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from '@/providers/index.ts';
import { toSlug } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';
import { roll } from '@/establishments/roll.ts';
import { LIFESTYLE, LIFESTYLES, TIER_BONUS, type Lifestyle } from '@/establishments/tables/shared.ts';

/** A trader's saved trades and lifestyle, or null when nobody has decided yet (or it's no one on file). */
export async function savedNpcTrade(cid: string, npcName: string): Promise<{ trades: Trade[]; lifestyle: Lifestyle } | null> {
  const meta = await readEntityMeta(cid, 'npc', toSlug(npcName));
  if (!meta.trades) return null;
  const lifestyle = LIFESTYLES.includes(meta.lifestyle as Lifestyle) ? meta.lifestyle as Lifestyle : 'Modest';
  return { trades: meta.trades.filter(isTrade), lifestyle };
}

const inFlight = new Map<string, Promise<Trade[]>>();

/** What `npcName` trades — decided now when it never was. [] for none, or for someone with no file. */
export function npcTrades(cid: string, npcName: string, tier: TownTier): Promise<Trade[]> {
  const key = `${cid}:${toSlug(npcName)}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = decide(cid, npcName, tier).finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

async function decide(cid: string, name: string, tier: TownTier): Promise<Trade[]> {
  const saved = await savedNpcTrade(cid, name);
  if (saved) return saved.trades;
  const slug = toSlug(name);
  const known = await readEntity(cid, 'npc', slug, ['profile', 'background', 'notes']);
  if (!known) return [];
  try {
    const config = await getConfig();
    const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
    const raw = await provider.chat(TRADE_RULES, [{ role: 'user', content: known.slice(0, 4000) }], { name: 'npc_trade', schema: TRADE_SCHEMA });
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { sells?: boolean; trade?: string };
    const trades = parsed.sells && isTrade(parsed.trade) ? [parsed.trade] : [];
    // Rolled like a shop's (establishments/index.ts): 2d6 + the town's tier bonus, seeded so a retry rolls the same.
    const lifestyle = roll(LIFESTYLE, seededRandom(`${cid}:npc-trade:${slug}`), TIER_BONUS[tier])[0] as Lifestyle;
    await updateEntityMeta(cid, 'npc', slug, m => { m.trades = trades; m.lifestyle = lifestyle; });
    return trades;
  } catch (err) {
    logError('npcTrade', err);
    return [];
  }
}

/** What each trade sells, in a few words, for the model to match against. */
const TRADE_GOODS: Record<Trade, string> = {
  smithy: 'weapons and metal tools', armourer: 'armour and shields', bowyer: 'bows, crossbows and ammunition',
  apothecary: 'potions and remedies', herbalist: 'herbs and herbal cures', mystic: 'spell scrolls and arcane goods',
  jeweller: 'gems and jewellery', temple: 'holy goods', shrine: 'holy goods', bookseller: 'books, paper and ink',
  'general-store': 'everyday gear, supplies, odds and ends', grocer: 'food and provisions', bakery: 'bread and baked goods',
  butcher: 'meat',
};

export const TRADE_RULES = `You read what a world knows about one person and say whether they sell goods to customers as part of how they make a living, and if so what kind. Answer only from what is written.
- sells: true only when what's written says or plainly shows they sell things — a stall, a shop counter, wares, a pack of goods for sale. Having belongings, working for someone, serving drinks or meals, or offering a service (healing, guiding, carrying) is not selling goods.
- trade: when sells is true, the one trade below closest to what they sell; "" when sells is false.
${TRADES.map(t => `  ${t}: ${TRADE_GOODS[t]}`).join('\n')}
Answer as JSON.`;

export const TRADE_SCHEMA = {
  type: 'object',
  properties: { sells: { type: 'boolean' }, trade: { type: 'string', enum: ['', ...TRADES] } },
  required: ['sells', 'trade'],
  additionalProperties: false,
};
