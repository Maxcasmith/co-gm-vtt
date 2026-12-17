import type { ClientToServerEvents, AbilityKey, Hex, RollBreakdown, CombatRollEvent, EnemyStatBlock, TokenPosition, Weapon, Spell, Consumable, TurnOrderEntry, AttackResult, SpellAttackResult, SpellSaveResult, SpellSaveOutcome, CombatVictory, CheckRequest, RollResult, Dungeon, ReactionOffer, Condition, Manoeuvre, GoalTier, GroupColor, AlertPause, StoredFamiliar, AudioFeature, UnarmedMode, CoverDegree, SpellVfxPayload, AttackPreview, AttackPreviewRequest, CursorPos, Poll, PollClosed, RuneRequest, NpcConversation, BoardView, ShopView, ShopProposal, HaggleSkill, ShopPick, RestFoodPot, TradeOffer, TradeView, EnemySkill, StudyOption, SceneOffer } from 'shared';

// ── Payload types ─────────────────────────────────────────────────────────────
//
// Each event has exactly one payload interface defined here.
// To add an event: define the payload, then add it to VTTEventMap.

export interface ChatMessageSentPayload {
  text: string;
  senderName: string;
  timestamp: number;
}

export interface NoteAddPayload {
  text: string;
  authorName: string;
  pinnedBy?: string;
  locationSlug?: string;
  hex?: Hex;
}

export interface NoteReceivedPayload {
  text: string;
  authorName: string;
  timestamp: number;
  pinnedBy?: string;
}

export interface SheetItemInspectedPayload {
  /** Broad category of the item — drives how the canvas and other listeners respond. */
  itemType: 'ability' | 'skill' | 'feature' | 'spell' | 'equipment';
  /** Stable machine key (e.g. "athletics", "second-wind") — use for lookups, not display. */
  itemKey: string;
  /** Human-readable name for display. */
  itemName: string;
  /** Current value or modifier where relevant (e.g. "+4", "1d10"). */
  value?: string | number;
}

export interface SheetOpenedPayload {
  characterId: string;
}

// ponytail: empty payload — payload shape reserved for future use (e.g. close reason)
export type SheetClosedPayload       = Record<string, never>;
export type RestOpenPayload          = Record<string, never>;
export type RestRequestPayload       = Record<string, never>;
export interface PollVotePayload { pollId: string; option: string; payload?: unknown }
export interface PollRetractPayload { pollId: string }
export type EncounterGeneratingPayload = Record<string, never>;
export interface EncounterReadyPayload { enemies: EnemyStatBlock[] }
/** Enemy generation failed server-side — releases anything waiting on encounter:ready. */
export type EncounterFailedPayload = Record<string, never>;

/** Canvas's verdict on the scene it is drawing: every floor texture, token, portrait and prop
 * sprite loaded (or 404'd) and drawn. The loading overlays come down on this, never on the socket
 * event that merely delivered the data. */
export interface SceneReadyPayload { ready: boolean }

export interface CombatStatePayload { active: boolean }
export type TargetingStartPayload =
  // viaFamiliar: Pact of the Chain — the click sends combat:familiar:attack instead; `weapon` is only a stand-in for the range ring.
  // unarmedMode: Unarmed Strike's Grapple/Shove option instead of damage (2024 PHB).
  | { kind: 'weapon'; weapon: Weapon; actionType: 'action' | 'bonusAction' | 'reaction'; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; viaFamiliar?: true; unarmedMode?: UnarmedMode; /** Weapon Mastery's free Cleave swing (resolveCleave). */ cleave?: true; /** One of Flurry of Blows' Unarmed Strikes. */ flurry?: true; /** A special ammunition stack fired from the inventory (shared types/ammoHeads.ts). */ ammoId?: string; /** Its burst's reach around the creature aimed at — the splash selector's outline. */ splashFt?: number }
  | { kind: 'spell'; spell: Spell; casterId: string; actionType: 'action' | 'bonusAction' | 'reaction'; slotLevel?: number; chosenDamageType?: string; chosenCommand?: string; chosenSkill?: string; chosenAbility?: AbilityKey; chosenMode?: string; casterLevel?: number; ritual?: true; /** The answer to the spell's `asks` (Suggestion's words). */ question?: string; /** A Sorcerer's Metamagic option; `spell` is already shaped by it for the map. */ metamagic?: string[]; /** Read off this Spell Scroll (InventoryTab's Read): the scroll pays, not a slot. */ scrollId?: string; /** A magic item's power or spell: its charges pay. */ itemCast?: { itemId: string; part: number } }
  | { kind: 'ability'; abilityKey: string; label: string; casterId: string; actionCost: 'action' | 'bonusAction' | 'reaction' | 'free'; chosenAmount?: number; cureCondition?: Condition; includeSelf?: boolean }
  // A healing item drunk or given to a party member within 5 ft (InventoryTab, on the battle map) — the click sends vtt:consumable:used.
  | { kind: 'item'; item: Consumable; casterId: string; actionType: 'action' | 'bonusAction'; includeSelf: true };
