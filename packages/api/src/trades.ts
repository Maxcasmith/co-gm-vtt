// Player trades (Max, 2026-11-07): two party members in the same group put unequipped items (stowed ones too) and coin
// on the table; it goes through only once both accept the table as it stands. Any change clears both accepts; Decline,
// a disconnect, a fight or the groups moving apart call it off. Either can ask the other for items or coin — a request
// is only shown to them, never put on their side. Feedback is a private System line to the two of them — no narration.
// A recruited NPC ally (not a summon) can be the other side: it carries its own inventory (npcInventory.ts), is in its
// owner's group, offers nothing, and on your accept puts down everything you asked of it and accepts too.
import { randomUUID } from 'node:crypto';
import { DENOMINATIONS, addCoins, coinsText, holdsCoins, isContainer, lessCoins, offerOf, tradableItems, trackOf, type Character, type Coins, type Item, type TradeItems, type TradeOffer, type TradeSide, type TradeView } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { loadPartyAllies } from '@/storageWorld.ts';
import { readNpcInventory, updateNpcInventory } from '@/npcInventory.ts';
import { ensureNpc } from '@/session-processor/npcMemory.ts';
import { io, activeSessions, fightOf, playerSocketIds } from '@/state.ts';
import { getPartyGroups, postChat } from '@/partyGroups.ts';

interface OpenTrade { cid: string; view: TradeView }
const open = new Map<string, OpenTrade>();

const tradeOf = (cid: string, charId: string) => [...open.values()].find(t => t.cid === cid && t.view.sides.some(s => s.id === charId));
type Pick = { items: TradeItems; coins: Coins };

/** Whoever stands on a side: a player's character, or an NPC ally (`npc`) — its items, its purse, who it is. */
export type Holder = { id: string; name: string; inventory?: Item[] | undefined; equipment?: Character['equipment'] } & Coins
  & { npc?: { slug: string; owner: string; portrait?: string | undefined } };

const inFight = (cid: string, h: Holder) => !!(fightOf(cid, h.id) ?? fightOf(cid, h.name));

/** A player's character by id, or a recruited ally travelling with the party (a summon never trades) — or null. */
async function holderOf(cid: string, id: string): Promise<Holder | null> {
  const char = await getCharacter(cid, id);
  if (char) return char;
  const ally = (await loadPartyAllies(cid)).find(a => a.id === id && !a.summonedBy && a.ownerId);
  const owner = ally && await getCharacter(cid, ally.ownerId!); // found only with an ownerId
  if (!ally || !owner) return null;
  const slug = await ensureNpc(cid, ally.name);
  const inv = await readNpcInventory(cid, slug);
  return { id: ally.id, name: ally.name, inventory: inv.items, ...inv.coins, npc: { slug, owner: owner.name, portrait: ally.portraitSrc } };
}

/** Writes `h` after the swap. A player's character comes back for their screen; an NPC's goes to its inventory files. */
async function settle(cid: string, h: Holder, out: Pick, inn: Pick): Promise<Character | null> {
  if (!h.npc) return updateCharacter(cid, h.id, c => swapped(c, out, inn));
  await updateNpcInventory(cid, h.npc.slug, inv => {
    const next = swapped({ id: h.id, name: h.name, inventory: inv.items, ...inv.coins }, out, inn);
    inv.items = next.inventory ?? [];
    inv.coins = addCoins(next, {});
  });
  return null;
}

/** `want` checked against what `char` could put down right now — an offer of theirs or a request of them — or why not. */
export function checkPick(char: Holder, want: TradeOffer): Pick | string {
  const loose = tradableItems(char);
  const items: TradeItems = [];
  for (const p of want.items) {
    const item = loose.find(i => i.id === p.itemId);
    if (!item || items.some(x => x.item.id === p.itemId)) return `${char.name} can't trade that — only unequipped items, not containers.`;
    if (!Number.isInteger(p.qty) || p.qty < 1 || p.qty > item.quantity) return `${char.name} doesn't have ${p.qty} ${item.name}.`;
    items.push({ item, qty: p.qty });
  }
  const coins: Coins = {};
  for (const d of DENOMINATIONS) {
    const n = want.coins[d] ?? 0;
    if (!Number.isInteger(n) || n < 0) return 'Coins come in whole numbers.';
    if (n) coins[d] = n;
  }
  if (!holdsCoins(char, coins)) return `${char.name} doesn't have ${coinsText(coins)}.`;
  return { items, coins };
}

/** What's still asked of `side` once its own table is counted: an item goes once as many are on it as were asked (or
 * as it holds, if fewer), a coin once as many are on it. Added means done — it leaves the request. */
export function unmet(side: Pick & { carried: Item[] }, asked: Pick): Pick {
  const onTable = (id: string) => side.items.find(x => x.item.id === id)?.qty ?? 0;
  const held = (id: string) => side.carried.find(i => i.id === id)?.quantity ?? 0;
  return {
    items: asked.items.filter(x => onTable(x.item.id) < Math.min(x.qty, held(x.item.id))),
    coins: Object.fromEntries(DENOMINATIONS.filter(d => (side.coins[d] ?? 0) < (asked.coins[d] ?? 0)).map(d => [d, asked.coins[d]!])),
  };
}

