import { COATED_AMMO, ITEM_NAME_MAX, hasFeature, attunementLimit, coatable, coatInInventory, isAmmunition, poisonCoating, flattenInventory, itemIdle, needsAttunement, scrollSpellName, learnBlocker, learnCostGp, learnProject, payCoins, useUpItem, consumableHealDice, isConsumable, isContainer, isWeapon, isArmor, moveInventoryItem, stampWeaponKind, equippedShield, shieldHas } from 'shared';
import type { Character, Consumable, Item, Manoeuvre, RuneRequest } from 'shared';
import { randomUUID } from 'node:crypto';
import { getCharacter, getHouseRules, listCharacters, updateCharacter } from '../storage.ts';
import { io, campaignRoom, playerSocketIds, fightOf, dungeonOf, getStateEngine, positionsOf } from '../state.ts';
import type { WeaponAttackOverrideHook } from '../combat/stateEngine/hooks/WeaponAttackOverrideHook.ts';
import { rollDice, calcMaxHp, maxDiceValue } from '../combat/dice.ts';
import { getWorldTimeSecs, recomputeLightSources } from '../combat/runtime/environment.ts';
import { postChat } from '@/partyGroups.ts';
import { healingBlocked, healingMaxed } from '../combat/runtime/damage.ts';
import { resolveLockpickAttempt, resolveTrapDisarmAttempt } from '../dungeon/runtime.ts';
import { noteItemGone } from '../dungeon/facts.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';
import { trySpendAction } from './combat.ts';
import { serviceRune } from '@/weaponRunes.ts';
import { findSpell } from '@/routes/spells.ts';
import { resolveSpellCast } from '@/effects.ts';
import { chargesOf, findMagicItem, rechargeAll, spendCharges, useBlocker } from '@/combat/runtime/magicItems.ts';
import { drinkPotion, isPotion } from '@/combat/runtime/potions.ts';
import { heightApart } from '@/combat/runtime/proximity.ts';
import { pickUpPlantedShield } from '@/combat/runtime/shields.ts';

// Lockpick and Trap Disarm Kit still key off the item name — no structured field for them yet.
const LOCKPICK_NAME = /lockpick/i;
const TRAP_DISARM_KIT_NAME = /trap disarm kit/i;

/**
 * Spends whatever the item itself says using it costs (Consumable.actionCost) — a no-op outside combat, see trySpendAction.
 * Legacy items missing the field cost the action. Thief 3 Fast Hands: an item that takes the action (the Utilize action,
 * a Lockpick or Trap Disarm Kit, a magic item's Magic action) is a Bonus Action instead while one is left — ponytail:
 * always taken when free; a choice if a thief wants to keep the Bonus Action for Cunning Action.
 */
function spendItemCost(campaignId: string, char: Character, item: Consumable): boolean {
  const cost = item.actionCost ?? 'action';
  const fastHands = cost === 'action' && hasFeature(char, 'Fast Hands') && !!fightOf(campaignId, char.id)?.findParticipant(char.id)?.hasResource('bonusAction');
  return trySpendAction(campaignId, char.id, fastHands ? 'bonusAction' : cost);
}

/**
 * The one path every consumable use goes through — InventoryTab's click (consumable:used), the two-pass and combat
 * chat classifiers' `use`, narrated [[ITEM_USED]] (effects.ts) and AI tactics' "Use Consumable". Spends the
 * item's own action cost, burns one unit, then applies its effect: heal (Potion of Healing,
 * Goodberry) or a Lockpick / Trap Disarm Kit DEX check. No general effect system exists yet, so
 * any other consumable is just consumed. Anything that isn't a consumable is never used up here — a
 * key turned in a lock or a torch put to roots is the DM's to narrate (Castle Black: two-pass `use`
 * deleted both).
 *
 * `targetName`: a healing item given to another party member (2024: drinking or administering a potion is the
 * same Bonus Action) — they must be within 5 ft when both stand on a grid; off the grid (a town) anyone in the
 * party will do. A downed ally can be fed one; a dead one can't. Returns why it didn't happen when the target
 * refused it, so the caller can say so.
 */