export type TargetingCancelPayload = Record<string, never>;
export interface CombatAttackPayload { attackerName: string; attackerId: string; targetId: string; targetName: string; weapon: Weapon; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; actionType?: 'action' | 'bonusAction'; unarmedMode?: UnarmedMode; targetPart?: string; cleave?: true; flurry?: true; ammoId?: string }
export interface CombatAbilityUsePayload { casterId: string; casterName: string; abilityKey: string; targetId?: string; chosenItem?: string; chosenAmount?: number; cureCondition?: Condition }
export interface CombatAttackResultPayload extends AttackResult {}
export interface CombatSpellAttackPayload { casterName: string; casterId: string; targetIds: string[]; spell: Spell; slotLevel: number; chosenDamageType?: string; targetPart?: string; metamagic?: string[]; scrollId?: string; itemCast?: { itemId: string; part: number } }
export interface CombatSpellAttackResultPayload extends SpellAttackResult {}
export interface CombatSpellCastPayload { casterName: string; casterId: string; spell: Spell; slotLevel: number; targetIds: string[]; chosenDamageType?: string; chosenCommand?: string; chosenSkill?: string; chosenAbility?: AbilityKey; chosenMode?: string; chosenFamiliar?: StoredFamiliar | undefined; originGx?: number; originGy?: number; aimGx?: number; aimGy?: number; ritual?: boolean; question?: string; metamagic?: string[]; scrollId?: string; itemCast?: { itemId: string; part: number } }
export interface CombatPreviewResultPayload { preview: AttackPreview | null }
export interface CombatFamiliarAttackPayload { attackerId: string; targetId: string }
export interface FamiliarDeletePayload { characterId: string; name: string }
export interface CombatPactBondPayload { characterId: string; weaponId?: string; itemId?: string; damageType?: string }
export interface CombatSpellSaveResultPayload extends SpellSaveResult {}
export interface CombatEffectAuraStartPayload { casterId: string; casterName: string; color: string; style?: 'fire' | undefined }
export interface CombatEffectAuraEndPayload { casterId: string; casterName: string }
export interface CombatEffectImpactPayload { targetId: string; targetName: string; color: string; style?: 'fire' | undefined }
export interface CreatureUpdatePayload { id: string; currentHp: number; maxHp: number; effects: string[] }
export interface CombatVictoryPayload extends CombatVictory {}
export interface PlayerDamagePayload { characterId: string; characterName: string; damage: number; currentHp: number; maxHp: number; tempHp: number }
export interface PlayerTempHpPayload { characterId: string; characterName: string; tempHp: number }
export interface PlayerHealPayload { characterId: string; characterName: string; healAmount: number; currentHp: number; maxHp: number; sourceName: string }
export interface DamageDealtPayload { targetId: string; targetName: string; damage: number; isCrit: boolean; damageType?: string | undefined; sourceKey?: string | undefined }
export interface CombatUnarmedPayload { attackerKey: string; targetKey: string; mode: 'grapple' | 'shovePush'; landed: boolean }
export interface CombatSpellVfxPayload extends SpellVfxPayload {}
export interface CombatConcentrationPayload { targetId: string; targetName: string; spellName: string | null }
export interface CombatMarkPayload { casterId: string; targetId: string; targetName: string; spellName: string; active: boolean }
export interface CombatInvisiblePayload { targetId: string; targetName: string; active: boolean }
export interface CombatRagingPayload { targetId: string; targetName: string; active: boolean }
export interface CombatWerewolfPayload { targetId: string; targetName: string; active: boolean; feral?: boolean | undefined }
export interface PlayerSlotsPayload { characterId: string; spellSlotsUsed: number[]; pactSlotsUsed: number }
export interface RestResultPayload { resting: boolean; restType: 'short' | 'long'; currentHp?: number; maxHp?: number; hpGained?: number; spellSlotsUsed?: number[]; pactSlotsUsed?: number; worldEvents?: string; hungry?: boolean; exhaustion?: number }
export interface DeathSavePayload { characterName: string; roll: number; isNatural20: boolean; isNatural1: boolean; success: boolean; successes: number; failures: number; stable: boolean; dead: boolean }
export type CombatDefeatPayload = Record<string, never>;
export interface PlayerDeadPayload { characterId: string; characterName: string }
export interface ConsumableUsedPayload { item: Consumable; characterId: string; targetName?: string }
export interface ConsumableHealResultPayload { characterId: string; characterName: string; healAmount: number; currentHp: number; maxHp: number }
export interface EquipmentUpdatePayload { characterId: string; slot: 'head' | 'body' | 'gloves' | 'boots' | 'mainHand' | 'offHand' | 'shieldArm'; itemId: string | null }
export interface InventoryMovePayload { characterId: string; itemId: string; toContainerId: string | null }
export interface ItemRenamePayload { characterId: string; itemId: string; name: string }
export type RunePayload = { characterId: string } & RuneRequest;
export interface TacticsUpdatePayload { characterId: string; tactics: Manoeuvre[]; aiControlled: boolean }
export interface GoalSavePayload { characterId: string; id?: string; tier: GoalTier; description: string }
export interface GoalDeletePayload { characterId: string; id: string }
export interface GoalsFetchPayload { characterId: string }
/** A boss finale holding the fight (api/combat/finishHim.ts): only `promptedName` may speak; nobody while the DM narrates. */
export interface CombatCinematicPayload { active: boolean; promptedName: string | null; meter: number }
export interface CombatTurnPayload { actorId: string; actorName: string; speedMultiplier?: number; speedBonusFt?: number; speedCapFt?: number; buffs?: string[]; resync?: boolean; movementRemainingFt?: number }
export type CombatTurnEndPayload = Record<string, never>
export interface ConditionEscapeAttemptPayload { targetId: string; name: Condition }
export interface CombatStandPayload { targetId: string }
export interface GrappleReleasePayload { grapplerId: string; targetId: string }
/** Re-read this client's character from the API (after a sheet-side write like level-up). */
export type CharacterRefetchPayload = Record<string, never>;
export interface CharacterLevelUpPayload { className: string; picks: Record<string, string[]> }
export type CharacterLevelUpResultPayload = { ok: true; hpGain: number; hpDie: number } | { ok: false; error: string };
export type RestChoicesSubmitPayload = { answer: Record<string, (string | null)[] | number[]> };
export type RestChoicesResultPayload = { ok: true } | { ok: false; error: string };
/** Origin feat Alert pause — your live pick (select) or final answer (resolve); null = nobody / Cancel. */
export interface AlertChoicePayload { characterId: string; targetId: string | null }
export type AlertPausePayload = AlertPause;
export interface AlertResolvedPayload { pendingNames: string[] }
export type AlertPauseEndPayload = Record<string, never>;
export interface HealerKitUsePayload { casterId: string; casterName: string; targetId: string }
export interface ElevationSetPayload { targetId: string; elevationFt: number }
export interface DisengagePayload { actorId: string }
export interface StandardActionUsedPayload { actorId: string; key: string; effect?: string }
export interface ShieldUsePayload { actorId: string; use: 'block' | 'plant' | 'pickUp'; at?: { gx: number; gy: number } }
export interface CombatInitiativePayload { entry: TurnOrderEntry }
export interface CombatTurnOrderPayload { entries: TurnOrderEntry[] }
export interface MovementUsedPayload  { ft: number }
/** Server is holding an attack open, waiting to hear whether this player spends their reaction. */
export type ReactionOfferPayload = ReactionOffer;
export interface ReactionClosePayload { requestId: string }
/** Server-authoritative action economy for one character, pushed on refill and after each spend. */
export interface PlayerResourcesPayload {
  characterId: string;
  actionsRemaining: number;
  bonusActionsRemaining: number;
  reactionsRemaining: number;
  activeEffects?: string[];
  /** A Cleave swing on offer: the creature the hit landed on. */
  cleaveFrom?: string | undefined;
  flurryLeft?: number;
  /** Attacks left in the Attack action already taken (Extra Attack). */
  attacksLeft?: number;
  /** Nick's free off-hand swing already taken this turn. */
  nickUsed?: boolean;
  /** Fleet Step: a free Step of the Wind is on offer. */
  fleetStepReady?: boolean;
}
export interface MovementGainedPayload { ft: number }
export interface ViewportChangedPayload { x: number; y: number; zoom: number }
export type CombatActionSpentPayload = Record<string, never>
export type CombatBonusActionSpentPayload = Record<string, never>
export type CombatReactionSpentPayload = Record<string, never>
export interface CombatLogTextPayload { kind: 'text'; text: string; timestamp: number }
export interface CombatLogAttackPayload {
  kind: 'attack';
  timestamp: number;
  attackerName: string;
  weaponName: string;
  breakdown: RollBreakdown;
  statName: string;
  total: number;
  ac: number;
  /** Cover the target had (already in `ac`). */
  cover?: CoverDegree | undefined;
  hit: boolean;
  damage?: number;
  damageRoll?: number;
  damageType?: string;
  damageFormula?: string;
  /** The hit's other damage types as rolled, and what landed of each type (AttackResult). */
  extraDamage?: AttackResult['extraDamage'];
  dealt?: AttackResult['dealt'];
  /** The ability modifier actually added to damage — undefined for monster/creature attacks, whose damageFormula already bakes it in. See AttackResult's doc for why this isn't the to-hit ability line. */
  damageStatBonus?: number;
  bonusSpellName?: string;
  bonusDamage?: number;
  bonusDamageType?: string;
  critRolls?: number[] | undefined;
  resistances?: { label: string; before: number; after: number }[] | undefined;
  targetName: string;
}
export interface CombatLogSpellAttackPayload {
  kind: 'spell-attack';
  timestamp: number;
  attackerName: string;
  spellName: string;
  /** Absent for a free redirect (Witch Bolt) — no attack roll was made. */
  breakdown?: RollBreakdown | undefined;
  total: number;
  ac: number;
  /** Cover the target had (already in `ac`). */
  cover?: CoverDegree | undefined;
  hit: boolean;
  damage?: number;
  damageRoll?: number;
  damageType?: string;
  damageFormula?: string;
  bonusSpellName?: string;
  bonusDamage?: number;
  bonusDamageType?: string;
  critRolls?: number[] | undefined;
  resistances?: { label: string; before: number; after: number }[] | undefined;
  targetName: string;
}
export interface CombatLogSpellSavePayload {
  kind: 'spell-save';
  timestamp: number;
  casterName: string;
  spellName: string;
  dc: number;
  outcomes: SpellSaveOutcome[];
}
/** A d20 roll with no card of its own — concentration, Sanctuary, trap and end-of-effect saves, escape checks. */
export type CombatLogRollPayload = { kind: 'roll'; timestamp: number } & CombatRollEvent;
export type CombatLogPayload = CombatLogTextPayload | CombatLogAttackPayload | CombatLogSpellAttackPayload | CombatLogSpellSavePayload | CombatLogRollPayload;

