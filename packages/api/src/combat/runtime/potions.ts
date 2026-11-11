// Drinking an Alchemy potion (shared types/magicItems.ts, base "potion"). Its instant parts happen at once — temporary
// HP, a poison's damage and condition (a save at its DC), conditions cured; its heal is the item's healDice, applied by
// resolvePlayerItemUse like any healing potion's. Its lasting parts go on the drinker as an ActivePotion: the passive
// ones (resistance, immunity, speed, light, +AC/saves, AC floor, initiative) count through workingDesigns like a worn
// item's, a few need a hook or a condition laid here, and the rest no engine plays yet — the DM does, from the
// drinker's summary (laterbase "Potion effects with no engine yet"). They end on the world clock, elixirs on a Long Rest.
// A poison can coat a weapon or ammunition instead (rules/poisonCoating.ts, inventory.ts coatWith); landCoating lands it.
import { randomUUID } from 'node:crypto';
import { DAMAGE_TYPES, POTION_DURATION_LABELS, POTION_DURATION_SECS, describePart, potionLasts, setTempHp, spellDurationSecs, uncoatInInventory } from 'shared';
import type { ActivePotion, Character, Coating, Condition, Item, ItemDesign, ItemPart, Spell } from 'shared';
import { getCharacter, listCharacters, updateCharacter } from '@/storage.ts';
import { dungeonOf, fightOf, getStateEngine, io, playerSocketIds } from '@/state.ts';
import { rollDice } from '@/combat/dice.ts';
import { applyDamageToPlayer, grantTempHpToPlayer } from '@/combat/runtime/damage.ts';
import { applyCondition, clearCondition } from '@/combat/runtime/statusEffects.ts';
import { getWorldTimeSecs, recomputeLightSources } from '@/combat/runtime/environment.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { postChat } from '@/partyGroups.ts';
import { ConditionImmunityHook } from '@/combat/stateEngine/hooks/ConditionImmunityHook.ts';
import { RollModifierHook } from '@/combat/stateEngine/hooks/RollModifierHook.ts';
import { AbilityCheckModeHook } from '@/combat/stateEngine/hooks/AbilityCheckModeHook.ts';
import { DamageResistanceHook } from '@/combat/stateEngine/hooks/DamageResistanceHook.ts';
import { castItemEffect } from '@/combat/runtime/magicItems.ts';

type Potion = Item & { design: ItemDesign };
export const isPotion = (item: Item | undefined): item is Potion => item?.design?.base.kind === 'potion';

const partsOf = <K extends ItemPart['kind']>(d: ItemDesign, kind: K) => d.parts.filter((p): p is Extract<ItemPart, { kind: K }> => p.kind === kind);
const hookId = (entry: ActivePotion, what: string) => `potion:${what}:${entry.id}`;

/** The hooks an active potion needs — the parts a fight doesn't read off the character: a Bless die, Advantage on checks,
 * resistances and condition immunities (a fight takes the sheet's at the start; lifecycle.ts leaves potions out of that).
 * Deterministic ids, so registering again (a fight joined, a server restart) is a no-op. */
export function registerPotionHooks(cid: string, charId: string, entry: ActivePotion): void {
  const engine = getStateEngine(cid);
  const base = { ownerId: charId, source: entry.name };
  for (const p of partsOf(entry.design, 'rollBonus')) engine.register(new RollModifierHook({ ...base, id: hookId(entry, 'roll'), kind: 'rollModifier', dieSize: p.die, sign: 1 }));
  for (const [i, p] of partsOf(entry.design, 'advantage').entries()) engine.register(new AbilityCheckModeHook({ ...base, id: hookId(entry, `check${i}`), kind: 'abilityCheckMode', ability: p.ability, sign: 1 }));
  const immune = partsOf(entry.design, 'immunity').map(p => p.condition) as Condition[];
  if (immune.length) engine.register(new ConditionImmunityHook({ ...base, id: hookId(entry, 'immune'), kind: 'conditionImmunity', immuneConditions: immune }));
  for (const damageType of resistances(entry)) engine.register(new DamageResistanceHook({ ...base, id: hookId(entry, `resist:${damageType}`), kind: 'damageResistance', damageType, mode: 'resistance' }));
}

const resistances = (entry: ActivePotion) =>
  [...new Set(partsOf(entry.design, 'resistance').flatMap(p => p.damageType === 'All' ? DAMAGE_TYPES : [p.damageType]))];

/** Re-lays every potion a hero is under (they join a fight — the hooks don't outlive a server restart). */
export function registerActivePotions(cid: string, char: Pick<Character, 'id' | 'activePotions'>): void {
  for (const entry of char.activePotions ?? []) registerPotionHooks(cid, char.id, entry);
}

