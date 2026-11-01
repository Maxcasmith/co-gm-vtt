// Integration check for resolveSpellCast, the currency_add/currency_remove and inventory_add effects,
// and healing-item dice (resolveSpellCast and currency were first flagged as "mechanically built but
// never actually run"; the rest came from the Castle Black playtest). No test framework in this repo,
// so this is the one runnable check: `tsx src/effects.integration.selfcheck.ts` from packages/api.
// Writes real character.json files under a throwaway campaign slug (never touches a real
// campaign), exercises the actual storage-backed code path (not a mock), then deletes the
// throwaway campaign directory whether the checks pass or throw.
import { deleteCampaign, writeCharacter, getCharacter, readEntity, readEntityMeta, appendChatLog, readChatLog, readManifest, loadPartyAllies, savePartyAllies } from './storage.ts';
import { processVdmResponse, healingItem } from './tag-processor.ts';
import { consumableHealDice } from 'shared';
import { digestNpc } from './session-processor/npcMemory.ts';
import { stubAdapter } from './providers/stub.ts';
import { resolveSpellCast, applyEffects } from './effects.ts';
import { getStateEngine } from './state.ts';
import { IllusionTagHook } from './combat/stateEngine/hooks/IllusionTagHook.ts';

const SLUG = '__selfcheck-effects__';
const CHAR_ID = 'fixture-hades';

const fixture = {
  id: CHAR_ID,
  campaignId: SLUG,
  name: 'Fixture Hades',
  species: 'Human',
  background: 'Sage',
  class: 'Wizard',
  stats: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 },
  skillProficiencies: [],
  password: 'x',
  portraitPath: '',
  tokenPath: '',
  createdAt: new Date().toISOString(),
  spells: ['Thunderwave', 'Fire Bolt'],
  componentPouchGranted: true, // else getCharacter's read-time repair hands it a pouch and the inventory assertions below trip
  spellSlotsUsed: [1], // a level-1 Wizard has 2 level-1 slots — one already spent
} as Parameters<typeof writeCharacter>[2];

