import type { TurnContext } from 'shared';
import { footprint } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { fightOf, fightDungeon, getStateEngine } from '@/state.ts';
import { saveDungeon } from '@/storage.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { sizeOf, tokenKey } from '@/combat/ai/planEvaluator.ts';
import { postChat } from '@/partyGroups.ts';
import { rollDice } from '@/combat/dice.ts';

/**
 * Vanishing (2024 PHB — Banishment's demiplane, Blink's Ethereal Plane, Hurl Through Hell's Lower Planes): the creature
 * leaves the battlefield. Its token comes off the map (its space is free), nothing on the battlefield can target or affect
 * it, and it takes no turns while gone; it comes back to the space it left, or the nearest unoccupied one. Kept on the
 * Participant (`vanished`), held by a VanishHook of the spell/feature that did it — so ending that source (concentration
 * broken, the duration up, forceEnd) brings it back. `isVanished` is what the targeting paths ask.
 */
export interface Vanished { plane: string; at: { gx: number; gy: number }; by: string; /** Gone by choice into a refuge (Rope Trick): partyFled counts it as away. */ refuge?: boolean }

export const isVanished = (cid: string, id: string): boolean => !!fightOf(cid, id)?.findParticipant(id)?.vanished;

/** Takes `id` off the battlefield to `plane`, held by `source`. False if it isn't on the map (nothing to take off). */
export async function vanish(cid: string, id: string, plane: string, source: string, refuge = false): Promise<boolean> {
  const fight = fightOf(cid, id);
  const p = fight?.findParticipant(id);
  const map = fight && fightDungeon(cid, fight);
  const key = p && tokenKey(p);
  const at = key ? map?.positions?.[key] : undefined;
  if (!fight || !p || !map?.positions || !key || !at || p.vanished) return false;
  delete map.positions[key];
  p.vanished = { plane, at: { gx: at.gx, gy: at.gy }, by: source, ...(refuge ? { refuge } : {}) };
  getStateEngine(cid).register(new VanishHook({ id: `vanish:${id}`, ownerId: id, source }));
  void saveDungeon(cid, map);
  broadcastDungeon(cid, map);
  void postChat(cid, { text: `${p.name} vanishes to the ${plane}.`, senderName: 'System', timestamp: Date.now() }, [id]);
  return true;
}

/** Brings `id` back to the space it left, or the nearest unoccupied open one. No-op if it isn't gone. */
export async function reappear(cid: string, id: string): Promise<void> {
  const fight = fightOf(cid, id);
  const p = fight?.findParticipant(id);
  const map = fight && fightDungeon(cid, fight);
  if (!p?.vanished || !map) { if (p) p.vanished = undefined; return; }
  const { at } = p.vanished;
  p.vanished = undefined;
  getStateEngine(cid).unregister(`vanish:${id}`);
  if (p.isDead()) return;
  map.positions ??= {};
  const taken = new Set(Object.entries(map.positions).flatMap(([k, pos]) => {
    const other = fight.turnOrder.find(o => tokenKey(o) === k);
    return footprint(pos, other ? sizeOf(other) : 'Medium').map(c => `${c.gx},${c.gy}`);
  }));
  const open = (gx: number, gy: number) => map.cells?.[gy]?.[gx] === 1 && footprint({ gx, gy }, sizeOf(p)).every(c => !taken.has(`${c.gx},${c.gy}`) && map.cells?.[c.gy]?.[c.gx] === 1);
  let cell = at;
  for (let r = 0; !open(cell.gx, cell.gy) && r < 30; r++) {
    const ring = [];
    for (let dx = -r - 1; dx <= r + 1; dx++) for (let dy = -r - 1; dy <= r + 1; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r + 1) ring.push({ gx: at.gx + dx, gy: at.gy + dy });
    cell = ring.find(c => open(c.gx, c.gy)) ?? cell;
  }
  map.positions[tokenKey(p)] = cell;
  void saveDungeon(cid, map);
  broadcastDungeon(cid, map);
  void postChat(cid, { text: `${p.name} reappears.`, senderName: 'System', timestamp: Date.now() }, [id]);
}

/** What keeps a vanished creature gone: its source's hook. Ending it (forceEnd, unregistered by the source's end) brings it back. */
export class VanishHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(): boolean { return false; }
  apply(): void {}
  /** The source ended (concentration broken, Hurl Through Hell's return): back to the battlefield. */
  async forceEnd(engine: StateEngine): Promise<void> {
    await reappear(engine.campaignId, this.ownerId);
  }
}

/**
 * Blink (2024 PHB, 3rd-level Transmutation, 1 minute): at the end of each of your turns roll a d6 — on 4-6 you vanish to the
 * Ethereal Plane, returning at the start of your next turn. ponytail: back in the space you left (RAW: one of your choice
 * within 10 feet); while ethereal you can't affect or be affected by anything (no other creatures are ethereal here).
 */
export class BlinkHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    if (rollDice('1d6') >= 4) {
      await vanish(engine.campaignId, this.ownerId, 'Ethereal Plane', this.source);
      engine.register(new BlinkReturnHook({ id: `blink-return:${this.ownerId}`, ownerId: this.ownerId, source: this.source }));
    }
  }
}

/** Blink's return at the start of the caster's next turn. */
class BlinkReturnHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(ctx: TurnContext): boolean { return ctx.participantId === this.ownerId; }
  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
    await reappear(engine.campaignId, this.ownerId);
  }
}