/** Undoes what drinking laid: its hooks, its conditions, its light. The entry itself is the caller's to drop. */
async function endPotion(cid: string, char: Pick<Character, 'id' | 'name'>, entry: ActivePotion): Promise<void> {
  const engine = getStateEngine(cid);
  for (const what of ['roll', 'immune', ...partsOf(entry.design, 'advantage').map((_, i) => `check${i}`), ...resistances(entry).map(t => `resist:${t}`)]) engine.unregister(hookId(entry, what));
  for (const c of entry.conditions ?? []) await clearCondition(cid, char.id, c as Condition);
  if (partsOf(entry.design, 'light').length) await recomputeLightSources(cid, dungeonOf(cid, char.name));
}

/** How a poison's or a draught's effect lands on the drinker now: temporary HP, then damage and a condition behind a save. */
async function drinkEffect(cid: string, char: Character, potion: Potion, part: Extract<ItemPart, { kind: 'drink' }>): Promise<Condition | undefined> {
  const e = part.effect;
  const me = fightOf(cid, char.id)?.findParticipant(char.id);
  if (e.tempHp) {
    const amount = rollDice(e.tempHp);
    if (me) grantTempHpToPlayer(cid, me, amount);
    else await updateCharacter(cid, char.id, c => ({ ...c, tempHp: setTempHp(c.tempHp ?? 0, amount) }));
  }
  if (!e.damage && !e.condition) return undefined;
  const saved = e.save ? (await rollSavingThrow(cid, char.id, e.save, potion.design.dc ?? 13, e.condition ? [e.condition] : [])).saved : false;
  if (e.damage) {
    const full = rollDice(e.damage.dice);
    const amount = e.save && saved ? Math.floor(full / 2) : full;
    if (me) await applyDamageToPlayer(cid, me, amount, { charId: char.id, sourceName: potion.name, damageType: e.damage.type });
    // ponytail: out of a fight a poison can't drop anyone — dying needs a fight's death saves. Upgrade if a poisoned drink should kill.
    else await updateCharacter(cid, char.id, c => ({ ...c, currentHp: Math.max(1, (c.currentHp ?? 1) - amount) }));
  }
  if (e.condition && !saved) {
    await applyCondition(cid, char.id, e.condition, char.id);
    return e.condition;
  }
  return undefined;
}

/**
 * Drinks `potion` (already paid for and used up by resolvePlayerItemUse) as `drinker`. A second of the same potion
 * starts its duration again; a new elixir ends the one before (BG3: one at a time). Tells the drinker what it does.
 */
export async function drinkPotion(cid: string, drinker: Character, potion: Potion): Promise<void> {
  const d = potion.design;
  for (const p of partsOf(d, 'cure')) for (const c of p.conditions) await clearCondition(cid, drinker.id, c);
  const laid: string[] = [];
  for (const p of partsOf(d, 'drink')) { const c = await drinkEffect(cid, drinker, potion, p); if (c) laid.push(c); }
  if (!potionLasts(d)) return;
  const duration = d.duration ?? '1h';
  await addLasting(cid, drinker, d, {
    ...(duration === 'longRest' ? { longRest: true } : { secs: POTION_DURATION_SECS[duration] }),
    laid, label: POTION_DURATION_LABELS[duration].toLowerCase(),
  });
}

/** Conditions a lasting part lays on its holder, ended with it: Invisible, and Flying for a fly Speed (it takes off from
 * the dock; when Flying ends aloft, they fall — statusEffects.ts clearCondition). */
const LAID_BY: [(p: ItemPart) => boolean, Condition][] = [
  [p => p.kind === 'invisible', 'Invisible'],
  [p => p.kind === 'movement' && p.mode === 'fly', 'Flying'],
];

/**
 * Lays a design's lasting parts on `char` as an ActivePotion (a potion drunk, or a spell's lasting effect — `from` its
 * caster and spell, ended with their concentration: endLastingFrom). It lasts `secs` on the world clock, or `longRest`
 * (an elixir: one at a time). The same name again starts it over. `laid`: conditions already laid that end with it.
 */
export async function addLasting(cid: string, char: Pick<Character, 'id' | 'name'>, d: ItemDesign, opts: { secs?: number; longRest?: boolean; laid?: string[]; label: string; from?: { casterId: string; spell: string } }): Promise<void> {
  const now = await getWorldTimeSecs(cid);
  const laid = [...(opts.laid ?? [])];
  const fresh = await getCharacter(cid, char.id);
  // The one it replaces — the same potion or spell again, or (an elixir) the elixir before — ends first, so its
  // conditions and hooks go before this one's are laid.
  const replaced = (fresh?.activePotions ?? []).filter(p => p.name === d.name || (opts.longRest && p.untilLongRest));
  for (const old of replaced) await endPotion(cid, char, old);
  for (const [matches, condition] of LAID_BY) if (d.parts.some(matches)) { await applyCondition(cid, char.id, condition, char.id); laid.push(condition); }
  const entry: ActivePotion = {
    id: randomUUID(), name: d.name, design: d,
    ...(opts.longRest ? { untilLongRest: true } : { expiresAtSecs: now + (opts.secs ?? 3600) }),
    ...(laid.length ? { conditions: laid } : {}),
    ...(opts.from ? { from: opts.from } : {}),
  };
  await updateCharacter(cid, char.id, c => ({ ...c, activePotions: [...(c.activePotions ?? []).filter(p => !replaced.some(r => r.id === p.id)), entry] }));
  registerPotionHooks(cid, char.id, entry);
  if (partsOf(d, 'light').length) await recomputeLightSources(cid, dungeonOf(cid, char.name));

  const sid = playerSocketIds.get(char.id);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: char.id });
  const lasting = d.parts.filter(p => p.kind !== 'drink' && p.kind !== 'cure').map(p => describePart(p, d)).join(' ');
  void postChat(cid, { text: `${char.name} is under ${d.name} (${opts.label}): ${lasting}`, senderName: 'System', timestamp: Date.now() }, [char.id]);
}