export async function resolvePlayerItemUse(
  campaignId: string, { characterId, characterName, itemId, targetName }: { characterId: string; characterName: string; itemId: string; targetName?: string | undefined },
): Promise<string | undefined> {
  const char = await getCharacter(campaignId, characterId);
  const item = char?.inventory?.find(i => i.id === itemId);
  // A Spell Scroll is read, not drunk: its spell is cast, paid by the scroll (combat/runtime/scrolls.ts). Before, using one
  // only threw it away, and the DM's cast of its spell spent the reader's own slot.
  const scrollSpell = item && scrollSpellName(item, findSpell);
  if (char && scrollSpell) {
    const cast = await resolveSpellCast(campaignId, char.name, scrollSpell, targetName, itemId);
    return cast.ok ? undefined : cast.reason ?? `${char.name} can't read it.`;
  }
  // At 0 HP nobody drinks their own potion — someone has to heal them.
  if (!char || !item || !isConsumable(item) || char.deathState || (char.currentHp ?? 1) <= 0) return;
  const healDice = consumableHealDice(item);
  const norm = (n: string) => n.trim().toLowerCase();
  // A healing item or any Alchemy potion can be given to someone else (2024: administering a potion is the same Bonus Action).
  const target = (healDice || isPotion(item)) && targetName && norm(targetName) !== norm(char.name)
    ? (await listCharacters(campaignId)).find(c => norm(c.name) === norm(targetName))
    : char;
  if (!target || target.deathState) return `${targetName} can't be given ${item.name}.`;
  if (target !== char) {
    const positions = positionsOf(campaignId, char.name);
    const from = positions[char.name], to = positions[target.name];
    if ((from || to) && (!from || !to || Math.max(Math.abs(from.gx - to.gx), Math.abs(from.gy - to.gy)) > 1 || heightApart(campaignId, char.id, target.id) > 5)) {
      return `${target.name} is out of reach — ${char.name} must be within 5 ft to give them ${item.name}.`;
    }
  }
  if (!spendItemCost(campaignId, char, item)) return;

  const quantity = item.quantity - 1;
  await updateCharacter(campaignId, characterId, c => ({
    ...c,
    inventory: quantity > 0
      ? (c.inventory ?? []).map(i => i.id === itemId ? { ...i, quantity } : i)
      : (c.inventory ?? []).filter(i => i.id !== itemId),
  }));
  const sid = playerSocketIds.get(characterId);
  if (sid) io.to(sid).emit('character:inventory:remove', { itemId, quantity: Math.max(0, quantity) });
  await noteItemGone(campaignId, characterName, item.name);

  if (healDice) {
    const maxHp = calcMaxHp(target);
    // Chill Touch: a blocked drinker swallows the potion and gains nothing.
    const healAmount = healingBlocked(campaignId, target.id) ? 0 : healingMaxed(campaignId, target.id) ? maxDiceValue(healDice) : rollDice(healDice);
    const currentHp = Math.min(maxHp, (target.currentHp ?? maxHp) + healAmount);
    await updateCharacter(campaignId, target.id, c => ({ ...c, currentHp, maxHp }));
    const participant = fightOf(campaignId, target.id)?.findParticipant(target.id);
    if (participant) {
      participant.maxHp = maxHp;
      if (participant.heal(healAmount)) {
        await updateCharacter(campaignId, target.id, c => ({ ...c, deathSaves: participant.deathSaves }));
        const sid = playerSocketIds.get(target.id);
        if (sid) io.to(sid).emit('character:reward:update', { characterId: target.id });
      }
    }
    io.to(campaignRoom(campaignId)).emit('consumable:heal:result', { characterId: target.id, characterName: target.name, healAmount, currentHp, maxHp });
  }
  if (isPotion(item)) await drinkPotion(campaignId, target, item);
  if (LOCKPICK_NAME.test(item.name)) await resolveLockpickAttempt(campaignId, characterId, characterName);
  else if (TRAP_DISARM_KIT_NAME.test(item.name)) await resolveTrapDisarmAttempt(campaignId, characterId, characterName);
}

