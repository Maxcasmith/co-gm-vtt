import type { Character, Dungeon } from 'shared';
import { characterLightRangeFt } from 'shared';
import { listCharacters, readManifest, saveDungeon } from '../../storage.ts';
import { toClientDungeon, broadcastDungeon } from '../../dungeon/index.ts';
import { dungeonsIn, fightOf, getStateEngine, stateEngines } from '../../state.ts';
import type { GameTimeExpiryHook } from '../stateEngine/hooks/ExpiryHook.ts';
import type { IlluminationSourceHook } from '../stateEngine/hooks/IlluminationSourceHook.ts';
import { tokenKey } from '../ai/planEvaluator.ts';

/** Where a light-shedding owner's glow sits on the map: its token key (a player's name, anyone else's id — see tokenKey). */
function lightKeyFor(cid: string, ownerId: string, chars: Character[]): string {
  const participant = fightOf(cid, ownerId)?.findParticipant(ownerId);
  if (participant) return tokenKey(participant);
  return chars.find(c => c.id === ownerId)?.name ?? ownerId;
}

/**
 * Every active light radius, token key → ft: whatever each character holds lit (a torch) plus every
 * live illuminationSource hook (Light, Dancing Lights, Starry Wisp). Same key as Dungeon.lightSources
 * wants — the character's *name*, not id, since Dungeon.positions is keyed by name for player tokens
 * (see GamePage.tsx's `tokenPositions[character.name]`). One owner with several sources keeps the widest.
 */
export async function computeLightSources(cid: string): Promise<Record<string, number>> {
  const chars = await listCharacters(cid);
  const out: Record<string, number> = {};
  const add = (key: string, rangeFt: number) => { if (rangeFt > 0) out[key] = Math.max(out[key] ?? 0, rangeFt); };
  for (const c of chars) add(c.name, characterLightRangeFt(c));
  for (const h of getStateEngine(cid).getHooksByKind('illuminationSource') as IlluminationSourceHook[]) {
    add(lightKeyFor(cid, h.ownerId, chars), h.radiusFt);
  }
  return out;
}

/**
 * Re-derives the dungeon's `lightSources` and re-broadcasts it if it changed. The one writer: called
 * on equip/unequip (inventory.ts), right after a light spell registers (registerSpellHooks), once per
 * turn-start (covers a round-based source expiring — runTurnStart runs it after the expiry prune) and
 * when game time sweeps a timed one away. Cheap no-op when nothing changed.
 */
export async function recomputeLightSources(cid: string, dungeon: Dungeon | undefined): Promise<void> {
  if (!dungeon) return;
  const next = await computeLightSources(cid);
  const prev = dungeon.lightSources ?? {};
  const same = Object.keys(next).length === Object.keys(prev).length && Object.entries(next).every(([k, v]) => prev[k] === v);
  if (same) return;
  dungeon.lightSources = next;
  broadcastDungeon(cid, dungeon);
}

/**
 * The other half of HookDuration's 'gameTime' — round/turn expiries fire off the combat turn
 * loop (ExpiryHook/RoundExpiryHook), but game-time ones have no turn loop to ride during
 * exploration, so nothing fires them automatically. Call this wherever worldTimeSecs actually
 * advances (today: effects.ts's 'advanceTime' narration effect) and it sweeps every campaign
 * with a live StateEngine for GameTimeExpiryHooks whose timestamp has passed. Reusable by any
 * future gameTime spell — it doesn't know or care which one registered a given hook.
 */
export function sweepGameTimeExpiries(cid: string, currentSecs: number): void {
  // A party-placed trap (Snare, Alarm) is gone when its spell runs out, even if nobody ever steps on it.
  for (const d of dungeonsIn(cid)) {
    const left = d.entities.filter(e => e.expiresAtSecs === undefined || e.expiresAtSecs > currentSecs);
    if (left.length === d.entities.length) continue;
    d.entities = left;
    void saveDungeon(cid, d);
    broadcastDungeon(cid, d);
  }
  const engine = stateEngines.get(cid);
  if (!engine) return;
  const due = engine.getHooksByKind('gameTimeExpiry') as GameTimeExpiryHook[];
  for (const hook of due) {
    if (hook.expiresAtSecs > currentSecs) continue;
    void hook.apply({ round: 0 }, engine);
  }
  if (due.length) for (const d of dungeonsIn(cid)) void recomputeLightSources(cid, d);
}

/** Current worldTimeSecs for a campaign — the anchor a `gameTime` duration's relative `gameSecs` is added to at cast time. */
export async function getWorldTimeSecs(cid: string): Promise<number> {
  const manifest = await readManifest(cid);
  return manifest?.worldTimeSecs ?? 43200;
}