/** A spell's lasting effects (combat.grantsLasting: Fly, Darkvision) on the party members it reached, for its duration. */
export async function grantSpellLasting(cid: string, casterId: string, spell: Spell, ownerIds: string[]): Promise<void> {
  const parts = spell.combat?.grantsLasting ?? [];
  if (!parts.length) return;
  const design: ItemDesign = { name: spell.name, base: { kind: 'potion' }, parts };
  const secs = spellDurationSecs(spell) ?? 3600;
  for (const id of ownerIds) {
    const char = await getCharacter(cid, id);
    // ponytail: only a party member holds a lasting effect (it lives on the sheet); a creature or summon gets nothing.
    if (char) await addLasting(cid, char, design, { secs, label: spell.duration.toLowerCase(), from: { casterId, spell: spell.name } });
  }
}

/** Ends what a caster's spell laid on `targetIds` (their concentration broke — concentration.ts). */
export async function endLastingFrom(cid: string, targetIds: string[], casterId: string, spell: string): Promise<void> {
  for (const id of targetIds) {
    const char = await getCharacter(cid, id);
    const gone = (char?.activePotions ?? []).filter(p => p.from?.casterId === casterId && p.from.spell === spell);
    if (!char || !gone.length) continue;
    for (const entry of gone) await endPotion(cid, char, entry);
    await updateCharacter(cid, id, c => ({ ...c, activePotions: (c.activePotions ?? []).filter(p => !gone.some(g => g.id === p.id)) }));
    const sid = playerSocketIds.get(id);
    if (sid) io.to(sid).emit('character:reward:update', { characterId: id });
  }
}

/**
 * A coated weapon or piece of ammunition hit `targetId` (socketHandlers/combatAttack.ts): the poison is cast at it like an
 * item's power — its save at the poison's DC, its damage (the creature's own Poison resistance or immunity counts) and
 * its condition. A weapon's coating is spent by the hit; ammunition's went with the shot.
 */
export async function landCoating(cid: string, attackerId: string, coating: Coating, targetId: string, weaponId?: string): Promise<void> {
  if (weaponId) await updateCharacter(cid, attackerId, c => ({ ...c, inventory: uncoatInInventory(c.inventory ?? [], weaponId) }));
  const poison = { id: `coating:${coating.name}`, name: coating.name, type: 'item', quantity: 1, description: '', design: { name: coating.name, base: { kind: 'potion' }, parts: [], dc: coating.dc } } as Potion;
  await castItemEffect(cid, attackerId, poison, coating.effect, [targetId]);
}

/** Ends every potion that has run out — on the world clock (`nowSecs`), or every elixir of the heroes finishing a Long Rest. */
export async function expirePotions(cid: string, nowSecs: number, longRestIds: string[] = []): Promise<void> {
  for (const char of await listCharacters(cid)) {
    // A coating unused for its minute dries off (rules/poisonCoating.ts); coated ammunition rejoins its plain stack.
    const dried = (char.inventory ?? []).filter(i => i.coating && i.coating.expiresAtSecs <= nowSecs).map(i => i.id);
    if (dried.length) await updateCharacter(cid, char.id, c => ({ ...c, inventory: dried.reduce((inv, id) => uncoatInInventory(inv, id), c.inventory ?? []) }));
    const done = (char.activePotions ?? []).filter(p => (p.expiresAtSecs !== undefined && p.expiresAtSecs <= nowSecs) || (p.untilLongRest && longRestIds.includes(char.id)));
    if (!done.length) continue;
    for (const entry of done) await endPotion(cid, char, entry);
    await updateCharacter(cid, char.id, c => ({ ...c, activePotions: (c.activePotions ?? []).filter(p => !done.some(x => x.id === p.id)) }));
    const sid = playerSocketIds.get(char.id);
    if (sid) io.to(sid).emit('character:reward:update', { characterId: char.id });
    void postChat(cid, { text: `${done.map(p => p.name).join(', ')} wears off for ${char.name}.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
  }
}
