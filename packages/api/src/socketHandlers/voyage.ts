import { randomUUID } from 'node:crypto';
import type { InventoryItem, VoyageMode } from 'shared';
import { RATION_NAME, RATION_PRICE_SP, VOYAGE_RULES, coinText, isRation, payCoins, trackOf, trackTown } from 'shared';
import { fightOf, locationOf } from '../state.ts';
import { getCharacter, readWorldMap, updateCharacter } from '../storage.ts';
import { getPartyGroups } from '../partyGroups.ts';
import { openPoll, openPollOf } from '../polls.ts';
import { carryOn, landIfReady, listenForLandfall, setSail, voyageCheck } from '../voyage.ts';
import { logError } from '../logger.ts';
import { inSession, type JoinContext } from './context.ts';

// Provisions and passage: buying rations in town, booking a voyage (a party vote), and sailing on
// after a voyage's event. The rules live in api voyage.ts and shared voyage.ts.

export function registerVoyageHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId, player } = ctx;
  const blocked = (reason: string) => socket.emit('combat:attack:blocked', { reason });
  // After a restart the far shore may have finished while nobody was connected.
  listenForLandfall();
  void landIfReady(campaignId).catch(err => logError('voyage:join', err));

  // Bought from any town — the party's own purse pays, and the days stack onto any rations carried.
  socket.on('rations:buy', ({ quantity }) => {
    void (async () => {
      const n = Math.floor(Number(quantity));
      if (!Number.isFinite(n) || n < 1 || n > 100) return;
      const [map, groups] = await Promise.all([readWorldMap(campaignId), getPartyGroups(campaignId)]);
      if (!map || !trackTown(map, trackOf(groups, player))) return blocked('Rations are sold in towns');
      const cost = n * RATION_PRICE_SP * 10;
      let refusal: string | null = null;
      await updateCharacter(campaignId, charId, c => {
        const purse = payCoins(c, cost);
        if (!purse) { refusal = `${n} day${n === 1 ? '' : 's'} of rations cost ${coinText(cost)}`; return c; }
        const inventory = c.inventory ?? [];
        const stack = inventory.find(isRation);
        const ration = { id: randomUUID(), type: 'item', name: RATION_NAME, description: 'A day\'s dry food: hard biscuit, jerky, dried fruit and nuts. A Long Rest eats one.', quantity: n, weight: 2, cost: RATION_PRICE_SP / 10 } as InventoryItem;
        return { ...c, ...purse, inventory: stack ? inventory.map(i => (i === stack ? { ...i, quantity: i.quantity + n } : i)) : [...inventory, ration] };
      });
      if (refusal) return blocked(refusal);
      socket.emit('character:reward:update', { characterId: charId });
    })().catch(err => logError('voyage:rations', err));
  });

  // Booking needs the session running and the party free (no fight, no dungeon), then a party vote.
  socket.on('voyage:book', ({ to, mode }) => {
    void (async () => {
      if (!inSession(ctx) || typeof to !== 'string' || (mode !== 'ship' && mode !== 'airship')) return;
      if (fightOf(campaignId, charId)) return blocked('You can\'t set sail mid-fight');
      if (locationOf(campaignId, player)) return blocked('Leave the dungeon first');
      if (openPollOf(campaignId, 'voyage')) return;
      const check = await voyageCheck(campaignId, player, to, mode as VoyageMode);
      if (typeof check === 'string') return blocked(check);
      const map = await readWorldMap(campaignId);
      const dest = map?.world?.continents.find(c => c.id === to)?.name ?? 'the far shore';
      const { quote } = check;
      const me = (await getCharacter(campaignId, charId))?.name ?? player;
      const r = await openPoll(campaignId, {
        kind: 'voyage', options: ['Yes', 'No'], rule: 'majority',
        question: `${me} wants to book passage to ${dest} by ${VOYAGE_RULES[mode as VoyageMode].label.toLowerCase()}: ${quote.days} day${quote.days === 1 ? '' : 's'}, ${coinText(quote.fareCp)} each, and ${quote.rations} day${quote.rations === 1 ? '' : 's'} of rations each. Go?`,
      });
      if (r.outcome !== 'decided' || r.winner !== 'Yes') return;
      const refusal = await setSail(campaignId, player, to, mode as VoyageMode);
      if (refusal) blocked(refusal);
    })().catch(err => logError('voyage:book', err));
  });

  socket.on('voyage:continue', () => {
    void (async () => {
      if (!inSession(ctx)) return;
      if (fightOf(campaignId, charId)) return blocked('Finish the fight first');
      const refusal = await carryOn(campaignId);
      if (refusal) blocked(refusal);
    })().catch(err => logError('voyage:continue', err));
  });
}