export interface RollRequestPayload {
  characterId: string;
  campaignId: string;
  /** Lowercase stat key: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' */
  stat: string;
  /** Specific skill name (e.g. 'Acrobatics') — present for skill checks, absent for raw stat checks */
  skill?: string;
  /** Origin feat Lucky — spend a Luck Point for Advantage on this roll. */
  useLuckPoint?: boolean;
}

export interface SpellCastExplorationPayload {
  characterId: string;
  campaignId: string;
  spellName: string;
}

export interface ChatMessageReceivedPayload {
  text: string;
  senderName: string;
  timestamp: number;
  variant?: 'recap';
  /** As ChatPayload.language — the tongue an NPC's words reached you in, shown as "(Elvish)". */
  language?: string | undefined;
  /** As ChatPayload.rulesNote — shown dimmed, apart from the narration. */
  rulesNote?: true | undefined;
  checkRequests?: CheckRequest[];
  /** Set on a line announcing a d20 roll — hovering it shows the full breakdown. */
  breakdown?: RollBreakdown | undefined;
  /** Party Groups split tagging, passed through from ChatPayload — see SplitBlock. */
  splitId?: string | undefined;
  trackIds?: GroupColor[] | undefined;
  /** Passed through from ChatPayload — which audio feature (if any) reads this line aloud. */
  voiceAs?: AudioFeature | undefined;
  /** Passed through from ChatPayload — the NPC voice this line's quoted words are read in. */
  npcVoice?: string | undefined;
}

