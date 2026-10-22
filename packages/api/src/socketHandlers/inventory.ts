import { isConsumable, isWeapon, isArmor, moveInventoryItem, effectiveWeaponProfs, effectiveArmorTraining, isPactWeapon } from 'shared';
import type { Character, Consumable, Item, Manoeuvre } from 'shared';
import { getCharacter, updateCharacter } from '../storage.ts';
import { io, campaignRoom, playerSocketIds, fightOf, dungeonOf, getStateEngine } from '../state.ts';
import type { WeaponAttackOverrideHook } from '../combat/stateEngine/hooks/WeaponAttackOverrideHook.ts';
import { rollDice, calcMaxHp } from '../combat/dice.ts';
import { recomputeLightSources } from '../combat/runtime/environment.ts';
import { healingBlocked } from '../combat/runtime/damage.ts';
import { resolveLockpickAttempt, resolveTrapDisarmAttempt } from '../dungeon/runtime.ts';
import { noteItemGone } from '../dungeon/facts.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';
import { trySpendAction } from './combat.ts';

// Lockpick and Trap Disarm Kit still key off the item name — no structured field for them yet.
const LOCKPICK_NAME = /lockpick/i;
const TRAP_DISARM_KIT_NAME = /trap disarm kit/i;

/** Spends whatever the item itself says using it costs (Consumable.actionCost) — a no-op outside combat, see trySpendAction. Legacy items missing the field cost the action. */
function spendItemCost(campaignId: string, characterId: string, item: Consumable): boolean {
  return trySpendAction(campaignId, characterId, item.actionCost ?? 'action');
}

// Saves from before healDice: read the dice out of the effect text ("Restores 2d4+4 HP.", Goodberry's "Restores 1 HP").
const EFFECT_HEAL_DICE = /\b(?:heal|restore|regain)\w*\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*(?:hp|hit points?)\b/i;

/** What a consumable heals when used — its healDice, else dice in its effect text. Never its name: a
 * DM-named "Stoppered Vial" heals as well as a "Potion of Healing". resolvePlayerItemUse applies it,
 * the tactics scorer (combat/tactics/scorer.ts) values it. */
export function consumableHealDice(item: Item): string | null {
  if (!isConsumable(item)) return null;
  if (item.healDice) return item.healDice;
  const dice = item.effect?.match(EFFECT_HEAL_DICE)?.[1]?.replace(/\s+/g, '');
  if (!dice) return null;
  return dice.includes('d') ? dice : `${dice}d1`;
}

/**
 * The one path every consumable use goes through — InventoryTab's click (consumable:used), chat
 * [[use_item]], narrated [[ITEM_USED]] (effects.ts) and AI tactics' "Use Consumable". Spends the
 * item's own action cost, burns one unit, then applies its effect: heal (Potion of Healing,
 * Goodberry) or a Lockpick / Trap Disarm Kit DEX check. No general effect system exists yet, so
 * any other consumable is just consumed. Anything that isn't a consumable is never used up here — a
 * key turned in a lock or a torch put to roots is the DM's to narrate (Castle Black: two-pass `use`
 * deleted both).
 */