/** `char`'s side as it stands now: what they could put down and their purse re-read, the table and the request kept
 * from `prev` (`changes` laid over it), and whatever the table now covers gone from the request. */
const sideFor = (char: Holder, prev?: TradeSide, changes: Partial<TradeSide> = {}): TradeSide => {
  const side: TradeSide = {
    id: char.id, name: char.name,
    items: prev?.items ?? [], coins: prev?.coins ?? {},
    carried: tradableItems(char), purse: addCoins(char, {}),
    requested: prev?.requested ?? { items: [], coins: {} },
    ...(char.npc ? { npc: true as const, ...(char.npc.portrait ? { portrait: char.npc.portrait } : {}) } : {}),
    ...changes,
  };
  return { ...side, requested: unmet(side, side.requested) };
};

/** `char` after handing over `out` and receiving `inn`. Moved items keep their own object (names, runes, keys). A stack
 * whose id the receiver already carries joins it. */
export function swapped<T extends Holder>(char: T, out: Pick, inn: Pick): T {
  // Taken wherever it's held — loose first, then inside containers — until the count given is out.
  const owed = new Map(out.items.map(x => [x.item.id, x.qty]));
  const take = (items: Item[], stowed: boolean): Item[] => items.flatMap(i => {
    if (isContainer(i)) return stowed ? [{ ...i, contents: take(i.contents, true) }] : [i];
    const due = owed.get(i.id) ?? 0;
    if (!due) return [i];
    const n = Math.min(due, i.quantity);
    owed.set(i.id, due - n);
    return i.quantity - n > 0 ? [{ ...i, quantity: i.quantity - n }] : [];
  });
  let inventory = take(take(char.inventory ?? [], false), true);
  for (const { item, qty } of inn.items) {
    inventory = inventory.some(i => i.id === item.id)
      ? inventory.map(i => i.id === item.id ? { ...i, quantity: i.quantity + qty } : i)
      : [...inventory, { ...item, quantity: qty } as Item];
  }
  const purse = addCoins(lessCoins(char, out.coins), inn.coins);
  return { ...char, inventory, ...Object.fromEntries(DENOMINATIONS.map(d => [d, purse[d] ?? 0])) };
}

function send(t: OpenTrade): void {
  for (const s of t.view.sides) {
    const sid = playerSocketIds.get(s.id);
    if (sid) io.to(sid).emit('trade:update', t.view);
  }
}

async function tell(cid: string, names: string[], text: string): Promise<void> {
  await postChat(cid, { text, senderName: 'System', timestamp: Date.now(), inventoryNote: true }, names);
}

async function close(t: OpenTrade, text: string): Promise<void> {
  open.delete(t.view.id);
  for (const s of t.view.sides) {
    const sid = playerSocketIds.get(s.id);
    if (sid) io.to(sid).emit('trade:closed', { id: t.view.id });
  }
  await tell(t.cid, t.view.sides.filter(s => !s.npc).map(s => s.name), text);
}

/** Why `a` and `b` can't trade right now, or null. */
async function blocked(cid: string, a: Holder, b: Holder): Promise<string | null> {
  if (!activeSessions.has(cid)) return 'No session is running.';
  if (!b.npc && !playerSocketIds.has(b.id)) return `${b.name} isn't here.`;
  if (inFight(cid, a) || inFight(cid, b)) return 'No trading during a fight.';
  const groups = await getPartyGroups(cid);
  // An ally stands with its owner.
  if (trackOf(groups, a.npc?.owner ?? a.name) !== trackOf(groups, b.npc?.owner ?? b.name)) return `${b.name} isn't in your group.`;
  return null;
}

/** Opens a trade from `fromId` to `withId`, with one of `itemId` on the table when given. Returns why not, or null. */
export async function openTrade(cid: string, fromId: string, withId: string, itemId?: string): Promise<string | null> {
  if (fromId === withId) return 'You can\'t trade with yourself.';
  const [a, b] = await Promise.all([getCharacter(cid, fromId), holderOf(cid, withId)]);
  if (!a || !b) return 'No such character.';
  const why = await blocked(cid, a, b);
  if (why) return why;
  if (tradeOf(cid, a.id)) return 'You are already trading.';
  if (tradeOf(cid, b.id)) return `${b.name} is already trading.`;
  if (b.npc) await updateNpcInventory(cid, b.npc.slug, () => {}); // its inventory files exist from the first trade on
  const first = checkPick(a, { items: itemId ? [{ itemId, qty: 1 }] : [], coins: {} });
  if (typeof first === 'string') return first;
  const t: OpenTrade = { cid, view: { id: randomUUID(), sides: [sideFor(a, undefined, first), sideFor(b)], accepted: [] } };
  open.set(t.view.id, t);
  send(t);
  return null;
}

