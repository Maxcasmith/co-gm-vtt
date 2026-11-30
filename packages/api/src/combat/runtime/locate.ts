// Finding the nearest thing of a named kind (2024 Locate Animals or Plants, Locate Object; meta `locates`). The caster
// names the kind (the cast's `question`); the engine looks over the map: creatures of the listed types, or objects and
// what containers hold. The nearest match is told to the caster — with its distance for a creature, its direction only
// for an object. Nothing on the map: the DM is asked to answer for the world beyond it (the range reaches far past a map).
import type { CreatureType, Spell } from 'shared';
import { dungeonOf, fightOf, positionsOf } from '@/state.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { postChat } from '@/partyGroups.ts';

type Cell = { gx: number; gy: number };
const STOP = new Set(['a', 'an', 'the', 'of', 'my', 'some', 'any', 'our', 'their', 'nearest', 'closest']);
const singular = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** The words a name must hold to match what the caster asked for ("giant rats" → giant, rat). */
export function queryWords(query: string): string[] {
  return query.toLowerCase().split(/[^a-z']+/).filter(w => w && !STOP.has(w)).map(singular);
}
export const matches = (words: string[], name: string) => words.length > 0 && words.every(w => name.toLowerCase().includes(w));

const bearing = (from: Cell, to: Cell) => {
  const dx = to.gx - from.gx, dy = to.gy - from.gy;
  return `${dy < 0 ? 'north' : dy > 0 ? 'south' : ''}${dx > 0 ? 'east' : dx < 0 ? 'west' : ''}`;
};
const feet = (a: Cell, b: Cell) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;
const reach = (ft: number) => (ft >= 5280 ? `${Math.round(ft / 5280)} miles` : `${ft} feet`);

interface Found { name: string; at: Cell; within?: string }

function candidates(cid: string, casterId: string, casterName: string, kind: 'creature' | 'object', types: CreatureType[] | undefined): Found[] {
  const dungeon = dungeonOf(cid, casterName);
  if (!dungeon) return [];
  const typeOk = (t: CreatureType | undefined) => !types || types.includes(t ?? 'Humanoid');
  if (kind === 'creature') {
    const fight = fightOf(cid, casterId);
    const inFight = fight ? fight.turnOrder.filter(p => p.creature && !p.isDead() && typeOk(p.creature.creatureType)).flatMap(p => {
      const at = positionsOf(cid, tokenKey(p))[tokenKey(p)];
      return at ? [{ name: p.name, at }] : [];
    }) : [];
    const placed = dungeon.entities.filter(e => e.type === 'creature' && typeOk(e.statBlock?.creatureType)).map(e => ({ name: e.name, at: { gx: e.x, gy: e.y } }));
    return [...inFight, ...placed];
  }
  return dungeon.entities.flatMap(e => {
    const at = { gx: e.x, gy: e.y };
    if (e.type === 'object') return [{ name: e.name, at }];
    if (e.type === 'loot') return [{ name: e.name, at }, ...(e.contents ?? []).map(item => ({ name: item, at, within: e.name }))];
    return [];
  });
}

/** Tells the caster where the nearest match is, or asks the DM about the world beyond the map. */
export async function resolveLocate(cid: string, casterId: string, casterName: string, spell: Spell, query: string): Promise<void> {
  const l = spell.combat?.locates;
  if (!l) return;
  const say = (text: string) => postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
  const from = positionsOf(cid, casterName)[casterName] ?? positionsOf(cid, casterName)[casterId];
  const words = queryWords(query);
  const found = from ? candidates(cid, casterId, casterName, l.kind, l.creatureTypes)
    .filter(c => matches(words, c.name) && feet(from, c.at) <= l.rangeFt)
    .sort((a, b) => feet(from, a.at) - feet(from, b.at))[0] : undefined;
  if (!found || !from) {
    await say(`${spell.name}: no ${query.trim()} on this map. (DM: if one lies within ${reach(l.rangeFt)} of ${casterName} beyond it, give its direction${l.kind === 'creature' ? ' and distance' : ''}; otherwise there is none.)`);
    return;
  }
  const dir = bearing(from, found.at);
  if (l.kind === 'creature') await say(`${spell.name}: the closest ${found.name} is ${dir ? `${feet(from, found.at)} ft ${dir}` : 'right here'}.`);
  else await say(`${spell.name}: ${found.name} lies ${dir ? `to the ${dir}` : 'right here'}${found.within ? ` (in ${found.within})` : ''}.`);
}