export async function resolvePlayerItemUse(
  campaignId: string, { characterId, characterName, itemId }: { characterId: string; characterName: string; itemId: string },
): Promise<void> {
  const char = await getCharacter(campaignId, characterId);
  const item = char?.inventory?.find(i => i.id === itemId);
  // At 0 HP nobody drinks their own potion — someone has to heal them.
  if (!char || !item || !isConsumable(item) || char.deathState || (char.currentHp ?? 1) <= 0) return;
  if (!spendItemCost(campaignId, characterId, item)) return;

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

  const healDice = consumableHealDice(item);
  if (healDice) {
    const maxHp = calcMaxHp(char);
    // Chill Touch: a blocked drinker swallows the potion and gains nothing.
    const healAmount = healingBlocked(campaignId, characterId) ? 0 : rollDice(healDice);
    const currentHp = Math.min(maxHp, (char.currentHp ?? maxHp) + healAmount);
    await updateCharacter(campaignId, characterId, c => ({ ...c, currentHp, maxHp }));
    const participant = fightOf(campaignId, characterId)?.findParticipant(characterId);
    if (participant) {
      participant.maxHp = maxHp;
      if (participant.heal(healAmount)) {
        await updateCharacter(campaignId, characterId, c => ({ ...c, deathSaves: participant.deathSaves }));
        const sid = playerSocketIds.get(characterId);
        if (sid) io.to(sid).emit('character:reward:update', { characterId });
      }
    }
    io.to(campaignRoom(campaignId)).emit('consumable:heal:result', { characterId, characterName, healAmount, currentHp, maxHp });
  }
  if (LOCKPICK_NAME.test(item.name)) await resolveLockpickAttempt(campaignId, characterId, characterName);
  else if (TRAP_DISARM_KIT_NAME.test(item.name)) await resolveTrapDisarmAttempt(campaignId, characterId, characterName);
}

type EquipSlot = 'head' | 'body' | 'gloves' | 'boots' | 'mainHand' | 'offHand';

/**
 * Writes a set of slot changes (undefined = emptied) to the stored character and everything that hangs off what is
 * held: the table is told, a weapon-bound spell (Shillelagh) ends when its weapon is put down, and light follows the torch.
 */
async function commitEquipment(campaignId: string, char: Character, updates: Partial<Record<EquipSlot, string | undefined>>): Promise<void> {
  const finalEquipment = Object.fromEntries(Object.entries({ ...char.equipment, ...updates }).filter(([, v]) => v !== undefined));
  await updateCharacter(campaignId, char.id, c => ({ ...c, equipment: finalEquipment }));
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

  socket.on('character:equipment:update', ({ characterId, slot, itemId }: { characterId: string; slot: 'head' | 'body' | 'gloves' | 'boots' | 'mainHand' | 'offHand'; itemId: string | null }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      if (!char) return;
      const isHandSlot = slot === 'mainHand' || slot === 'offHand';
      const otherHand = slot === 'mainHand' ? 'offHand' : 'mainHand';
      const updates: Partial<Record<'head' | 'body' | 'gloves' | 'boots' | 'mainHand' | 'offHand', string | undefined>> = {};

      if (itemId !== null) {
        const item = char.inventory?.find(i => i.id === itemId);
        if (!item) return;
        const validForSlot =
          slot === 'mainHand' ? isWeapon(item) || !!item.lightEmissionRangeFt || !!item.spellcastingFocus :
          slot === 'offHand'  ? isWeapon(item) || (isArmor(item) && item.isShield) || !!item.lightEmissionRangeFt || !!item.spellcastingFocus :
          isArmor(item) && item.slot === slot;
        if (!validForSlot) return;

        // 5.5e proficiency gate: class must be trained in the weapon's category
        // (simple/martial, read off the free-text properties tag) or the armor's
        // training bucket (light/medium/heavy/shield).
        const weaponProfs = effectiveWeaponProfs(char);
        const armorTraining = effectiveArmorTraining(char);
        const proficient =
          isWeapon(item) ? weaponProfs.includes(item.properties.includes('martial') ? 'martial' : 'simple') :
          isArmor(item) ? (item.isShield ? armorTraining.includes('shield') : item.armorType === 'none' || armorTraining.includes(item.armorType)) :
          true;
        if (!proficient && !(isWeapon(item) && isPactWeapon(char, item))) return;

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
  socket.on('consumable:used', ({ characterId, itemId }: { characterId: string; itemId: string }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    if (!inSession(ctx)) return;
    void (async () => {
      const char = await getCharacter(campaignId, characterId);
      if (char) await resolvePlayerItemUse(campaignId, { characterId, characterName: char.name, itemId });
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