/**
 * Puts a poison (an Alchemy potion with a harmful drink — shared rules/poisonCoating.ts) on a weapon or up to three pieces
 * of ammunition, as a Bonus Action in a fight (2024 Basic Poison), using up one dose. Its first hit lands it
 * (combat/runtime/potions.ts landCoating); unused, it keeps a minute. Returns why not, for the caller to say.
 */
export async function coatWith(campaignId: string, { characterId, poisonId, targetId }: { characterId: string; poisonId: string; targetId: string }): Promise<string | undefined> {
  const char = await getCharacter(campaignId, characterId);
  const poison = char?.inventory?.find(i => i.id === poisonId);
  const target = char?.inventory?.find(i => i.id === targetId);
  if (!char || !poison || !isConsumable(poison)) return;
  const coating = poisonCoating(poison.design, await getWorldTimeSecs(campaignId));
  if (!coating) return `${poison.name} isn't a poison to put on a weapon.`;
  if (!target || !coatable(target)) return 'Only a weapon or ammunition can be coated.';
  if (!spendItemCost(campaignId, char, { ...poison, actionCost: 'bonusAction' })) return;
  await updateCharacter(campaignId, characterId, c => {
    const inv = (c.inventory ?? []).flatMap(i => i.id !== poisonId ? [i] : i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : []);
    return { ...c, inventory: coatInInventory(inv, targetId, coating) };
  });
  const sid = playerSocketIds.get(characterId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId });
  void postChat(campaignId, { text: `${char.name} coats ${isAmmunition(target) ? `${Math.min(COATED_AMMO, target.quantity)} ${target.name}` : target.name} with ${poison.name}.`, senderName: 'System', timestamp: Date.now() }, 'all');
  return undefined;
}

type EquipSlot = 'head' | 'body' | 'gloves' | 'boots' | 'mainHand' | 'offHand' | 'shieldArm';

/**
 * Writes a set of slot changes (undefined = emptied) to the stored character and everything that hangs off what is
 * held: the table is told, a weapon-bound spell (Shillelagh) ends when its weapon is put down, and light follows the torch.
 */
export async function commitEquipment(campaignId: string, char: Character, updates: Partial<Record<EquipSlot, string | undefined>>): Promise<void> {
  const finalEquipment = Object.fromEntries(Object.entries({ ...char.equipment, ...updates }).filter(([, v]) => v !== undefined));
  await updateCharacter(campaignId, char.id, c => ({ ...c, equipment: finalEquipment }));
  // A planted shield taken off (or swapped) comes up with it.
  if (equippedShield(char)?.id !== equippedShield({ ...char, equipment: finalEquipment })?.id) await pickUpPlantedShield(campaignId, char.id, char.name);
  for (const [s, id] of Object.entries(updates)) {
    io.to(campaignRoom(campaignId)).emit('character:equipment:update', { characterId: char.id, slot: s as EquipSlot, itemId: id ?? null });
  }
  // Shillelagh and friends: the spell ends the moment you let go of the weapon it's on.
  for (const hook of getStateEngine(campaignId).getHooksOwnedBy(char.id, 'weaponAttackOverride') as WeaponAttackOverrideHook[]) {
    if (hook.weaponId && hook.weaponId !== finalEquipment.mainHand && hook.weaponId !== finalEquipment.offHand) getStateEngine(campaignId).unregisterBySource(char.id, hook.source);
  }
  await recomputeLightSources(campaignId, dungeonOf(campaignId, char.name));
}