export type RollResultPayload = RollResult;

// ── Event registry ────────────────────────────────────────────────────────────
//
// Single source of truth: every VTT event name maps to its payload type.
// TypeScript will catch unknown event names and mismatched payloads at compile time.

export interface VTTEventMap {
  'vtt:chat:message-sent':      ChatMessageSentPayload;
  'vtt:chat:message-received':  ChatMessageReceivedPayload;
  /** Local player's Adventure Log input activity — bridged to the chat:typing socket event. */
  'vtt:chat:typing':            { typing: boolean };
  /** The Adventure Log's Continue — bridged to the chat:continue socket event. */
  'vtt:chat:continue':          Record<string, never>;
  /** The game owner's AI credits ran out and what this player just sent wasn't processed (OutOfCreditsModal). */
  'vtt:credits:exhausted':      { resend: () => void };
  /** Local pointer on the battle, world or town map — bridged to the cursor:move socket event. */
  'vtt:cursor:send':            { cursor: CursorPos | null };
  /** Another player's pointer, relayed from cursor:move. */
  'vtt:cursor:received':        { name: string; cursor: CursorPos | null };
  /** Local long-press ping — bridged to the cursor:ping socket event. */
  'vtt:ping:send':              { ping: CursorPos };
  /** Another player's ping, relayed from cursor:ping. */
  'vtt:ping:received':          { name: string; ping: CursorPos };
  /** Full replacement of the Adventure Log — on join, and re-sent when a split closes or you switch tracks mid-split. */
  'vtt:chat:history':           ChatMessageReceivedPayload[];
  'vtt:note:add':                NoteAddPayload;
  'vtt:note:received':           NoteReceivedPayload;
  'vtt:sheet:item-inspected':   SheetItemInspectedPayload;
  'vtt:sheet:opened':           SheetOpenedPayload;
  'vtt:sheet:closed':           SheetClosedPayload;
  'vtt:roll:check':             RollRequestPayload;
  'vtt:roll:save':              RollRequestPayload;
  'vtt:spell:cast:exploration': SpellCastExplorationPayload;
  'vtt:roll:result':            RollResultPayload;
  'vtt:rest:open':              RestOpenPayload;
  'vtt:rest:request':           RestRequestPayload;
  /** A party poll opened or changed (the server's poll:open / poll:update). */
  'vtt:poll:update':            Poll;
  /** Who a group is talking to (api conversationEvent.ts): when a talk starts and ends. */
  'vtt:npc:conversation':       NpcConversation;
  /** The missive board overlay (missives/MissiveBoardOverlay.tsx): the server's board:open, and its Take. */
  'vtt:board:open':             BoardView;
  'vtt:board:loading':          Record<string, never>;
  'vtt:board:close':            Record<string, never>;
  'vtt:board:take':             { characterId: string; poster: string };
  /** The shop overlay (shop/ShopOverlay.tsx): the server's shop:open / shop:update / shop:close, and its two asks. */
  'vtt:shop:open':              ShopView;
  'vtt:shop:update':            ShopView;
  'vtt:shop:close':             Record<string, never>;
  'vtt:shop:trade':             { characterId: string; proposal: ShopProposal };
  'vtt:shop:haggle':            { characterId: string; proposal: ShopProposal; skill: HaggleSkill };
  'vtt:poll:closed':            PollClosed;
  /** A co-GM scene waiting where my group is (the server's scene:offer), and going in (scene:enter). */
  'vtt:scene:offer':            SceneOffer | null;
  'vtt:scene:enter':            { sceneId: string };
  /** Player trades (trade/): the sheet's Trade button, the palette or Space T opens the picker; the server's trade:update / trade:closed; the asks. */
  'vtt:trade:pick':             { itemId?: string };
  'vtt:trade:update':           TradeView;
  'vtt:trade:closed':           { id: string };
  /** The server's party:allies:changed — an ally joined or left. */
  'vtt:allies:changed':         Record<string, never>;
  'vtt:trade:open':             { withId: string; itemId?: string };
  'vtt:trade:offer':            { tradeId: string; offer: TradeOffer };
  'vtt:trade:request':          { tradeId: string; request: TradeOffer };
  'vtt:trade:accept':           { tradeId: string };
  'vtt:trade:decline':          { tradeId: string };
  'vtt:poll:vote':              PollVotePayload;
  'vtt:poll:retract':           PollRetractPayload;
  'vtt:combat:state':           CombatStatePayload;
  'vtt:encounter:generating':   EncounterGeneratingPayload;
  /** The dungeon's climax is being written while a turn waits on it (the server's climax:pending / climax:ready). */
  'vtt:climax':                 { pending: boolean };
  'vtt:encounter:ready':        EncounterReadyPayload;
  'vtt:encounter:failed':       EncounterFailedPayload;
  'vtt:token:move':             TokenPosition;
  'vtt:token:moved':            TokenPosition;
  'vtt:door:toggle':            { doorId: string };
  'vtt:stairs:use':             { stairsId: string };
  'vtt:targeting:start':        TargetingStartPayload;
  'vtt:combat:cast:prompt':     { spellName: string };
  'vtt:targeting:cancel':       TargetingCancelPayload;
  'vtt:combat:attack':          CombatAttackPayload;
  'vtt:combat:familiar:attack': CombatFamiliarAttackPayload;
  'vtt:combat:preview':         AttackPreviewRequest;
  'vtt:combat:preview:result':  CombatPreviewResultPayload;
  'vtt:combat:pact:bond':       CombatPactBondPayload;
  'vtt:familiar:delete':        FamiliarDeletePayload;
  'vtt:combat:attack:result':   CombatAttackResultPayload;
  'vtt:combat:ability:use':     CombatAbilityUsePayload;
  'vtt:character:wildShape':     { characterId: string; form: string | null };
  'vtt:character:magicalCunning': { characterId: string };
  'vtt:character:ability:use':    Parameters<ClientToServerEvents['character:ability:use']>[0];
  'vtt:character:languages:set':  { characterId: string; languages: string[] };
  'vtt:combat:spell:attack':        CombatSpellAttackPayload;
  'vtt:combat:spell:attack:result': CombatSpellAttackResultPayload;
  'vtt:combat:spell:cast':          CombatSpellCastPayload;
  'vtt:combat:spell:save:result':   CombatSpellSaveResultPayload;
  'vtt:combat:effect:aura:start': CombatEffectAuraStartPayload;
  'vtt:combat:effect:aura:end':   CombatEffectAuraEndPayload;
  'vtt:combat:effect:impact':     CombatEffectImpactPayload;
  'vtt:combat:spell:vfx':        CombatSpellVfxPayload;
  'vtt:creature:update':        CreatureUpdatePayload;
  'vtt:combat:victory':         CombatVictoryPayload;
  'vtt:combat:player:damage':   PlayerDamagePayload;
  'vtt:combat:player:tempHp':   PlayerTempHpPayload;
  'vtt:combat:player:heal':     PlayerHealPayload;
  'vtt:combat:damage:dealt':    DamageDealtPayload;
  'vtt:combat:unarmed':         CombatUnarmedPayload;
  'vtt:combat:concentration':   CombatConcentrationPayload;
  'vtt:combat:mark':            CombatMarkPayload;
  'vtt:combat:raging':          CombatRagingPayload;
  'vtt:combat:werewolf':        CombatWerewolfPayload;
  'vtt:combat:invisible':       CombatInvisiblePayload;
  'vtt:combat:player:slots':    PlayerSlotsPayload;
  'vtt:rest:result':            RestResultPayload;
  'vtt:combat:death:save':      DeathSavePayload;
  'vtt:combat:defeat':          CombatDefeatPayload;
  'vtt:combat:player:dead':     PlayerDeadPayload;
  'vtt:consumable:used':        ConsumableUsedPayload;
  'vtt:scroll:learn':           { characterId: string; itemId: string };
  'vtt:potion:coat':            { characterId: string; poisonId: string; targetId: string };
  'vtt:consumable:heal:result': ConsumableHealResultPayload;
  'vtt:equipment:update':       EquipmentUpdatePayload;
  'vtt:inventory:move':         InventoryMovePayload;
  'vtt:item:rename':            ItemRenamePayload;
  'vtt:rune':                   RunePayload;
  'vtt:tactics:update':         TacticsUpdatePayload;
  'vtt:goal:save':              GoalSavePayload;
  'vtt:goal:delete':            GoalDeletePayload;
  'vtt:goals:fetch':            GoalsFetchPayload;
  'vtt:combat:turn':            CombatTurnPayload;
  'vtt:combat:cinematic':       CombatCinematicPayload;
  'vtt:combat:turn:end':        CombatTurnEndPayload;
  'vtt:condition:escape:attempt': ConditionEscapeAttemptPayload;
  'vtt:combat:stand': CombatStandPayload;
  'vtt:combat:illusion:investigate': { targetId: string; investigatorId: string };
  /** The Study action landed on a token (canvasPress): StudySidebar sends it on as Hunter's Echo's list or the illusion check. */
  'vtt:combat:study': { targetId: string; investigatorId: string; isCreature: boolean };
  'vtt:combat:study:open': { targetId: string };
  'vtt:combat:study:learn': { targetId: string; moveId: string };
  'vtt:combat:study:keep': { replaceId: string | null };
  'vtt:combat:study:moves': { targetId: string; targetName: string; moves: StudyOption[]; slots: number; known: EnemySkill[] };
  'vtt:combat:study:full': { skill: EnemySkill; known: EnemySkill[] };
  'vtt:combat:illusion:move': { illusionId: string; gx: number; gy: number };
  /** Roll your own rolling hazard (Flaming Sphere) — api runtime/rollingHazard.ts. */
  'vtt:combat:hazard:move': { hazardId: string; gx: number; gy: number };
  'vtt:combat:grapple:release': GrappleReleasePayload;
  'vtt:character:refetch': CharacterRefetchPayload;
  'vtt:character:levelUp': CharacterLevelUpPayload;
  'vtt:character:levelUp:result': CharacterLevelUpResultPayload;
  'vtt:rest:choices:submit': RestChoicesSubmitPayload;
  'vtt:rest:choices:result': RestChoicesResultPayload;
  'vtt:rest:choices:waiting': { characterName: string; waiting: boolean };
  /** Downtime (api downtime.ts): the server's open / close / refusal / whether Day can be picked, and the two asks. */
  'vtt:downtime:open':     { hours: number; untilSecs: number };
  'vtt:downtime:close':    Record<string, never>;
  'vtt:downtime:refused':  { error: string };
  'vtt:downtime:status':   { blocked: string | null };
  'vtt:downtime:submit':   { plan: Record<string, number> };
  'vtt:downtime:check':    Record<string, never>;
  /** Crafting (api socketHandlers/crafting.ts); the toggle opens or shuts crafting/CraftingOverlay.tsx (Space F, the palette). */
  'vtt:crafting:toggle':   Record<string, never>;
  /** The game is a co-GM one (its socket was sent gm:state): the Codex menu entry shows. */
  'vtt:coGm':              Record<string, never>;
  'vtt:jukebox:toggle':    Record<string, never>;
  /** A storyboard's own music is playing (StoryboardOverlay): the jukebox goes quiet until it stops. */
  'vtt:jukebox:hush':      { active: boolean };
  'vtt:craft:prepare':     { characterId: string; recipeId?: string; spell?: string; design?: unknown };
  'vtt:craft:cancel':      { characterId: string; projectId: string };
  'vtt:craft:supplies':    { characterId: string; projectId: string };
  'vtt:shop:commission':   { characterId: string; recipeId: string };
  'vtt:shop:collect':      { characterId: string; orderId: string };
  'vtt:item:attune':       { characterId: string; itemId: string; attune: boolean };
  'vtt:item:use':          { characterId: string; itemId: string; part: number };
  /** The rest poll's food pot: what this player puts in (no picks: just resend it), and the pot as it stands. */
  'vtt:rest:food':             { picks?: ShopPick[] };
  'vtt:rest:food:update':      RestFoodPot;
  'vtt:combat:alert:select':    AlertChoicePayload;
  'vtt:combat:alert:resolve':   AlertChoicePayload;
  'vtt:combat:alert:pause':     AlertPausePayload;
  'vtt:combat:alert:preview':   AlertChoicePayload;
  'vtt:combat:alert:resolved':  AlertResolvedPayload;
  'vtt:combat:alert:pause:end': AlertPauseEndPayload;
  'vtt:combat:healerKit:use':   HealerKitUsePayload;
  'vtt:combat:elevation:set': ElevationSetPayload;
  'vtt:combat:disengage': DisengagePayload;
  'vtt:combat:standardAction:used': StandardActionUsedPayload;
  'vtt:combat:unlock:use':          { actorId: string; action: string };
  'vtt:combat:shield':              ShieldUsePayload;
  'vtt:combat:initiative':      CombatInitiativePayload;
  'vtt:combat:turn:order':      CombatTurnOrderPayload;
  'vtt:combat:player:resources': PlayerResourcesPayload;
  'vtt:combat:reaction:offer':  ReactionOfferPayload;
  'vtt:combat:reaction:close':  ReactionClosePayload;
  'vtt:movement:used':          MovementUsedPayload;
  'vtt:movement:gained':        MovementGainedPayload;
  'vtt:combat:action:spent':    CombatActionSpentPayload;
  'vtt:combat:bonusAction:spent': CombatBonusActionSpentPayload;
  'vtt:combat:reaction:spent':    CombatReactionSpentPayload;
  'vtt:combat:log':             CombatLogPayload;
  'vtt:dungeon:loaded':         Dungeon;
  'vtt:scene:ready':            SceneReadyPayload;
  'vtt:viewport:changed':       ViewportChangedPayload;
  'vtt:dev:redraw':             Record<string, never>;
}

// ── Core API ──────────────────────────────────────────────────────────────────

/** Fire a VTT event with a fully-typed payload. */
export function dispatch<K extends keyof VTTEventMap>(
  type: K,
  detail: VTTEventMap[K],
): void {
  window.dispatchEvent(new CustomEvent(type, { detail, bubbles: false }));
}

/**
 * Subscribe to a VTT event.
 * Returns an unsubscribe function — drop it directly into useEffect's return:
 *
 *   useEffect(() => on('vtt:chat:message-sent', handler), []);
 */
export function on<K extends keyof VTTEventMap>(
  type: K,
  handler: (detail: VTTEventMap[K]) => void,
): () => void {
  const listener = (e: Event) =>
    handler((e as CustomEvent<VTTEventMap[K]>).detail);
  window.addEventListener(type, listener);
  return () => window.removeEventListener(type, listener);
}
