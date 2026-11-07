import type { VoyageMode } from 'shared';
import { VOYAGE_RULES, coinText } from 'shared';
import { fightOf, locationOf } from '../state.ts';
import { getCharacter, getHouseRules, readWorldMap } from '../storage.ts';
import { openPoll, openPollOf } from '../polls.ts';
import { carryOn, landIfReady, listenForLandfall, setSail, voyageCheck } from '../voyage.ts';
import { logError } from '../logger.ts';
import { inSession, type JoinContext } from './context.ts';

// Passage: booking a voyage (a party vote), and sailing on
// after a voyage's event. The rules live in api voyage.ts and shared voyage.ts.

export function registerVoyageHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId, player } = ctx;
  const blocked = (reason: string) => socket.emit('combat:attack:blocked', { reason });
  // After a restart the far shore may have finished while nobody was connected.
  listenForLandfall();
  void landIfReady(campaignId).catch(err => logError('voyage:join', err));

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
      const food = quote.days * (await getHouseRules(campaignId)).foodPerHead;
      const r = await openPoll(campaignId, {
        kind: 'voyage', options: ['Yes', 'No'], rule: 'majority',
        question: `${me} wants to book passage to ${dest} by ${VOYAGE_RULES[mode as VoyageMode].label.toLowerCase()}: ${quote.days} day${quote.days === 1 ? '' : 's'}, ${coinText(quote.fareCp)} each, and ${food} pts of food each (a day's worth a day). Go?`,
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
