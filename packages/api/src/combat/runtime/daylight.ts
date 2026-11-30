// Sunlight at a point (2024 Daylight, meta `sunlight`): a map entity whose `emission` is the bright radius and as much
// again of dim light (shared lights.ts reads it like any lit prop), gone when the spell's time runs out (its
// `expiresAtSecs`: sweepGameTimeExpiries). Magical darkness from a spell of 3rd level or lower that it overlaps is
// dispelled: that spell ends (its caster's concentration, or its cells where nothing holds them).
import { randomUUID } from 'node:crypto';
import type { DungeonEntity, Spell } from 'shared';
import { spellDurationSecs } from 'shared';
import { dungeonOf } from '@/state.ts';
import { saveDungeon } from '@/storage.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { findSpell } from '@/routes/spells.ts';
import { breakConcentration, isConcentratingOn } from '@/combat/runtime/concentration.ts';
import { clearHazardsOf } from '@/combat/runtime/hazards.ts';
import { recomputeLightSources } from '@/combat/runtime/environment.ts';
import { postChat } from '@/partyGroups.ts';

export async function castDaylight(cid: string, casterId: string, casterName: string, spell: Spell, at: { gx: number; gy: number }, nowSecs: number): Promise<void> {
  const meta = spell.combat?.sunlight;
  const dungeon = dungeonOf(cid, casterName);
  if (!meta || !dungeon) return;
  const center = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const entity = {
    id: randomUUID(), type: 'object', name: spell.name, x: center.gx, y: center.gy, discovered: true, cover: 'none',
    emission: meta.radiusFt * 2, expiresAtSecs: nowSecs + (spellDurationSecs(spell) ?? 3600),
  } as DungeonEntity;
  dungeon.entities = [...dungeon.entities, entity];
  // Darkness it overlaps: the bright sphere's reach plus the darkness's own cells (any of them inside it).
  const dark = (dungeon.hazardCells ?? []).filter(h => h.darkness && h.spell && (findSpell(h.spell.name)?.level ?? 99) <= spell.level
    && Math.hypot(h.gx - center.gx, h.gy - center.gy) * 5 <= meta.radiusFt);
  const ended = new Map(dark.map(h => [`${h.spell!.casterId}:${h.spell!.name}`, h.spell!]));
  for (const s of ended.values()) {
    if (await isConcentratingOn(cid, s.casterId, s.name)) await breakConcentration(cid, s.casterId);
    else clearHazardsOf(cid, s.casterId, s.name);
  }
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  await recomputeLightSources(cid, dungeon);
  const gone = [...ended.values()].map(s => s.name);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: sunlight floods the area${gone.length ? `, and ${gone.join(', ')} ${gone.length > 1 ? 'are' : 'is'} dispelled` : ''}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
