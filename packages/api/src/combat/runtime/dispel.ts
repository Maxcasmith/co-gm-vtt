// Ending spells on a target (2024 Dispel Magic, meta `dispels`): every ongoing spell on the creature or object picked —
// one the caster's own slot level reaches ends outright; a higher one only on a check with the caster's spellcasting
// ability against DC 10 + its level. "Ongoing spells on it" are what the engine keeps of them: a concentration spell
// that holds it (its caster's concentration ends: the whole spell does), and a lasting one's pieces — its hooks, its
// lasting grants (activePotions), a raised Hit Point maximum (Aid), a weapon made magic (Magic Weapon), an Arcane Lock.
import type { Spell } from 'shared';
import { spellcastingAbilityFor } from 'shared';
import { fightOf, getStateEngine, dungeonOf } from '@/state.ts';
import { getCharacter, listCharacters, saveDungeon } from '@/storage.ts';
import { findSpell } from '@/routes/spells.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { conditionsHolder } from '@/combat/runtime/statusEffects.ts';
import { endLastingFrom } from '@/combat/runtime/potions.ts';
import { endHpBoost } from '@/combat/runtime/hpBoost.ts';
import { endWeaponBoost } from '@/combat/runtime/magicWeapon.ts';
import { rollCheck, emitCombatRoll } from '@/combat/runtime/rolls.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { postChat } from '@/partyGroups.ts';

type Ongoing = { spell: Spell; end: () => Promise<void> };

/** The spell a hook or effect source names ("Heat Metal (scorched)" is Heat Metal's). */
const spellOf = (source: string) => findSpell(source) ?? findSpell(source.replace(/ \([^)]*\)$/, ''));

/** Every spell ongoing on creature `id`, once each, with how to end it there. */
export async function spellsOnCreature(cid: string, id: string): Promise<Ongoing[]> {
  const found = new Map<string, Ongoing>();
  const add = (source: string, end: () => Promise<void>) => { const spell = spellOf(source); if (spell?.level && !found.has(spell.name)) found.set(spell.name, { spell, end }); };
  // Held by someone's concentration: ending it ends their concentration (the spell, everywhere).
  const holders = [...new Set([...(fightOf(cid, id)?.turnOrder.map(p => p.id) ?? []), ...(await listCharacters(cid)).map(c => c.id)])];
  for (const holderId of holders) {
    const link = (await conditionsHolder(cid, holderId))?.conditions?.find(c => c.name === 'Concentrating')?.concentration;
    if (link && (link.targetIds.includes(id) || link.conditions?.some(c => c.targetId === id))) add(link.spellName, () => breakConcentration(cid, holderId));
  }
  const engine = getStateEngine(cid);
  for (const source of engine.sourcesOwnedBy(id)) add(source, async () => engine.unregisterBySource(id, source));
  const char = await getCharacter(cid, id);
  for (const p of char?.activePotions ?? []) if (p.from) { const from = p.from; add(from.spell, () => endLastingFrom(cid, [id], from.casterId, from.spell)); }
  for (const b of char?.hpBoosts ?? []) add(b.source, () => endHpBoost(cid, id, b.source));
  for (const item of char?.inventory ?? []) {
    const boost = (item as { spellBonus?: { source: string } }).spellBonus;
    if (boost) add(boost.source, () => endWeaponBoost(cid, id, item.id));
  }
  return [...found.values()];
}

/** The spells on a door or container (an Arcane Lock). */
function spellsOnObject(cid: string, casterName: string, entityId: string): Ongoing[] {
  const dungeon = dungeonOf(cid, casterName);
  const entity = dungeon?.entities.find(e => e.id === entityId);
  const lock = findSpell('Arcane Lock');
  if (!dungeon || !entity?.arcaneLock || !lock) return [];
  return [{ spell: lock, end: async () => {
    delete entity.arcaneLock;
    if (entity.type === 'loot') entity.locked = false;
    else if (entity.doorState === 'locked') entity.doorState = 'closed';
    await saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  } }];
}

/** Dispel Magic on the first target: what it ends, what holds. */
export async function resolveDispel(cid: string, casterId: string, casterName: string, spell: Spell, slotLevel: number, targetIds: string[]): Promise<void> {
  const targetId = targetIds[0];
  if (!targetId) return;
  const onObject = !!dungeonOf(cid, casterName)?.entities.some(e => e.id === targetId);
  const ongoing = onObject ? spellsOnObject(cid, casterName, targetId) : await spellsOnCreature(cid, targetId);
  const caster = await getCharacter(cid, casterId);
  const ended: string[] = [], held: string[] = [];
  for (const o of ongoing) {
    let ends = o.spell.level <= slotLevel;
    if (!ends && caster) {
      const dc = 10 + o.spell.level;
      const breakdown = rollCheck(getStateEngine(cid), casterId, caster.stats, caster, caster, spellcastingAbilityFor(caster, spell.name));
      emitCombatRoll(cid, casterId, { actorName: casterName, label: `${spell.name} vs ${o.spell.name}`, dc, success: breakdown.total >= dc, breakdown });
      ends = breakdown.total >= dc;
    }
    if (ends) { await o.end(); ended.push(o.spell.name); } else held.push(o.spell.name);
  }
  const what = fightOf(cid, targetId)?.findParticipant(targetId)?.name ?? (await getCharacter(cid, targetId))?.name ?? 'it';
  const text = ongoing.length
    ? `${casterName} casts ${spell.name} on ${what}${ended.length ? `: ${ended.join(', ')} ${ended.length > 1 ? 'end' : 'ends'}` : ''}${held.length ? `${ended.length ? ';' : ':'} ${held.join(', ')} ${held.length > 1 ? 'hold' : 'holds'}` : ''}.`
    : `${casterName} casts ${spell.name} on ${what} — no spell there to end.`;
  void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** Remove Curse: every curse spell on the creature touched ends, whatever its level. */
export async function resolveRemoveCurse(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[]): Promise<void> {
  const targetId = targetIds[0];
  if (!targetId) return;
  const curses = (await spellsOnCreature(cid, targetId)).filter(o => o.spell.combat?.curse);
  for (const o of curses) await o.end();
  const what = fightOf(cid, targetId)?.findParticipant(targetId)?.name ?? (await getCharacter(cid, targetId))?.name ?? 'it';
  const text = curses.length ? `${casterName} casts ${spell.name} on ${what}: ${curses.map(o => o.spell.name).join(', ')} ${curses.length > 1 ? 'are' : 'is'} lifted.` : `${casterName} casts ${spell.name} on ${what} — no curse there to lift.`;
  void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
