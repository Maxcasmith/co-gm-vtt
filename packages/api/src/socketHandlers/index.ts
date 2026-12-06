import { registerCodexHandlers } from './codex.ts';
import { io } from '../state.ts';
import '../combat/stateEngine/hooks/TacticalMindHook.ts'; // registers itself on every campaign's StateEngine
import '@/combat/stateEngine/hooks/DarkOnesOwnLuckHook.ts'; // likewise: a Fiend warlock's +1d10 on a check or save
import '@/combat/stateEngine/hooks/FateHook.ts'; // Epic Boon of Fate: ±2d4 on a nearby save or check
import '@/combat/stateEngine/hooks/IndomitableHook.ts'; // likewise: a Fighter's reroll of a failed save
import '@/combat/stateEngine/hooks/ResolveHook.ts'; // likewise: what charges the Resolve meter
import '@/combat/stateEngine/hooks/HeroicInspirationHook.ts'; // likewise: the 2024 reroll on a failed d20 test
import { getCharacter } from '../storage.ts';
import { tokenMatches } from '../characterAuth.ts';
import { registerJoin, registerDisconnectHandler } from './connection.ts';
import { registerRollHandlers } from './rolls.ts';
import { registerChatHandlers } from './chat.ts';
import { registerNoteHandlers } from './notes.ts';
import { registerReminderHandlers } from './reminders.ts';
import { registerCombatHandlers } from './combat.ts';
import { registerInventoryHandlers } from './inventory.ts';
import { registerRestHandlers } from './rest.ts';
import { registerPollHandlers } from './polls.ts';
import { registerTradeHandlers } from './trades.ts';
import { registerGoalHandlers } from './goals.ts';
import { registerGroupHandlers } from './groups.ts';
import { registerSceneHandlers } from './scenes.ts';
import { registerLevelUpHandlers } from './levelUp.ts';
import { registerEnemySkillHandlers } from './enemySkill.ts';
import { registerWorldMapHandlers } from './worldMap.ts';
import { registerVoyageHandlers } from './voyage.ts';
import { registerShopHandlers } from './shop.ts';
import { registerBoardHandlers } from './missives.ts';
import { registerCraftingHandlers } from './crafting.ts';
import { registerTownMoveHandlers } from './townMove.ts';
import type { JoinContext } from './context.ts';
import { scopeSocketHandlers } from '../requestScope.ts';
import type { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import { gmSeat } from '../coGm/owner.ts';
import { registerGmSeat } from './gm.ts';

/** What a game socket must present in its handshake (`io(url, { auth })`) — issued by POST /party/auth or creation. */
interface HandshakeAuth { campaignId?: unknown; characterId?: unknown; token?: unknown; gm?: unknown; gmToken?: unknown }

export function registerSocketHandlers(): void {
  // The only way into the game: a character's current login token. The socket is bound to that
  // character and campaign for its whole life — every handler below reads identity from here,
  // never from an event payload (CLAUDE-README "Character auth").
  io.use((socket, next) => {
    const { campaignId, characterId, token, gm, gmToken } = (socket.handshake.auth ?? {}) as HandshakeAuth;
    // A co-GM game's GM: no character. The seat is proven by coGm/owner.ts gmSeat: the GM's lobby login (`gmToken`),
    // else like session control — the owning account's login cookie on SaaS, the host machine on desktop.
    if (gm === true) {
      if (typeof campaignId !== 'string') return next(new Error('unauthorized'));
      const req = socket.request as unknown as Request;
      cookieParser()(req, {} as Response, () => {
        void gmSeat(campaignId, req, gmToken).then(seat => {
          if (seat !== 'ok') return next(new Error(seat === 'expired' ? 'TOKEN_EXPIRED' : 'unauthorized'));
          socket.data = { campaignId, gm: true };
          next();
        }, () => next(new Error('unauthorized')));
      });
      return;
    }
    if (typeof campaignId !== 'string' || typeof characterId !== 'string') return next(new Error('unauthorized'));
    void getCharacter(campaignId, characterId).then(char => {
      const finished = char?.deathState === 'permadead' || char?.deathState === 'buried';
      if (!char || finished || !tokenMatches(char, token)) return next(new Error('unauthorized'));
      socket.data = { campaignId, charId: char.id, player: char.name };
      next();
    }, () => next(new Error('unauthorized')));
  });

  io.on('connection', (socket) => {
    const data = socket.data;
    // The GM's seat registers none of the handlers below: each of them acts as the socket's character.
    if ('gm' in data) {
      scopeSocketHandlers({ socket: socket as JoinContext['socket'], campaignId: data.campaignId });
      registerGmSeat(socket, data.campaignId);
      return;
    }
    const ctx: JoinContext = { socket: socket as JoinContext['socket'], ...data };
    // First: every handler below then runs tagged with this game, for credits and the usage log.
    scopeSocketHandlers(ctx);
    registerJoin(ctx);
    registerRollHandlers(ctx);
    registerChatHandlers(ctx);
    registerNoteHandlers(ctx);
    registerReminderHandlers(ctx);
    registerCombatHandlers(ctx);
    registerInventoryHandlers(ctx);
    registerRestHandlers(ctx);
    registerPollHandlers(ctx);
    registerTradeHandlers(ctx);
    registerGoalHandlers(ctx);
    registerGroupHandlers(ctx);
    registerLevelUpHandlers(ctx);
    registerEnemySkillHandlers(ctx);
    registerWorldMapHandlers(ctx);
    registerVoyageHandlers(ctx);
    registerShopHandlers(ctx);
    registerBoardHandlers(ctx);
    registerCraftingHandlers(ctx);
    registerCodexHandlers(ctx);
    registerTownMoveHandlers(ctx);
    registerSceneHandlers(ctx);
    registerDisconnectHandler(ctx);
  });
}
