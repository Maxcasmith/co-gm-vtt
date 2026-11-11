import { hiddenFrom } from '../runtime/invisibility.ts';
import { closedDoorCells, creatureInArea, hasLineOfSight, resolveAoeOrigin, spellRangeFeet } from 'shared';
import type { Spell } from 'shared';
import type { Participant } from '../../domain/encounter.ts';
import type { TacticalContext } from '../ai/types.ts';
import { posOf, sizeOf } from '../ai/planEvaluator.ts';
import { dungeonOf } from '../../state.ts';

/** Where an AI caster puts an area template, and who is inside it — everyone, friend or foe, exactly as for a human's click. */
export interface AreaPlacement {
  originGx: number;
  originGy: number;
  aimGx: number;
  aimGy: number;
  /** Everyone standing in the template that the effect can reach (the caster themself only when it is centred away from them, like Fireball). */
  inside: Participant[];
  /** Signed value of the placement: what it does to the other side minus what it does to ours. */
  net: number;
  hostiles: number;
  friends: number;
}

/** Aim points tried for a directional template (cone/line/cube from the caster), beside one at each creature. */
const COMPASS = 16;

/**
 * The template for one mouse position, as the targeting UI would draw it (resolveAoeOrigin + inArea, both shared
 * with the client). `valueOf` is the signed worth of the spell on one creature (positive on the other side).
 * Only creatures the effect can reach count: a wall between the origin and a creature shelters it.
 */
function placementFor(
  spell: Spell, ctx: TacticalContext, mouse: { gx: number; gy: number }, valueOf: (p: Participant) => number,
): AreaPlacement | undefined {
  const area = spell.combat?.area;
  const from = posOf(ctx, ctx.actor);
  if (!area || !from) return undefined;
  const o = resolveAoeOrigin(area, from, mouse, spellRangeFeet(spell));
  const dungeon = dungeonOf(ctx.cid, ctx.actor.name);
  const doors = dungeon ? closedDoorCells(dungeon, { forMovement: false }) : undefined;
  // A directional template aimed at its own origin has no direction (it would fill the map): not a placement.
  if (o.isSelf && Math.hypot(o.dirGx - o.originGx, o.dirGy - o.originGy) < 0.01 && area.shape !== 'sphere' && area.shape !== 'emanation' && area.shape !== 'cylinder') return undefined;
  const cell = { gx: Math.floor(o.originGx), gy: Math.floor(o.originGy) };
  // A point the caster picks has to be somewhere they can see; a template from the caster themself always is.
  if (!o.isSelf && dungeon && (dungeon.cells[cell.gy]?.[cell.gx] === 0 || !hasLineOfSight(dungeon.cells, from.gx, from.gy, cell.gx, cell.gy, doors))) return undefined;
  const inside = ctx.allParticipants.filter(p => {
    if (p.isDown()) return false;
    const pos = posOf(ctx, p);
    if (!pos || !creatureInArea(area, o.originGx, o.originGy, o.dirGx, o.dirGy, pos, sizeOf(p), o.isSelf, { originElevFt: o.isSelf ? ctx.actor.elevationFt : 0, elevFt: p.elevationFt })) return false;
    return !dungeon || hasLineOfSight(dungeon.cells, cell.gx, cell.gy, pos.gx, pos.gy, doors);
  });
  let net = 0, hostiles = 0, friends = 0;
  for (const p of inside) {
    net += valueOf(p);
    if (p.teamId === ctx.actor.teamId) friends++; else hostiles++;
  }
  return { originGx: o.originGx, originGy: o.originGy, aimGx: o.dirGx, aimGy: o.dirGy, inside, net, hostiles, friends };
}

/**
 * Tries every legal way to put `spell`'s template down and returns the best one: the most creatures of the other
 * side caught net of our own (so a cone across three enemies beats one on a single enemy, and one that also
 * catches a friend has to make up for it), then the highest damage. Point-origin shapes are tried centred on
 * every cell in reach and in sight; directional ones aimed at every creature and around the compass. Undefined
 * when nothing catches an enemy.
 */
export function bestAreaPlacement(spell: Spell, ctx: TacticalContext, valueOf: (p: Participant) => number): AreaPlacement | undefined {
  const area = spell.combat?.area;
  const from = posOf(ctx, ctx.actor);
  if (!area || !from) return undefined;
  const candidates: { gx: number; gy: number }[] = [];
  const selfOrigin = area.origin === 'self' || spellRangeFeet(spell) <= 0;
  if (selfOrigin) {
    candidates.push({ gx: from.gx + 1.5, gy: from.gy + 0.5 });
    for (const p of ctx.allParticipants) { const pos = hiddenFrom(ctx.cid, ctx.actor.id, p.id) ? undefined : posOf(ctx, p); if (pos) candidates.push({ gx: pos.gx + 0.5, gy: pos.gy + 0.5 }); } // an unseen creature is not somewhere to aim at
    for (let i = 0; i < COMPASS; i++) {
      const a = (i / COMPASS) * 2 * Math.PI;
      candidates.push({ gx: from.gx + 0.5 + Math.cos(a) * 10, gy: from.gy + 0.5 + Math.sin(a) * 10 });
    }
  } else {
    const rangeCells = Math.min(spellRangeFeet(spell) / 5, 40);
    const radius = Math.ceil(area.size / 5);
    const spots = ctx.allParticipants.map(p => posOf(ctx, p)).filter((q): q is { gx: number; gy: number } => !!q);
    const gx0 = Math.min(...spots.map(q => q.gx)) - radius, gx1 = Math.max(...spots.map(q => q.gx)) + radius;
    const gy0 = Math.min(...spots.map(q => q.gy)) - radius, gy1 = Math.max(...spots.map(q => q.gy)) + radius;
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
      if (Math.max(Math.abs(gx - from.gx), Math.abs(gy - from.gy)) <= rangeCells) candidates.push({ gx: gx + 0.5, gy: gy + 0.5 });
    }
  }
  let best: AreaPlacement | undefined;
  for (const mouse of candidates) {
    const placed = placementFor(spell, ctx, mouse, valueOf);
    if (!placed || !placed.hostiles) continue;
    const spread = placed.hostiles - placed.friends;
    if (!best || spread > best.hostiles - best.friends || (spread === best.hostiles - best.friends && placed.net > best.net)) best = placed;
  }
  return best;
}