async function main() {
  await writeCharacter(SLUG, CHAR_ID, fixture);

  // ── resolveSpellCast: a real leveled spell spends the character's one slot ──────────────────
  const first = await resolveSpellCast(SLUG, 'Fixture Hades', 'Thunderwave');
  if (!first.ok) throw new Error('first Thunderwave cast should succeed — one slot was available');
  const afterFirst = await getCharacter(SLUG, CHAR_ID);
  if (afterFirst?.spellSlotsUsed?.[0] !== 2) throw new Error(`expected both level-1 slots spent, got ${afterFirst?.spellSlotsUsed}`);

  // Second cast with no slots left — must be blocked, not silently allowed.
  const second = await resolveSpellCast(SLUG, 'Fixture Hades', 'Thunderwave');
  if (second.ok) throw new Error('second Thunderwave cast should be blocked — no slots remain');

  // Already running (its hook is live): spoken of again, it's no new cast — nothing spent, nothing refused.
  getStateEngine(SLUG).register(new IllusionTagHook({ ownerId: CHAR_ID, source: 'Disguise Self', tagName: 'Disguised', dc: 13 }));
  const again = await resolveSpellCast(SLUG, 'Fixture Hades', 'Disguise Self');
  if (!again.ok || !again.alreadyActive) throw new Error(`an active Disguise Self should come back already active, got ${JSON.stringify(again)}`);
  if ((await getCharacter(SLUG, CHAR_ID))?.spellSlotsUsed?.[0] !== 2) throw new Error('an already-active spell must not spend a slot');
  getStateEngine(SLUG).unregisterByOwner(CHAR_ID);

  // A cantrip never touches the slot count at all.
  const cantrip = await resolveSpellCast(SLUG, 'Fixture Hades', 'Fire Bolt');
  if (!cantrip.ok) throw new Error('a cantrip cast should never be blocked by slot count');
  const afterCantrip = await getCharacter(SLUG, CHAR_ID);
  if (afterCantrip?.spellSlotsUsed?.[0] !== 2) throw new Error('a cantrip cast should not touch spellSlotsUsed');

  // An unknown character name — no character to charge, must not throw.
  const unknown = await resolveSpellCast(SLUG, 'Nobody Here', 'Thunderwave');
  if (unknown.ok) throw new Error('an unknown character name should never report a successful cast');

  // ── currency_add / currency_remove effects — write straight to the denomination field, ────
  // never to inventory.
  await applyEffects(SLUG, [{ type: 'currency_add', player: 'Fixture Hades', denom: 'silver', amount: 5 }], 'all');
  const afterAdd = await getCharacter(SLUG, CHAR_ID);
  if (afterAdd?.silver !== 5) throw new Error(`expected silver=5 after CURRENCY_ADD, got ${afterAdd?.silver}`);
  if (afterAdd?.inventory?.length) throw new Error('a currency grant must never add an inventory item');

  await applyEffects(SLUG, [{ type: 'currency_remove', player: 'Fixture Hades', denom: 'silver', amount: 2 }], 'all');
  const afterRemove = await getCharacter(SLUG, CHAR_ID);
  if (afterRemove?.silver !== 3) throw new Error(`expected silver=3 after removing 2, got ${afterRemove?.silver}`);

  await applyEffects(SLUG, [{ type: 'currency_remove', player: 'Fixture Hades', denom: 'silver', amount: 100 }], 'all');
  const afterOverRemove = await getCharacter(SLUG, CHAR_ID);
  if (afterOverRemove?.silver !== 0) throw new Error(`removing more than available should floor at 0, got ${afterOverRemove?.silver}`);

  // ── inventory_add: a second item under the same id adds to that stack's count ──────────────
  const potion = (name: string) => healingItem({ id: 'potion-of-healing', type: 'consumable', name, description: '', quantity: 1, tier: 'healing' } as never);
  await applyEffects(SLUG, [{ type: 'inventory_add', player: 'Fixture Hades', items: [potion('Potion of Healing')] }], 'all');
  await applyEffects(SLUG, [{ type: 'inventory_add', player: 'Fixture Hades', items: [potion('Potion of Healing')] }], 'all');
  const stacked = (await getCharacter(SLUG, CHAR_ID))?.inventory?.filter(i => i.id === 'potion-of-healing') ?? [];
  if (stacked.length !== 1 || stacked[0]!.quantity !== 2) throw new Error(`same-id pickups should stack to one entry ×2, got ${JSON.stringify(stacked)}`);

  // Every landed pickup/coin change is confirmed in chat as an [Inventory] line.
  const notes = (await readChatLog(SLUG)).filter(m => m.inventoryNote).map(m => m.text);
  if (!notes.includes('Fixture Hades gains 5 silver.') || !notes.includes('Fixture Hades takes Potion of Healing.')) throw new Error(`missing inventory confirmations: ${JSON.stringify(notes)}`);

  // ── Items changing hands: ITEM_REMOVE off the giver, the receiver's pickup onto them; NPCs keep inventory.md ──
  // A pickup written with "|" after the player (copied from the pipe tags) still lands.
  const piped = await processVdmResponse('[[PICKED_UP_ITEM:Fixture Hades|silver horseshoes]]', stubAdapter);
  if (!piped.effects.some(e => e.type === 'inventory_add' && e.player === 'Fixture Hades')) throw new Error(`PICKED_UP_ITEM:Player|item should parse: ${JSON.stringify(piped.effects)}`);
  await writeCharacter(SLUG, 'fixture-vega', { ...fixture, id: 'fixture-vega', name: 'Fixture Vega' });
  const give = await processVdmResponse('You press a potion into her hand. [[ITEM_REMOVE:Fixture Hades|Potion of Healing]]', undefined as never);
  if (!give.effects.some(e => e.type === 'item_remove' && e.holder === 'Fixture Hades' && e.quantity === 1)) throw new Error('ITEM_REMOVE should parse with a default quantity of 1');
  await applyEffects(SLUG, [...give.effects, { type: 'inventory_add', player: 'Fixture Vega', items: [potion('Potion of Healing')] }], 'all');
  const held = async (id: string) => (await getCharacter(SLUG, id))?.inventory?.find(i => i.id === 'potion-of-healing')?.quantity ?? 0;
  if (await held(CHAR_ID) !== 1 || await held('fixture-vega') !== 1) throw new Error(`a give should leave 1 with the giver and 1 with the receiver, got ${await held(CHAR_ID)} / ${await held('fixture-vega')}`);
  await applyEffects(SLUG, [{ type: 'item_remove', holder: 'Fixture Hades', itemName: 'Lantern', quantity: 1 }], 'all');
  if (!(await readChatLog(SLUG)).some(m => m.inventoryNote && m.text === 'Fixture Hades has no Lantern — nothing was handed over.')) throw new Error('removing an item the holder lacks should tell them');
  await applyEffects(SLUG, [{ type: 'item_remove', holder: 'Fixture Hades', itemName: 'potion', quantity: 3 }], 'all');
  if (await held(CHAR_ID) !== 0) throw new Error('removing more than held (by a partial name) should take the whole stack');

  await applyEffects(SLUG, [{ type: 'inventory_add', player: 'Marjorie Fell', items: [potion('Potion of Healing'), potion('Potion of Healing')] }], 'all');
  if ((await readEntity(SLUG, 'npc', 'marjorie-fell', ['inventory']))?.trim() !== '## Carrying\n- Potion of Healing ×2') throw new Error(`an NPC handed items should carry them in inventory.md:\n${await readEntity(SLUG, 'npc', 'marjorie-fell', ['inventory'])}`);
  await applyEffects(SLUG, [{ type: 'item_remove', holder: 'Marjorie Fell', itemName: 'Potion of Healing', quantity: 1 }], 'all');
  if ((await readEntity(SLUG, 'npc', 'marjorie-fell', ['inventory']))?.trim() !== '## Carrying\n- Potion of Healing') throw new Error('an NPC handing one over should keep the rest');

  // ── healing items heal from healDice / effect text, never from the name ────────────────────
  const vial = healingItem({ id: 'vial', type: 'consumable', name: 'Stoppered Vial of Crimson Liquid', description: '', quantity: 1, tier: 'greater' } as never);
  if (consumableHealDice(vial) !== '4d4+4') throw new Error(`a DM-named potion should heal by its tier, got ${consumableHealDice(vial)}`);
  const watered = healingItem({ id: 'w', type: 'consumable', name: 'Watered Draught', description: '', quantity: 1, healDice: '1d4 + 1' } as never);
  if (consumableHealDice(watered) !== '1d4+1') throw new Error(`custom XdY+Z dice should be kept, got ${consumableHealDice(watered)}`);
  const junk = healingItem({ id: 'j', type: 'consumable', name: 'Odd Tonic', description: '', quantity: 1, healDice: 'a lot' } as never);
  if (consumableHealDice(junk) !== '2d4+4') throw new Error(`malformed dice should fall back to the tier, got ${consumableHealDice(junk)}`);
  const legacy = { id: 'p', type: 'consumable', name: 'Potion of Healing', description: '', quantity: 1, effect: 'Restores 2d4+4 HP.', actionCost: 'bonusAction' } as never;
  if (consumableHealDice(legacy) !== '2d4+4') throw new Error('a save from before healDice should heal from its effect text');
  const berry = { id: 'b', type: 'consumable', name: 'Goodberry', description: '', quantity: 10, effect: 'Restores 1 HP and sustains you for one day.', actionCost: 'bonusAction' } as never;
  if (consumableHealDice(berry) !== '1d1') throw new Error(`Goodberry should heal 1, got ${consumableHealDice(berry)}`);
  const lockpick = { id: 'l', type: 'consumable', name: 'Lockpick', description: '', quantity: 5, effect: 'DEX check to unlock a door.', actionCost: 'action' } as never;
  if (consumableHealDice(lockpick) !== null) throw new Error('a non-healing consumable must not heal');

  // ── NPC memory: NPC_MET / NPC_REL parse, relationships clamp, the digest writes interactions.md ──
  const parsed = await processVdmResponse('She nods. [[NPC_MET:Marjorie Fell|Fixture Hades, Nobody]] [[NPC_REL:Marjorie Fell|Fixture Hades|+70|saved her cellar]]', undefined as never);
  if (!parsed.effects.some(e => e.type === 'npc_met' && e.npcName === 'Marjorie Fell' && e.participants.length === 2)) throw new Error('NPC_MET should parse to an npc_met effect with both participants');
  if (!parsed.effects.some(e => e.type === 'npc_rel' && e.delta === 70)) throw new Error('NPC_REL should parse to an npc_rel effect');
  await applyEffects(SLUG, parsed.effects.filter(e => e.type === 'npc_rel'), 'all');
  await applyEffects(SLUG, [{ type: 'npc_rel', npcName: 'Marjorie Fell', character: 'Fixture Hades', delta: 70, note: 'again' }, { type: 'npc_rel', npcName: 'Marjorie Fell', character: 'Ghost', delta: 5, note: 'x' }], 'all');
  const rel = await readEntity(SLUG, 'npc', 'marjorie-fell', ['relationships']);
  if (!rel?.includes('- Fixture Hades: 100 — again') || rel.includes('Ghost')) throw new Error(`relationship should clamp at 100 and ignore an unknown character:\n${rel}`);

  await appendChatLog(SLUG, { text: 'I ask about the cellar.', senderName: 'Fixture Hades', timestamp: 1000 });
  await digestNpc(SLUG, 'marjorie-fell', 'Marjorie Fell', ['Fixture Hades'], 'all');
  const mem = await readEntity(SLUG, 'npc', 'marjorie-fell', ['interactions']);
  if (!mem?.includes('## Interactions') || !mem.includes('with Fixture Hades') || !mem.includes('[stub memory]')) throw new Error(`digest should write a headed entry:\n${mem}`);
  if ((await readEntityMeta(SLUG, 'npc', 'marjorie-fell')).lastDigestAt !== 1000) throw new Error('digest should advance its cursor to the last message read');
  await digestNpc(SLUG, 'marjorie-fell', 'Marjorie Fell', ['Fixture Hades'], 'all');
  if ((await readEntity(SLUG, 'npc', 'marjorie-fell', ['interactions']))?.match(/^### /gm)?.length !== 1) throw new Error('a digest with no new chat must not add an entry');
  await appendChatLog(SLUG, { text: 'And the ledger?', senderName: 'Fixture Hades', timestamp: 2000 });
  await digestNpc(SLUG, 'marjorie-fell', 'Marjorie Fell', ['Fixture Hades'], 'all');
  const merged = await readEntity(SLUG, 'npc', 'marjorie-fell', ['interactions']);
  if (merged?.match(/^### /gm)?.length !== 1 || !merged.includes('[stub memory, extended]')) throw new Error(`same day/place/company must extend the entry, not add one:\n${merged}`);

  // ── Conversation state: ENTER sets it and puts the NPC in the scene, LEAVE (or a fight) clears it ──
  const talk = await processVdmResponse('[[SPEAKING_AS:Obed Marsh]]"Sit." [[CONVERSATION:ENTER|Obed Marsh]]', undefined as never);
  if (!talk.effects.some(e => e.type === 'conversation_enter' && e.npcName === 'Obed Marsh')) throw new Error('CONVERSATION:ENTER should parse with its NPC');
  await applyEffects(SLUG, talk.effects, 'all');
  const during = await readManifest(SLUG);
  if (during?.conversation?.npc !== 'Obed Marsh' || !during.npcs.includes('obed-marsh')) throw new Error(`ENTER should set the conversation and add the NPC to the scene: ${JSON.stringify(during)}`);
  await applyEffects(SLUG, (await processVdmResponse('He waves you off. [[CONVERSATION:LEAVE]]', undefined as never)).effects, 'all');
  if ((await readManifest(SLUG))?.conversation) throw new Error('LEAVE should clear the conversation');
  await applyEffects(SLUG, talk.effects, 'all');
  await applyEffects(SLUG, [{ type: 'combat_init', combatants: [] }], 'all');
  if ((await readManifest(SLUG))?.conversation) throw new Error('a fight starting should end the conversation');
  await applyEffects(SLUG, talk.effects, 'all');
  await applyEffects(SLUG, [{ type: 'dungeon_exit', voted: true }], 'all');
  if ((await readManifest(SLUG))?.conversation) throw new Error('walking out of a dungeon should end the conversation');

  // An ally stays until the VDM parts them: PARTY_LEAVE removes them by name.
  await savePartyAllies(SLUG, [{ id: 'mira', name: 'Mira Ashvane' } as never, { id: 'tam', name: 'Tam' } as never]);
  const parting = await processVdmResponse('She turns for home. [[PARTY_LEAVE:mira ashvane]]', undefined as never);
  await applyEffects(SLUG, parting.effects, 'all');
  if ((await loadPartyAllies(SLUG)).map(a => a.id).join() !== 'tam') throw new Error('PARTY_LEAVE should remove that ally, and only them');
}

main()
  .then(() => console.log('effects.integration selfcheck: OK — spell slot spends/blocks/cantrip-frees correctly on real storage, currency writes the denomination field directly, never inventory, same-id pickups stack, pickups are confirmed in chat, healing reads healDice/effect not the name, conversation enters and ends (a dungeon exit too), items change hands (ITEM_REMOVE, NPC inventory.md), PARTY_LEAVE parts an ally.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
