import { attackDamages, hasLineOfSight, closedDoorCells, type Spell, type CreatureType, type Dungeon } from 'shared';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { fightOf, dungeonOf, positionsOf, getStateEngine } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { postChat } from '../../partyGroups.ts';
import { thinks } from '@/combat/runtime/thoughts.ts';

type Cell = { gx: number; gy: number };
interface Candidate { id: string; name: string; at: Cell; type: CreatureType; poisonous: boolean; thinking: boolean }

const distFt = (a: Cell, b: Cell) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;
const bearing = (from: Cell, to: Cell) => {
  const dx = to.gx - from.gx, dy = to.gy - from.gy;
  return `${dy < 0 ? 'north' : dy > 0 ? 'south' : ''}${dx > 0 ? 'east' : dx < 0 ? 'west' : ''}` || 'here';
};

/** The ongoing spells affecting `targetId`, by name: every hook it carries that a spell put there. */
export function spellsAffecting(cid: string, targetId: string): string[] {
  return getStateEngine(cid).sourcesOwnedBy(targetId).filter(s => findSpell(s));
}

/** Everything with a body the caster could sense: the fight's creatures and players, or out of one the dungeon's placed creatures. */
function candidates(cid: string, casterId: string, casterName: string): { from: Cell; found: Candidate[]; dungeon: Dungeon | undefined } | undefined {
  const dungeon = dungeonOf(cid, casterName);
  const from = positionsOf(cid, casterName)[casterName] ?? positionsOf(cid, casterName)[casterId];
  if (!from) return undefined;
  const fight = fightOf(cid, casterId);
  if (fight) {
    const found = [...fight.enemies, ...fight.players].filter(p => p.id !== casterId && !p.isDead()).flatMap(p => {
      const at = positionsOf(cid, casterName)[tokenKey(p)];
      return at ? [{ id: p.id, name: p.name, at, type: spellTypeOf(cid, p), poisonous: !!p.creature?.attacks.some(a => attackDamages(a).some(d => d.damageType?.toLowerCase() === 'poison')), thinking: thinks(cid, p.id) }] : [];
    });
    return { from, found, dungeon };
  }
  const found = (dungeon?.entities ?? []).filter(e => e.type === 'creature' && e.statBlock).map(e => ({
    id: e.id, name: e.name, at: { gx: e.x, gy: e.y }, type: (e.statBlock!.creatureType ?? 'Humanoid') as CreatureType,
    poisonous: e.statBlock!.attacks.some(a => attackDamages(a).some(d => d.damageType?.toLowerCase() === 'poison')),
    thinking: e.statBlock!.languages ? e.statBlock!.languages.length > 0 : !['Beast', 'Ooze', 'Plant', 'Construct'].includes(e.statBlock!.creatureType ?? 'Humanoid'),
  }));
  return { from, found, dungeon };
}

/**
 * What a "you sense…" spell tells its caster (SpellCombatMeta.senses): the lines for everything within range, not through a wall or shut door.
 * One reading at the cast. Empty when there is no map position to measure from.
 */
export function senseNearby(cid: string, casterId: string, casterName: string, spell: Spell): string[] | undefined {
  const spec = spell.combat?.senses;
  const here = spec && candidates(cid, casterId, casterName);
  if (!spec || !here) return undefined;
  const blocked = here.dungeon ? closedDoorCells(here.dungeon) : undefined;
  const lines: string[] = [];
  for (const c of here.found) {
    if (distFt(here.from, c.at) > spec.rangeFt) continue;
    if (here.dungeon?.cells && !hasLineOfSight(here.dungeon.cells, here.from.gx, here.from.gy, c.at.gx, c.at.gy, blocked)) continue;
    const where = `${distFt(here.from, c.at)} ft ${bearing(here.from, c.at)}`;
    if (spec.creatureTypes?.includes(c.type)) lines.push(`a ${c.type} (${c.name}), ${where}`);
    if (spec.poisonous && c.poisonous) lines.push(`a poisonous creature (${c.name}), ${where}`);
    if (spec.thinking && c.thinking) lines.push(`a thinking mind (${c.name}), ${where}`);
    if (spec.spellEffects) {
      const schools = [...new Set(spellsAffecting(cid, c.id).map(s => findSpell(s)!.school))];
      if (schools.length) lines.push(`magic on ${c.name} (${schools.join(', ')}), ${where}`);
    }
  }
  return lines;
}

/** The kind of danger a trap poses, in a few words — never where it is (Find Traps). */
function trapNature(e: Dungeon['entities'][number]): string {
  const t = e.trap;
  if (t?.kind === 'seal') return 'one that seals a way shut';
  const types = [...new Set((t?.effects ?? []).filter(x => x.type === 'damage' && x.damageType).map(x => x.damageType!))];
  const conditions = [...new Set((t?.effects ?? []).filter(x => x.type === 'condition' && x.condition).map(x => x.condition!))];
  if (!types.length && !conditions.length) return t?.save ? 'one that springs on whoever triggers it' : 'one that raises an alarm';
  return `one that ${[types.length ? `deals ${types.join(' and ')} damage` : '', conditions.length ? `leaves its victim ${conditions.join(' and ')}` : ''].filter(Boolean).join(' and ')}`;
}

/** Traps within range and in sight of the caster (a sprung seal is spent), as the kind of danger each is. */
export function sensedTraps(cid: string, casterId: string, casterName: string, rangeFt: number): string[] {
  const dungeon = dungeonOf(cid, casterName);
  const from = positionsOf(cid, casterName)[casterName] ?? positionsOf(cid, casterName)[casterId];
  if (!dungeon || !from) return [];
  const blocked = closedDoorCells(dungeon);
  return dungeon.entities
    .filter(e => e.type === 'trap' && !(e.trap?.kind === 'seal' && e.trap.sprung))
    .filter(e => distFt(from, { gx: e.x, gy: e.y }) <= rangeFt && hasLineOfSight(dungeon.cells, from.gx, from.gy, e.x, e.y, blocked))
    .map(trapNature);
}

/** Tells the caster, in the caster's chat, what a sensing or revealing spell found (`senses`, `revealsSpells` on the creatures touched). */
export async function revealToCaster(cid: string, casterId: string, casterName: string, spell: Spell, targetIds: string[] = []): Promise<void> {
  const parts: string[] = [];
  const sensed = senseNearby(cid, casterId, casterName, spell);
  const spec = spell.combat?.senses;
  if (spec?.traps) {
    const traps = sensedTraps(cid, casterId, casterName, spec.rangeFt);
    parts.push(traps.length ? `${spell.name}: you sense ${traps.length === 1 ? 'a trap' : `${traps.length} traps`} within ${spec.rangeFt} feet — ${traps.join('; ')}.` : `${spell.name}: you sense no trap within ${spec.rangeFt} feet.`);
  } else if (sensed) parts.push(sensed.length ? `${spell.name}: you sense ${sensed.join('; ')}.` : `${spell.name}: you sense nothing within ${spell.combat!.senses!.rangeFt} feet.`);
  if (spell.combat?.revealsSpells) {
    for (const id of targetIds) {
      const name = fightOf(cid, id)?.findParticipant(id)?.name ?? id;
      const spells = spellsAffecting(cid, id);
      parts.push(spells.length ? `${spell.name}: ${name} is affected by ${spells.join(', ')}.` : `${spell.name}: no ongoing spell is affecting ${name}.`);
    }
  }
  for (const text of parts) await postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