/** The trade `charId` is on, which side is theirs, and both characters re-read — or null. */
async function mine(cid: string, charId: string, tradeId: string) {
  const t = open.get(tradeId);
  const at = t?.cid === cid ? t.view.sides.findIndex(s => s.id === charId) : -1;
  if (!t || at < 0) return null;
  const [me, them] = await Promise.all([getCharacter(cid, charId), holderOf(cid, t.view.sides[1 - at]!.id)]);
  if (!me || !them || !open.has(tradeId)) return null; // gone, or declined while reading
  return { t, at, me, them };
}

/** Replaces `charId`'s own side of the table and clears both accepts. Both sides' carried and purse are re-read, so
 * each asks from what the other holds now. Returns why not, or null. */
export async function setOffer(cid: string, charId: string, tradeId: string, offer: TradeOffer): Promise<string | null> {
  const m = await mine(cid, charId, tradeId);
  if (!m) return null;
  const pick = checkPick(m.me, offer);
  if (typeof pick === 'string') return pick;
  const { sides } = m.t.view;
  sides[m.at] = sideFor(m.me, sides[m.at], pick);
  sides[1 - m.at] = sideFor(m.them, sides[1 - m.at]);
  m.t.view.accepted = [];
  send(m.t);
  return null;
}

/** Replaces what `charId` asks the other side for. Shown to them only — the table and the accepts stay as they are.
 * Returns why not, or null. */
export async function setRequest(cid: string, charId: string, tradeId: string, request: TradeOffer): Promise<string | null> {
  const m = await mine(cid, charId, tradeId);
  if (!m) return null;
  const pick = checkPick(m.them, request);
  if (typeof pick === 'string') return pick;
  const { sides } = m.t.view;
  sides[1 - m.at] = sideFor(m.them, sides[1 - m.at], { requested: pick });
  send(m.t);
  return null;
}

export async function acceptTrade(cid: string, charId: string, tradeId: string): Promise<void> {
  const t = open.get(tradeId);
  if (!t || t.cid !== cid || !t.view.sides.some(s => s.id === charId) || t.view.accepted.includes(charId)) return;
  t.view.accepted.push(charId);
  // An NPC ally answers your accept: it puts down everything you asked of it, and accepts.
  const npcAt = t.view.sides.findIndex(s => s.npc);
  const npc = t.view.sides[npcAt];
  if (npc && !t.view.accepted.includes(npc.id)) {
    t.view.sides[npcAt] = { ...npc, items: npc.requested.items, coins: npc.requested.coins, requested: { items: [], coins: {} } };
    t.view.accepted.push(npc.id);
  }
  if (t.view.accepted.length < 2) return send(t);
  open.delete(tradeId); // settling: a second accept or a decline can't land on it now
  const [sa, sb] = t.view.sides;
  const [a, b] = await Promise.all([holderOf(cid, sa.id), holderOf(cid, sb.id)]);
  const fresh = a && b ? [checkPick(a, offerOf(sa)), checkPick(b, offerOf(sb))] : ['Someone left.'];
  const why = (a && b && await blocked(cid, a, b)) || fresh.find(f => typeof f === 'string');
  if (why || !a || !b) return close(t, `The trade between ${sa.name} and ${sb.name} was called off: ${why ?? 'someone left.'}`);
  const [outA, outB] = fresh as [Pick, Pick];
  // ponytail: two writes, not one transaction — both sides are re-checked just above, so only a change landing between
  // the two writes can slip through. A campaign-wide lock if that ever shows up.
  const [na, nb] = await Promise.all([settle(cid, a, outA, outB), settle(cid, b, outB, outA)]);
  for (const [c, got] of [[na, outB], [nb, outA]] as const) {
    const sid = c && playerSocketIds.get(c.id);
    if (!c || !sid) continue;
    io.to(sid).emit('character:inventory:set', { characterId: c.id, inventory: c.inventory ?? [], ...(got.items.length ? { received: got.items.map(x => x.item.name) } : {}) });
    io.to(sid).emit('character:reward:update', { characterId: c.id });
  }
  const gave = (s: Pick) => [...s.items.map(x => x.qty > 1 ? `${x.item.name} ×${x.qty}` : x.item.name), ...(DENOMINATIONS.some(d => s.coins[d]) ? [coinsText(s.coins)] : [])].join(', ') || 'nothing';
  await close(t, `Trade done: ${sa.name} gave ${gave(outA)}; ${sb.name} gave ${gave(outB)}.`);
}

/** Decline, or `charId` leaving: calls their open trade off for both. */
export async function declineTrade(cid: string, charId: string, reason?: string): Promise<void> {
  const t = tradeOf(cid, charId);
  if (!t) return;
  const who = t.view.sides.find(s => s.id === charId)!.name; // tradeOf found it by this side
  await close(t, reason ? `The trade was called off: ${who} ${reason}.` : `${who} declined the trade.`);
}
