// A breath given by another's spell (2024 Dragon's Breath): the creature touched holds `breathGrant` on its sheet, and with it the
// "Dragon's Breath (exhale)" feature spell (shared featureSpells.ts, free: a Magic action as often as it likes). It ends with the
// caster's concentration (breakConcentration → endBreathsFrom).
import type { Spell } from 'shared';
import { resolveSpellDamageDice } from 'shared';
import { getCharacter, listCharacters, updateCharacter } from '@/storage.ts';
import { io, playerSocketIds } from '@/state.ts';

const tell = (id: string) => { const sid = playerSocketIds.get(id); if (sid) io.to(sid).emit('character:reward:update', { characterId: id }); };

export async function grantBreath(cid: string, casterId: string, spell: Spell, casterLevel: number, slotLevel: number, dc: number, targetIds: string[], picked: string | undefined): Promise<string[]> {
  const g = spell.combat?.grantsBreath;
  if (!g) return [];
  const damageType = g.damageTypes.find(t => t === picked) ?? g.damageTypes[0]!;
  const dice = resolveSpellDamageDice(g.dice, casterLevel, slotLevel) ?? g.dice.base ?? '3d6';
  const holders: string[] = [];
  for (const id of targetIds.slice(0, 1)) {
    if (!(await getCharacter(cid, id))) continue; // shortcut: heroes only — a creature ally has no hotbar to exhale from
    await updateCharacter(cid, id, c => ({ ...c, breathGrant: { damageType, dice, dc, casterId } }));
    tell(id); holders.push(id);
  }
  return holders;
}

/** The caster's concentration ended: every breath they gave goes. */
export async function endBreathsFrom(cid: string, casterId: string): Promise<void> {
  for (const c of await listCharacters(cid)) {
    if (c.breathGrant?.casterId !== casterId) continue;
    await updateCharacter(cid, c.id, x => { const { breathGrant: _g, ...rest } = x; return rest; });
    tell(c.id);
  }
}