/** Command's Drop: whatever is in either hand is let go (it stays in the pack — picking it up again is an Interact). Returns the names dropped. */
export async function dropHeldItems(campaignId: string, characterId: string): Promise<string[]> {
  const char = await getCharacter(campaignId, characterId);
  if (!char) return [];
  const held = [...new Set([char.equipment?.mainHand, char.equipment?.offHand].filter((id): id is string => !!id))];
  if (!held.length) return [];
  await commitEquipment(campaignId, char, { mainHand: undefined, offHand: undefined });
  return held.map(id => char.inventory?.find(i => i.id === id)?.name ?? 'something');
}

export function registerInventoryHandlers(ctx: JoinContext): void {
  const { socket, campaignId } = ctx;

  socket.on('character:equipment:update', ({ characterId, slot, itemId }: { characterId: string; slot: EquipSlot; itemId: string | null }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      if (!char) return;
      let isHandSlot = slot === 'mainHand' || slot === 'offHand';
      const otherHand = slot === 'mainHand' ? 'offHand' : 'mainHand';
      const updates: Partial<Record<EquipSlot, string | undefined>> = {};

      if (itemId !== null) {
        const item = char.inventory?.find(i => i.id === itemId);
        if (!item) return;
        const validForSlot =
          slot === 'mainHand' ? isWeapon(item) || !!item.lightEmissionRangeFt || !!item.spellcastingFocus :
          slot === 'offHand'  ? isWeapon(item) || (isArmor(item) && item.isShield) || !!item.lightEmissionRangeFt || !!item.spellcastingFocus :
          slot === 'shieldArm' ? isArmor(item) && item.isShield :
          isArmor(item) && item.slot === slot;
        if (!validForSlot) return;

        // One shield at a time (rules/shields.ts): a new one replaces the old. A Free Handed one is strapped to the arm and
        // leaves the off hand free; any other takes the off hand.
        if (isArmor(item) && item.isShield) {
          const strapped = shieldHas(item, 'Free Handed');
          const old = equippedShield(char);
          if (old && old.id !== itemId) updates[char.equipment?.shieldArm === old.id ? 'shieldArm' : 'offHand'] = undefined;
          if (strapped) {
            updates.shieldArm = itemId;
            if (char.equipment?.offHand === itemId) updates.offHand = undefined;
            await commitEquipment(campaignId, char, updates);
            return;
          }
          if (char.equipment?.shieldArm === itemId) updates.shieldArm = undefined;
          slot = 'offHand';
          isHandSlot = true;
        }

        // No proficiency gate (2024 PHB): anyone can wield a weapon or wear armor. Untrained, a weapon drops the
        // Proficiency Bonus (combat.ts), armor brings Disadvantage on Str/Dex D20 Tests and no spellcasting
        // (untrainedArmorWorn), and a Shield gives no AC (calcACBreakdown).

        if (isHandSlot && isWeapon(item) && item.twoHanded) {
          updates.mainHand = itemId;
          updates.offHand = itemId;
        } else {
          updates[slot] = itemId;
          // One item can't be in both hands — dragging it across moves it, unless it's a stack of two or more.
          if (isHandSlot && char.equipment?.[otherHand] === itemId && item.quantity < 2) updates[otherHand] = undefined;
        }
      } else {
        updates[slot] = undefined;
      }

      // A two-handed weapon occupies both hands — displacing it from either hand frees the other.
      if (isHandSlot && !(slot in updates && otherHand in updates)) {
        const otherItemId = char.equipment?.[otherHand];
        const otherItem = otherItemId ? char.inventory?.find(i => i.id === otherItemId) : null;
        if (otherItem && isWeapon(otherItem) && otherItem.twoHanded) updates[otherHand] = undefined;
      }

      await commitEquipment(campaignId, char, updates);
    })();
  });

  // Any consumable click, in and out of combat.
  socket.on('consumable:used', ({ characterId, itemId, targetName }: { characterId: string; itemId: string; targetName?: string }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    if (!inSession(ctx)) return;
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      const refused = char && await resolvePlayerItemUse(campaignId, { characterId, characterName: char.name, itemId, targetName });
      if (refused) socket.emit('chat:message', { text: refused, senderName: 'System', timestamp: Date.now() });
    })();
  });

  socket.on('potion:coat', ({ characterId, poisonId, targetId }: { characterId: string; poisonId: string; targetId: string }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    if (!inSession(ctx)) return;
    void coatWith(campaignId, { characterId, poisonId, targetId }).then(refused => {
      if (refused) socket.emit('chat:message', { text: refused, senderName: 'System', timestamp: Date.now() });
    });
  });

  // A weapon's new name, from its detail page. Its kind is pinned first (stampWeaponKind) so a weapon from before
  // baseWeapon keeps reading as a Longsword — for Mastery, a mage staff — once it's called something else.
  socket.on('character:item:rename', ({ characterId, itemId, name }: { characterId: string; itemId: string; name: string }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
    if (!clean || clean.length > ITEM_NAME_MAX) return;
    void (async () => {
      // Weapons, armor and cored wands only. The old name stays the icon's (iconName), and a weapon keeps its kind (baseWeapon).
      const rename = (items: Item[]): Item[] => items.map(i =>
        i.id === itemId && (isWeapon(i) || isArmor(i) || i.wandCore)
          ? { ...(isWeapon(i) && !i.baseWeapon ? stampWeaponKind(i) : i), name: clean, iconName: i.iconName ?? i.name }
          : isContainer(i) ? { ...i, contents: rename(i.contents) } : i);
      const updated = await updateCharacter(campaignId, characterId, c => ({ ...c, inventory: rename(c.inventory ?? []) }));
      if (updated) socket.emit('character:inventory:set', { characterId, inventory: updated.inventory ?? [] });
    })();
  });

  // A Wizard copying a Spell Scroll into their spellbook (shared rules/spellScrolls.ts): the gold is paid and the scroll used
  // up now; the copying is a study project filled on rests (restHooks.ts). Every refusal names what's missing.
  socket.on('scroll:learn', ({ characterId, itemId }: { characterId: string; itemId: string }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    void (async () => {
      const refuse = (text: string) => socket.emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
      let refusal: string | null = 'No such scroll';
      let spellName = '';
      await updateCharacter(campaignId, characterId, c => {
        const item = (c.inventory ?? []).find(i => i.id === itemId);
        const spell = item && findSpell(scrollSpellName(item, findSpell) ?? '');
        if (!spell) return c;
        spellName = spell.name;
        refusal = learnBlocker(c, spell, !!fightOf(campaignId, characterId));
        const purse = !refusal && payCoins(c, learnCostGp(spell) * 100);
        if (refusal || !purse) return c;
        return { ...c, ...purse, inventory: useUpItem(c.inventory ?? [], itemId), projects: [...(c.projects ?? []), learnProject(randomUUID(), spell)] };
      });
      if (refusal) { refuse(refusal); return; }
      socket.emit('character:reward:update', { characterId });
      refuse(`You start copying ${spellName} into your spellbook — choose study hours when you rest.`);
    })();
  });

  // Attuning to a magic item, or ending it (rules/magicItemPoints.ts): out of a fight, a carried item that needs it, up to
  // the limit (house rule attunementLimit). Refusals name the reason.
  socket.on('item:attune', ({ characterId, itemId, attune }: { characterId: string; itemId: string; attune: boolean }) => {
    if (characterId !== ctx.charId) return;
    void (async () => {
      const limit = (await getHouseRules(campaignId)).attunementLimit;
      let refusal: string | null = null;
      const updated = await updateCharacter(campaignId, characterId, c => {
        const item = flattenInventory(c.inventory ?? []).find(i => i.id === itemId);
        const attuned = (c.attuned ?? []).filter(id => flattenInventory(c.inventory ?? []).some(i => i.id === id));
        if (!attune) return { ...c, attuned: attuned.filter(id => id !== itemId) };
        const max = attunementLimit(c, limit);
        refusal = !item ? 'You are not carrying it.' : !needsAttunement(item) ? `${item.name} needs no attunement.`
          : fightOf(campaignId, characterId) ? 'Not during a fight.' : attuned.includes(itemId) ? null
          : attuned.length >= max ? `${attuned.length} of ${max} attuned — end one first.` : null;
        return refusal || attuned.includes(itemId) ? c : { ...c, attuned: [...attuned, itemId] };
      });
      if (refusal) socket.emit('chat:message', { text: refusal, senderName: 'System', timestamp: Date.now() });
      else if (updated) socket.emit('character:reward:update', { characterId });
    })();
  });

  // A magic item's power or spell used out of a fight, or a narrative power anywhere (combat/runtime/magicItems.ts): the
  // charges are spent here and the DM plays it from the player's own line. Refusals name the reason.
  socket.on('item:use', ({ characterId, itemId, part }: { characterId: string; itemId: string; part: number }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return;
    void (async () => {
      const tell = (text: string) => socket.emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
      await rechargeAll(campaignId, characterId);
      const char = await getCharacter(campaignId, characterId);
      const found = char ? findMagicItem(char, itemId) : undefined;
      const item = found?.item;
      const p = item?.design?.parts[part];
      if (!char || !item?.design || !p) { tell('You are not carrying it.'); return; }
      if (p.kind === 'narrative') { const idle = itemIdle(char, item); if (idle) tell(`${item.name}: ${idle.toLowerCase()}.`); return; }
      const blocked = useBlocker(char, found, part);
      if (blocked) { tell(blocked); return; }
      const cost = p.kind === 'power' || p.kind === 'castSpell' ? p.cost : 0;
      await spendCharges(campaignId, characterId, itemId, cost);
      tell(`${item.name}: ${chargesOf(item) - cost} charge${chargesOf(item) - cost === 1 ? '' : 's'} left.`);
    })();
  });

  // A weapon's runes, from its detail page: set at a Mystic, taken out by one, or pried out (weaponRunes.ts).
  socket.on('character:rune', ({ characterId, ...req }: { characterId: string } & RuneRequest) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    if (!inSession(ctx)) return;
    void (async () => {
      const refused = await serviceRune(campaignId, characterId, req);
      if (refused) socket.emit('chat:message', { text: refused, senderName: 'System', timestamp: Date.now() });
    })();
  });

  // Drag between containers (Component Pouch) and the top-level inventory. Private like
  // consumable:used — the owner gets the whole new inventory back, or a chat notice if refused.
  socket.on('character:inventory:move', ({ characterId, itemId, toContainerId }: { characterId: string; itemId: string; toContainerId: string | null }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      if (!char) return;
      const equippedIds = Object.values(char.equipment ?? {}).filter((id): id is string => !!id);
      const next = moveInventoryItem(char.inventory ?? [], itemId, toContainerId, equippedIds);
      const sid = playerSocketIds.get(characterId);
      if (typeof next === 'string') {
        if (sid) io.to(sid).emit('chat:message', { text: next, senderName: 'System', timestamp: Date.now() });
        return;
      }
      await updateCharacter(campaignId, characterId, c => ({ ...c, inventory: next }));
      if (sid) io.to(sid).emit('character:inventory:set', { characterId, inventory: next });
    })();
  });

  // AI tab (character sheet): persists the manoeuvre list + the offline/AI-controlled toggle.
  // Private like consumable:used — only the owning character's own client needs to hear it back.
  socket.on('character:tactics:update', ({ characterId, tactics, aiControlled }: { characterId: string; tactics: Manoeuvre[]; aiControlled: boolean }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    void (async () => {
      await updateCharacter(campaignId, characterId, c => ({ ...c, tactics, aiControlled }));
      const sid = playerSocketIds.get(characterId);
      if (sid) io.to(sid).emit('character:tactics:update', { characterId, tactics, aiControlled });
      // Unlike tactics (private), aiControlled needs to reach every client so the party roster's pip/offline styling stays live.
      io.to(campaignRoom(campaignId)).emit('character:aiControlled:update', { characterId, aiControlled });
    })();
  });
}
