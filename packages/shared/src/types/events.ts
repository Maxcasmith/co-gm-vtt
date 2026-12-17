import type { AiArea, AiGroup, GmState } from "./aiGroups.ts";
import type { Coins } from "./characterTraits.ts";
import type { GmCreatureTurn, GmFightEnd, GmFightPick } from "./coGmFight.ts";
import type { LegendaryOption } from "./gmBoss.ts";
import type { CodexEntry } from "./gmWorld.ts";
import type { TownOp } from "./gmTown.ts";
import type { CheckRequest, RollResult, RollBreakdown, EnemyStatBlock, TokenPosition, TurnOrderEntry, AttackResult, SpellAttackResult, SpellSaveResult, CombatVictory, EnemySkill } from "./combat.ts";
import type { StudyOption } from "../rules/enemySkill.ts";
import type { Dungeon, DungeonEntity } from "./dungeon.ts";
import type { ArenaOp, GmPaletteProp, GmScenes, SceneOffer } from "./arena.ts";
import type { BoardView, Quest } from "./world.ts";
import type { QuestLogUpdate } from "./questlines.ts";
import type { Poll, PollClosed, RestFoodPot } from "./polls.ts";
import type { StoryEnding } from "./threads.ts";
import type { Hex, LocationDetail, PlayerWorldMap, RoutePreview, WorldMapState } from "../worldMap.ts";
import type { GmPartyTo, WorldOp } from "./gmWorldMap.ts";
import type { PlayerTownMap, TownMap, TownState } from "../townMap.ts";
import type { CalendarStart } from "../calendar.ts";
import type { LearnedEvent, Reminder } from "../reminders.ts";
import type { VoyageMode } from "../voyage.ts";
import type { Weapon, Item } from "./items.ts";
import type { RuneRequest } from "./runes.ts";
import type { ShopPick, ShopProposal, ShopView } from "./shop.ts";
import type { HaggleSkill } from "./shopValue.ts";
import type { TradeOffer, TradeView } from "./trades.ts";
import type { Spell, VfxElement, VfxShape } from "./spells.ts";
import type { Condition, ActiveCondition } from "./conditions.ts";
import type { CoverDegree } from "./cover.ts";
import type { UnarmedMode } from "./grapple.ts";
import type { Manoeuvre } from "./tactics.ts";
import type { StoryboardQueuePayload } from "./storyboard.ts";
import type { Goal, GoalTier } from "./goals.ts";
import type { GroupColor, NpcConversation, PartyGroups } from "./partyGroups.ts";
import type { AudioFeature } from "./config.ts";
import type { AbilityKey, Character, CurrencyDenomination, SpellAcEffect, StoredFamiliar } from "./character.ts";

export type Player = string;

export interface ChatPayload {
  text: string;
  senderName: string;
  timestamp: number;
  /** Who said it, when an NPC did (the DM speaking as them, or the one the group is talking with) — stored, so history is rendered per listener (speech.ts). */
  speaker?: string;
  /** The language an NPC's words reached this player in, when it isn't Common (speech.ts) — the log's "(Elvish)" heading. Never set when the words were foreign to them. */
  language?: string;
  checkRequests?: CheckRequest[];
  /** Set on a line announcing a d20 roll — the Adventure Log's hover breakdown. Persisted with the message. */
  breakdown?: RollBreakdown | undefined;
  /** Set only on messages sent while the party was split — the split they belong to. */
  splitId?: string;
  /** With splitId: every track that saw this message (more than one when e.g. a merged fight spans tracks). */
  trackIds?: GroupColor[];
  /** Posted by the world map (a trip, a search), not written by the DM — the DM's next prompt reads
   * it as a [Map] system line, so it knows the party moved. */
  mapNote?: true;
  /** Posted when an item or coin actually landed on a sheet — the player's confirmation, and the DM's
   * next prompt reads it as an [Inventory] system line, so it knows not to grant it again. */
  inventoryNote?: true;
  /** The engine stating what a moment does in the rules ("its speed is halved") beside the story's telling of it —
   * shown dimmed, like a System line, so it reads apart from the narration. */
  rulesNote?: true;
  /** The audio feature that reads this line aloud. Unset on a DM line means dmNarration; unset elsewhere, silent. */
  voiceAs?: AudioFeature;
  /** The NPC's own voice name, on a line the DM spoke as them (api npcVoice.ts) — their quoted words are read in it, the rest in the narrator's. */
  npcVoice?: string;
}

/** DM chat text is stored and sent with its [[TAG:...]] effect tags intact, so the DM's next prompt
 * sees what it already triggered — strip them only for display. */
export function stripDmTags(text: string): string {
  if (!text.includes('[[') && !text.includes('((')) return text;
  // "((CAST_SPELL))" too: a model once wrote a tag's name in round brackets, and it reached the player.
  const stripped = text.replace(/\[\[[A-Z_]+[^\]]*\]\]|\(\([A-Z_]+\)\)/g, '').replace(/\s{2,}/g, ' ').trim();
  // A tag at the end of a sentence usually carries its period inside it ("...a med kit[[PICKED_UP_HEALING:...]].")
  // or after it — either way stripping can leave the sentence unterminated.
  return stripped && !/[.!?'"]$/.test(stripped) ? `${stripped}.` : stripped;
}

/** How far one character's storyboard has got, 0..1 (1 = done). */
export interface StoryboardProgressPayload {
  characterId: string;
  fraction: number;
}

export interface NotePayload {
  text: string;
  authorName: string;
  timestamp: number;
  /** Set when this note was pinned from the Adventure Log rather than typed directly — the
   * character who pinned it. `authorName` stays whoever originally wrote the pinned message. */
  pinnedBy?: string;
  /** Written from a place's world-map panel — shown there as well as in the party notes. */
  locationSlug?: string;
  /** Written from an empty hex's world-map panel — shown there as well as in the party notes. */
  hex?: Hex;
}

export interface BattleMap {
  id: string;
  createdAt: string;
  locationName?: string;
}

export interface ReactionOfferOption {
  spellName: string;
  /** What the client answers with when it picks this option; defaults to spellName. A leveled reaction spell is offered once per slot level the caster can pay with (Hellish Rebuke upcast), so the spell name alone is not unique. */
  key?: string;
  /** The slot level this option casts at (retaliate/resist reaction spells). */
  slotLevel?: number;
  /** Who is attacking, and with what — for the prompt copy. */
  attackerName: string;
  sourceName: string;
  /** 'defend' (Shield): boost AC against an incoming hit. 'retaliate' (Hellish Rebuke): cast
   * back at whoever just dealt damage, after the fact. 'opportunity': a plain Attack of
   * Opportunity, not spell-cast at all — spellName is a synthetic label ("Attack of
   * Opportunity") for display, not a real spell lookup. 'protect' (Protection Fighting Style):
   * impose Disadvantage on an attack against a nearby ally, decided before the d20 is rolled —
   * spellName is a synthetic label ("Protection") the same way 'opportunity' uses one. 'luck'
   * (origin feat Lucky): impose Disadvantage on an attack against yourself, same pre-roll timing
   * as 'protect' but self-targeted and spending a Luck Point instead of a reaction — spellName is
   * a synthetic label ("Lucky"). 'luckReroll' (origin feat Lucky, offensive half): the player's own
   * attack just missed — spend a Luck Point to reroll the d20, after the outcome is known.
   * attackerName repurposed as the player's own name, targetName the creature they attacked,
   * attackTotal/currentAc the missed roll and the AC it fell short of. Only 'defend' uses the AC
   * fields below. 'reroll' (Silvery Barbs): an enemy just succeeded on a d20 test — attackerName is who rolled,
   * sourceName what it was (an attack, a saving throw), attackTotal what it rolled, targetName the creature that
   * would gain Advantage on its next d20 test; one option per candidate. 'fall' (Feather Fall): a creature is about to fall — attackerName is the one falling, sourceName the fall, targetName the creature the spell would land on.
   * 'slowFall' (Monk 4): the monk itself is about to fall — sourceName the fall, attackTotal the damage it takes off (5 × Monk level).
   * 'cuttingWords' (College of Lore): an enemy just hit — attackerName the attacker, targetName who it hit ('you'),
   * sourceName what gets cut ("attack roll (1d6)" or "damage (1d6)"), attackTotal/currentAc the hit; spends a Bardic Inspiration use.
   * 'deflect' (Monk Deflect Attacks): an attack's damage is about to land on you — attackerName who, sourceName with what,
   * attackTotal the damage; the redirect follow-up has sourceName "redirect at X (1 Focus Point)".
   * 'openHand' (Open Hand Technique): your Flurry strike hit — targetName who; Addle, Push or Topple. No Reaction spent.
   * 'hordeBreaker' (Hunter's Prey): one more attack with sourceName (the weapon) at targetName, beside your first target. No Reaction spent.
   * 'stunningStrike' (Monk 5): your Monk weapon or Unarmed Strike hit targetName — spend a Focus Point for a Con save or Stunned. No Reaction spent.
   * 'uncannyDodge' (Rogue 5): an attack roll hit you — attackerName who, sourceName with what, attackTotal the damage; halve it.
   * 'cunningStrike' (Rogue 5): your Sneak Attack is landing on targetName — forgo 1d6 of it (sourceName) for Poison, Trip or Withdraw. No Reaction spent.
   * 'darkLuck' (Fiend 6, Dark One's Own Luck): your check or save (sourceName) fell short with attackTotal — spend a use to add 1d10. No Reaction spent.
   * 'countercharm' (Bard 7): attackerName failed sourceName (a save against Charmed or Frightened) with attackTotal — reroll it with Advantage.
   * 'brutalStrike' (Barbarian 9): before your Reckless Strength attack on targetName — forgo its Advantage for +1d10 and spellName (Forceful or Hamstring Blow). No Reaction spent.
   * 'tacticalMaster' (Fighter 9): your hit on targetName — use spellName (Push, Sap or Slow) instead of the weapon's sourceName Mastery. No Reaction spent.
   * 'indomitable' (Fighter 9): your sourceName failed with attackTotal — reroll it with targetName (the Fighter level) added. No Reaction spent.
   * 'hurlThroughHell' (Fiend 14): your attack hit targetName — Charisma save or hurled through the Lower Planes; sourceName is what it costs (the free use or a Pact slot). No Reaction spent.
   * 'disciplinedSurvivor' (Monk 14): your sourceName failed with attackTotal — a Focus Point to reroll it. No Reaction spent.
   * 'peerlessSkill' (Lore 14): your sourceName (a check or an attack roll) fell short with attackTotal — add targetName (your Bardic die). No Reaction spent.
   * 'superiorPrey' (Hunter 11): your Hunter's Mark damage landed — deal its sourceName to targetName too (one option per creature within 30 ft). No Reaction spent.
   * 'huntersDefense' (Hunter 15): damage is landing on you — attackerName who, sourceName with what and its type, attackTotal the damage; Resistance to that type until the end of the turn.
   * 'strokeOfLuck' (Rogue 20): your sourceName failed with attackTotal (an attack: against currentAc, targetName) — make the d20 a 20. No Reaction spent.
   * 'fate' (Epic Boon of Fate): attackerName's sourceName came to attackTotal — apply targetName (+2d4 to an ally's failure, −2d4 to a foe's success). No Reaction spent.
   * 'energyRedirection' (Epic Boon of Energy Resistance): you took sourceName's type of damage — send it at targetName (one option per creature within 60 ft): Dex save or 2d12 + Con.
   * 'combatProwess' (Epic Boon of Combat Prowess): your attack with sourceName at targetName missed (attackTotal vs currentAc) — hit instead. No Reaction spent.
   * 'quiveringPalm' (Open Hand 17): your Unarmed Strike hit targetName — spend sourceName (4 Focus Points) to set the vibrations. No Reaction spent.
   * 'selfRestoration' (Monk 10): your turn is ending — end spellName (a condition) on yourself; one tile per condition it can end, `locked` when you don't have it. No Reaction spent. */
  kind: "defend" | "retaliate" | "opportunity" | "protect" | "luck" | "luckReroll" | "reroll" | "fall" | "boost" | "heroicReroll" | "cuttingWords" | "deflect" | "openHand" | "hordeBreaker" | "slowFall" | "stunningStrike" | "uncannyDodge" | "cunningStrike" | "darkLuck" | "countercharm" | "brutalStrike" | "tacticalMaster" | "indomitable" | "selfRestoration" | "superiorPrey" | "disciplinedSurvivor" | "peerlessSkill" | "hurlThroughHell" | "huntersDefense" | "quiveringPalm" | "combatProwess" | "energyRedirection" | "fate" | "strokeOfLuck" | "counter";
  /** Shown but not pickable (Self-Restoration's tile for a condition you don't have). */
  locked?: boolean;
  /** The roll the offer answers — shown as it fell, so a 20 never reads as a low total. 'boost' (Tactical Mind): the player's own failed check, attackerName the player, sourceName the skill. 'heroicReroll' (Heroic Inspiration, 2024): the player's own failed d20 test, same fields — reroll it, the new roll stands; no Reaction spent. */
  roll?: { d20: number; total: number };
  attackTotal?: number;
  /** AC as it stands right now, and what it would become if the reaction is taken. */
  currentAc?: number;
  boostedAc?: number;
  /** 'protect' only: who the incoming attack is actually aimed at. */
  targetName?: string;
}

/**
 * One trigger event (a hit landing, damage taken) can make more than one of a player's known
 * reaction spells eligible at once — the sidebar shows every eligible option side by side
 * rather than prompting for each spell one at a time.
 */
export interface ReactionOffer {
  /** Correlates the offer with the client's response; also the key the server waits on. */
  requestId: string;
  options: ReactionOfferOption[];
  /** How long the client has to answer before the server auto-declines. */
  expiresInMs: number;
}

export interface AlertPause {
  pendingNames: string[];
  /** Everyone on the players' side who rolled — connected players, AI-controlled party members, and party allies. */
  roster: {
    id: string;
    name: string;
    initiative: number;
    /** Not a connected human — an AI-controlled party member or an ally creature. */
    ai: boolean;
    /** Ally creatures only (API-relative, like EnemyStatBlock.portraitSrc) — players' portraits come from the party roster. */
    portraitSrc?: string;
  }[];
  /** Each Alert player's window; absent when the Alert timer house rule is off. */
  expiresInMs?: number;
}

export interface RestResultBroadcast {
  characterId: string;
  characterName: string;
  resting: boolean;
  restType: "short" | "long";
  hpGained?: number;
  currentHp?: number;
  maxHp?: number;
  spellSlotsUsed?: number[];
  pactSlotsUsed?: number;
  resourceUses?: Record<string, number>;
  worldEvents?: string;
  /** A Long Rest whose food pot fell short: no Exhaustion came off, one went on. */
  hungry?: boolean;
  /** Exhaustion level after the rest. */
  exhaustion?: number;
}

export interface CombatRollEvent {
  actorName: string;
  /** What was rolled and why — "CON save (Concentration: Bless)". */
  label: string;
  dc?: number | undefined;
  success?: boolean | undefined;
  breakdown: RollBreakdown;
}

/** A pointer on a map, in that map's own world units (battle map: grid cells, fractional). `mapId` says which map. */
export interface CursorPos { x: number; y: number; mapId: string }

export interface ServerToClientEvents {
  /** Co-GM games only: who runs the table now and the GM's AI switches — on joining, and whenever the GM changes them. */
  "gm:state": (state: GmState) => void;
  /** The GM's seat only: what one of its requests couldn't do, and why (out of range, not its turn…). */
  "gm:refused": (payload: { reason: string }) => void;
  /** A co-GM player's codex (chunk 3): every entry the GM revealed to them, public lines only. Sent on `codex:get` and
   * whenever the GM changes who knows what. */
  "codex:entries": (entries: CodexEntry[]) => void;
  /** The GM's seat only: the creature turn waiting on the GM, or null when none is. */
  "gm:turn": (turn: GmCreatureTurn | null) => void;
  /** The GM's seat only: the library arena open in the editor (chunk 2b), after each change. Null: closed or deleted. */
  "gm:arena": (arena: Dungeon | null) => void;
  /** The whole world map, hidden places and all (chunk 4a) — null before the GM's first edit. */
  "gm:world": (map: WorldMapState | null) => void;
  /** A town as the GM sees it (chunk 4b): every building and place — blank, unsaved, before anything is drawn. */
  "gm:town": (payload: { slug: string; town: TownMap }) => void;
  /** The GM's seat only: someone's Found at changed, or NPC tokens did on a library scene or a town by something done elsewhere — shown if it's open. */
  "gm:npcs:changed": (payload: { arena?: Dungeon; town?: { slug: string; town: TownMap } }) => void;
  /** The GM's scene picker (chunk 4c): every scene, and where each group is. */
  "gm:scenes": (payload: GmScenes) => void;
  /** The scene (chunk 4c) waiting at the place my group is at — `arrived` when it just got there (ask), else a reminder
   * (the Enter button stays); null once there's none (left, or gone in). Enter sends scene:enter. */
  "scene:offer": (payload: SceneOffer | null) => void;
  /** The GM's seat only: the game's saved arenas, after one is made, saved or deleted. */
  "gm:arenas": (arenas: { id: string; name: string; width: number; height: number }[]) => void;
  /** The GM's seat only: a prop the AI just drew (`gm:arena:ai:prop`), ready to place. */
  "gm:prop": (prop: GmPaletteProp) => void;
  /** SaaS: the game owner's AI credits ran out, so the `event` this socket just sent wasn't processed (api credits.ts).
   * Sent only to the sender; the client shows the owner a top-up, everyone else a plain notice, and can send it again. */
  "credits:exhausted": (payload: { event: string }) => void;
  "players:update": (players: Player[]) => void;
  "roll:result": (result: RollResult) => void;
  "chat:message": (payload: ChatPayload) => void;
  "chat:history": (messages: ChatPayload[]) => void;
  /** Relayed chat:typing, scoped to the typer's group audience and never echoed to the typer. */
  "chat:typing": (payload: { name: string; typing: boolean }) => void;
  /** Relayed cursor:move, same audience as chat:typing; null = that player's cursor left the map. */
  "cursor:move": (payload: { name: string; cursor: CursorPos | null }) => void;
  /** Relayed cursor:ping, same audience as cursor:move (the pinger draws their own). */
  "cursor:ping": (payload: { name: string; ping: CursorPos }) => void;
  "note:added": (payload: NotePayload) => void;
  "note:history": (notes: NotePayload[]) => void;
  /** This player's own calendar reminders — on reminder:get and after each save or delete. */
  "reminder:list": (reminders: Reminder[]) => void;
  /** The story events the party has learned the when of, as the calendar shows them — on calendar:events:get. */
  "calendar:events": (events: LearnedEvent[]) => void;
  /** The world hex map as this campaign's players may see it — on join and after every change. */
  "map:state": (map: PlayerWorldMap) => void;
  /** This socket's group's town map (null out in the world) — on join and after every map change. */
  "town:state": (state: TownState) => void;
  /** A character's token moved on a town's grid (townGrid.ts) — clients draw the walk along findPath's route. */
  "town:moved": (move: { town: string; name: string; gx: number; gy: number }) => void;
  /** A groupmate's proposed route (hours already checked server-side); empty hexes = withdrawn. */
  "map:route:preview": (preview: RoutePreview) => void;
  /** Reply to map:location:get — never sent for a place the players can't see. */
  "map:location": (detail: LocationDetail) => void;
  "session:state": (active: boolean) => void;
  /** On join, before the session starts: is this the campaign's first session (client shows the opening splash screen). */
  "session:first": (first: boolean) => void;
  /** First session started with no cold-open storyboard to play: lift the intro screen. */
  "session:ready": () => void;
  "session:recap": (payload: {
    text: string;
    senderName: string;
    /** As ChatPayload.language. */
    language?: string;
    checkRequests?: CheckRequest[];
    /** Same split tagging as ChatPayload — set only while the party is split. */
    splitId?: string;
    trackIds?: GroupColor[];
    voiceAs?: AudioFeature;
    /** As ChatPayload.npcVoice. */
    npcVoice?: string;
  }) => void;
  "dm:thinking": (active: boolean) => void;
  /** DM turns queued for this audience, one per pip (true once its reply is in), and whether chat input is locked. */
  "dm:turns": (state: { turns: boolean[]; locked: boolean }) => void;
  "storyboard:queue": (payload: StoryboardQueuePayload) => void;
  /** A character's storyboard generation moved on (api storyboard/progress.ts). */
  "storyboard:progress": (payload: StoryboardProgressPayload) => void;
  "combat:state": (active: boolean) => void;
  "combat:downed:sync": (data: { downNames: string[]; deadNames: string[]; deadCreatureIds: string[]; players: { id: string; name: string; currentHp: number; maxHp: number; tempHp: number }[] }) => void;
  "encounter:generating": () => void;
  /** A player's turn is waiting on the dungeon's climax to be written (api dungeon/climax.ts) — the loading screen goes up. */
  "climax:pending": () => void;
  /** The climax is written (or its writing failed) — the loading screen comes down. */
  "climax:ready": () => void;
  "encounter:ready": (enemies: EnemyStatBlock[]) => void;
  /** Enemy generation threw — the counterpart to encounter:generating that releases a client
   * waiting on encounter:ready. Without it a failed generation leaves the loading overlay (and the
   * input lockout behind it) up forever. */
  "encounter:failed": () => void;
  "token:moved": (pos: TokenPosition) => void;
  /** speedMultiplier is only present when reduced below 1 (Wardaway) — omitted means full/normal speed. */
  "combat:turn": (data: { actorId: string; actorName: string; speedMultiplier?: number; speedBonusFt?: number; buffs?: string[]; resync?: boolean; movementRemainingFt?: number }) => void;
  /** A boss finale (api/combat/finishHim.ts): `active` while it holds the fight; who it is asking now (null while the DM
   * judges or writes); the fatality meter (−1 … +1). */
  "combat:cinematic": (data: { active: boolean; promptedName: string | null; meter: number }) => void;
  "combat:initiative": (entry: TurnOrderEntry) => void;
  "combat:turn:order": (entries: TurnOrderEntry[]) => void;
  "combat:attack:result": (result: AttackResult) => void;
  "combat:attack:blocked": (data: { reason: string }) => void;
  /** Combat chat named a spell that needs more than a line can say (an area to place, a choice, several targets): open the
   * caster's own cast flow for it, as if clicked in the dock (socketHandlers/chat.ts runCombatCommands). */
  "combat:cast:prompt": (data: { spellName: string }) => void;
  "combat:spell:attack:result": (result: SpellAttackResult) => void;
  "combat:spell:save:result": (result: SpellSaveResult) => void;
  /** Full replacement list, broadcast to everyone (matches chat's own broad emit here) whenever applyCondition/clearCondition touches targetId — lets any client keep a live view of who has what without polling. */
  "character:condition:update": (data: { targetId: string; conditions: ActiveCondition[] }) => void;
  "combat:elevation:update": (data: { targetId: string; elevationFt: number }) => void;
  /** Sent to one player's own socket only — a mid-turn movement grant that isn't the Dash button (Zephyr Strike's "speed +30ft on that attack, hit or miss"). */
  "movement:granted": (data: { ft: number }) => void;
  "combat:condition:escape:result": (result: {
    targetId: string; targetName: string; name: Condition; skill: string;
    roll: number; bonus: number; total: number; dc: number; succeeded: boolean; breakdown?: RollBreakdown | undefined;
  }) => void;
  /** Sent to the investigator's own socket only — RAW's "you see through it" is knowledge specific to them, not public. */
  /** Homebrew Hunter's Echo: the moves Study can try on a creature (rules/enemySkill.ts), sent to the studier only. */
  "combat:study:moves": (payload: { targetId: string; targetName: string; moves: StudyOption[]; slots: number; known: EnemySkill[] }) => void;
  /** A Study succeeded with every slot full: replace a learned move (combat:study:keep) or let the new one go. */
  "combat:study:full": (payload: { skill: EnemySkill; known: EnemySkill[] }) => void;
  "combat:illusion:investigate:result": (result: {
    targetId: string; targetName: string;
    tags: { tagName: string; succeeded: boolean; roll: number; bonus: number; total: number; dc: number; breakdown?: RollBreakdown | undefined }[];
  }) => void;
  /** A self-buff (Searing/Thunderous Smite) is now armed on this token, waiting for its next weapon hit — starts its looping aura ring. */
  "combat:effect:aura:start": (data: { casterId: string; casterName: string; color: string; style?: 'fire' | undefined }) => void;
  /** The armed buff was spent on a hit, or expired unused at end of turn — stops its aura ring. */
  "combat:effect:aura:end": (data: { casterId: string; casterName: string }) => void;
  /** A one-shot burst on the target the instant an armed buff's weapon hit lands. */
  "combat:effect:impact": (data: { targetId: string; targetName: string; color: string; style?: 'fire' | undefined }) => void;
  "creature:update": (data: {
    id: string;
    currentHp: number;
    maxHp: number;
    effects: string[];
  }) => void;
  "combat:victory": (data: CombatVictory) => void;
  "combat:player:damage": (data: {
    characterId: string;
    characterName: string;
    damage: number;
    currentHp: number;
    maxHp: number;
    tempHp: number;
  }) => void;
  /** Fired by grantTempHpToPlayer — set semantics, not additive (see setTempHp). */
  "combat:player:tempHp": (data: {
    characterId: string;
    characterName: string;
    tempHp: number;
  }) => void;
  /** Fired by applyHealingToPlayer — spell/effect healing (Cure Wounds, Healing Word, ...). */
  "combat:player:heal": (data: {
    characterId: string;
    characterName: string;
    healAmount: number;
    currentHp: number;
    maxHp: number;
    sourceName: string;
  }) => void;
  /** Fired by applyDamageToPlayer/applyDamageToCreature — the one signal every damage source
   * (weapon hit, spell hit, spell-save damage, recurring ticks) sends for client-side visual
   * feedback (float + flash), instead of each caller having to remember to draw its own. */
  "combat:damage:dealt": (data: {
    targetId: string;
    targetName: string;
    damage: number;
    isCrit: boolean;
    /** Drives the on-token element hit effect (Fire → a flare). Absent when the source has no type. */
    damageType?: string | undefined;
    /** The dealer's token key (players by name, the rest by id), when there is one — the client holds the flash/number until that token stops moving, so it lands with the swing. */
    sourceKey?: string | undefined;
  }) => void;
  /** A Grapple or Shove attempt (Unarmed Strike) after its save — token keys, so the client plays the lunge (Shove) or the grab-and-pull pose (Grapple, held while the target stays Grappled). */
  "combat:unarmed": (data: { attackerKey: string; targetKey: string; mode: "grapple" | "shovePush"; landed: boolean }) => void;
  /** A spell with `combat.vfx` was cast (its cost paid) — the cast's visual. Once per cast, before its results; positions are grid cells, origin/aim only when the cast was aimed (areas). */
  "combat:spell:vfx": (data: SpellVfxPayload) => void;
  /** The acting player's remaining action economy, pushed on refill and after every spend. */
  "combat:player:resources": (data: {
    characterId: string;
    actionsRemaining: number;
    bonusActionsRemaining: number;
    reactionsRemaining: number;
    activeEffects?: string[];
    /** A Cleave swing on offer: the creature the hit landed on. */
    cleaveFrom?: string | undefined;
    /** Nick's free off-hand swing already taken this turn. */
    nickUsed?: boolean;
    /** Flurry of Blows' Unarmed Strikes still to make this turn. */
    flurryLeft?: number;
    /** Attacks left in the Attack action already taken (Extra Attack). */
    attacksLeft?: number;
    /** Fleet Step: a free Step of the Wind is on offer. */
    fleetStepReady?: boolean;
  }) => void;
  "combat:player:slots": (data: {
    characterId: string;
    spellSlotsUsed: number[];
    pactSlotsUsed: number;
  }) => void;
  /** Pushed after any AbilityDef spend (combat:ability:use) — mirrors combat:player:slots but for the generic resource pool (Rage charges, Second Wind, ...) instead of spell slots. */
  "combat:player:featureResources": (data: {
    characterId: string;
    resourceUses: Record<string, number>;
  }) => void;
  /** This player's Heroic Inspiration became ready (Resolve full) or was spent — sent to their own socket only. The meter itself is never sent. */
  "character:inspiration:update": (data: { heroicInspiration: boolean }) => void;
  /** The spells holding a character's AC right now (api combat/acEffects.ts) — for the sheet's AC (calcACBreakdown). */
  "character:acEffects": (data: { characterId: string; effects: SpellAcEffect[] }) => void;
  "consumable:heal:result": (data: {
    characterId: string;
    characterName: string;
    healAmount: number;
    currentHp: number;
    maxHp: number;
  }) => void;
  "combat:death:save": (data: {
    characterName: string;
    roll: number;
    /** Absent on a no-roll outcome (Spare the Dying, a hit while down). */
    breakdown?: RollBreakdown | undefined;
    isNatural20: boolean;
    isNatural1: boolean;
    success: boolean;
    successes: number;
    failures: number;
    stable: boolean;
    dead: boolean;
  }) => void;
  /** Fired by startConcentrating/breakConcentration — spellName is null when concentration ends. */
  "combat:concentration": (data: {
    targetId: string;
    targetName: string;
    spellName: string | null;
  }) => void;
  /**
   * A concentration-sustained curse (Hunter's Mark, Hex) target-locking or releasing one
   * creature — drives the "marked" token icon. `active: false` fires from the same
   * breakConcentration teardown that clears the caster's Concentrating condition, so a redirect
   * (recasting on a new target) always clears the old icon before the new one is offered.
   */
  "combat:mark": (data: {
    casterId: string;
    targetId: string;
    targetName: string;
    spellName: string;
    active: boolean;
  }) => void;
  /** Cursed Blood's werewolf form taken or dropped — drives the "werewolf" token icon. */
  "combat:werewolf": (data: { targetId: string; targetName: string; active: boolean; /** The curse is playing this turn — the HUD locks the player out. */ feral?: boolean }) => void;
  /** Rage activating/ending on a creature — drives the "raging" token icon. */
  "combat:raging": (data: {
    targetId: string;
    targetName: string;
    active: boolean;
  }) => void;
  /** A creature or player gaining or losing the Invisible condition — the client stops drawing it (and draws your own token faint, with an icon). Replayed on join for whoever is already invisible. */
  "combat:invisible": (data: {
    targetId: string;
    targetName: string;
    active: boolean;
  }) => void;
  "combat:defeat": () => void;
  "combat:player:dead": (data: {
    characterId: string;
    characterName: string;
    /** Fell in a split group's wipe — no revive, the player is sent back to the lobby. */
    permanent?: boolean;
  }) => void;
  /**
   * Sent to a single player mid-attack-resolution, offering a reaction that would change the
   * outcome (Shield). The attack is NOT broadcast until this resolves or times out, so the
   * client never sees a hit that later becomes a miss.
   */
  "combat:reaction:offer": (data: ReactionOffer) => void;
  /** Withdraws a pending offer — it timed out, or the window closed for another reason. */
  "combat:reaction:close": (data: { requestId: string }) => void;
  /**
   * Origin feat Alert — initiative is in, round 1 is held while every Alert player in pendingNames
   * decides whether to swap. roster: the fight's connected players and their current Initiative.
   */
  "combat:alert:pause": (data: AlertPause) => void;
  /** An Alert player's live, unconfirmed pick — so every Alert player sees what the others are eyeing. */
  "combat:alert:preview": (data: { characterId: string; targetId: string | null }) => void;
  /** One Alert player confirmed/cancelled/timed out — who is still deciding. Swapped numbers arrive via combat:initiative. */
  "combat:alert:resolved": (data: { pendingNames: string[] }) => void;
  "combat:alert:pause:end": () => void;
  "combat:log": (data: { text: string; timestamp: number }) => void;
  /** A d20 roll with no card of its own (concentration, Sanctuary, trap and end-of-effect saves, escape checks) — the Combat Log's generic roll entry. */
  "combat:roll": (data: CombatRollEvent) => void;
  "players:characters": (map: Record<string, string>) => void;
  /** Names of this session's dead party members (dead or permadead, not yet buried) — sent on join. */
  "party:dead": (names: string[]) => void;
  /** A dead party member was brought back (Revivify). */
  "party:revived": (data: { characterName: string }) => void;
  /** This character can't play any more (permadead) — back to the lobby. */
  "session:kicked": () => void;
  "character:inventory:add": (items: unknown[]) => void;
  "character:inventory:remove": (data: {
    itemId: string;
    quantity: number;
  }) => void;
  /** Whole-inventory snapshot, private to the owner — for changes inside containers (a spell's consumed material, a drag between containers) that the flat add/remove events can't express. */
  "character:inventory:set": (data: { characterId: string; inventory: Item[]; /** Names picked up that stacked onto items already held — toasted like an inventory:add. */ received?: string[] }) => void;
  /** A summon upserted Character.familiars (Find Familiar modal). */
  "character:familiars:update": (data: { characterId: string; familiars: StoredFamiliar[] }) => void;
  /** Pact of the Blade's bond moved (combat:pact:bond) — see Character.pactWeapon. */
  "character:pactWeapon:update": (data: { characterId: string; pactWeapon: NonNullable<Character["pactWeapon"]> }) => void;
  "character:equipment:update": (data: {
    characterId: string;
    slot: "head" | "body" | "gloves" | "boots" | "mainHand" | "offHand" | "shieldArm";
    itemId: string | null;
  }) => void;
  "character:tactics:update": (data: { characterId: string; tactics: Manoeuvre[]; aiControlled: boolean }) => void;
  /** Broadcast to the whole room (unlike tactics:update above, which is private to the owner) so every client's party roster can show the AI pip / offline styling live. */
  "character:aiControlled:update": (data: { characterId: string; aiControlled: boolean }) => void;
  "character:currency:update": (data: { characterId: string; denom: CurrencyDenomination; amount: number }) => void;
  /** The shop overlay: opened by the classifier's `shop` command (api shops/), refreshed after every trade or haggle, shut when the group leaves. */
  "shop:open": (view: ShopView) => void;
  "shop:update": (view: ShopView) => void;
  "shop:close": () => void;
  /** The missive board overlay, for the one who read the board (api actions.ts, a `read` of the board) — sent again,
   * without it, after they take a notice. */
  "board:open": (view: BoardView) => void;
  /** The board is being stocked (the Playing VDM is writing its notices): the overlay shows a loading screen until board:open (or board:close if it failed). */
  "board:loading": () => void;
  "board:close": () => void;
  /** xp (on kill) or scores (on endCombat) just landed on this character's record — client refetches. */
  "character:reward:update": (data: { characterId: string }) => void;
  "dungeon:generating": () => void;
  /** Dungeon generation threw — the counterpart to dungeon:generating that releases a client
   * waiting on dungeon:loaded, which otherwise never arrives and leaves the party staring at a
   * loading screen with their inputs disabled. */
  "dungeon:failed": () => void;
  "dungeon:loaded": (dungeon: Dungeon) => void;
  "dungeon:cleared": () => void;
  /** The quest log (api quests/questLog.ts): the visible quests and the questlines they belong to — never a
   * questline's goals. `newQuests` is set only when this update added brand-new quests (not reopens/log entries/
   * resolves) — the client toasts off it. */
  "quest:update": (data: QuestLogUpdate) => void;
  /** A dungeon crawl's story is over — every thread resolved (by play, or "Party abandoned mission" when the last group
   * walked out). Never sent for a campaign. `threads` is each strand of the story with how it ended. `failed`: the whole
   * party fell instead — no epilogue follows. */
  "game:complete": (data: Omit<StoryEnding, "epilogue" | "endedAt">) => void;
  /** That ending's epilogue, streamed as it's written: a `token` at a time, then `done`. */
  "game:epilogue": (data: { token?: string; done?: true }) => void;
  /** This group left a dungeon crawl without winning ([[DUNGEON_EXIT]]) — the client leaves exactly as the menu's Leave does. */
  "game:left": () => void;
  /** `calendar` rides only the join-time update — the date is derived from it and the clock. */
  "clock:update": (data: { worldTimeSecs: number; calendar?: CalendarStart }) => void;
  "rest:result": (payload: RestResultBroadcast) => void;
  /** The open rest poll's food pot, after anyone changes what they put in. */
  "rest:food": (pot: RestFoodPot) => void;
  /** Answer to rest:choices:submit — refused with why (the overlay stays open), or applied. */
  "rest:choices:result": (data: { ok: true } | { ok: false; error: string }) => void;
  /** A party member opened (waiting: true) or closed the after-rest overlay — the party HUD's waiting icon. */
  "rest:choices:waiting": (data: { characterName: string; waiting: boolean }) => void;
  /** Downtime (api downtime.ts): the day opens with the hours to split until 22:00, refuses a split, or closes for everyone. */
  "downtime:open": (data: { hours: number; untilSecs: number }) => void;
  "downtime:refused": (data: { error: string }) => void;
  "downtime:close": () => void;
  /** Whether Day can be picked now (null) or why not. */
  "downtime:status": (data: { blocked: string | null }) => void;
  /** A party poll opened (api/src/polls.ts) — the rest vote is one (`kind: "rest"`). */
  "poll:open": (poll: Poll) => void;
  /** Someone answered or retracted, or who's online changed. */
  "poll:update": (poll: Poll) => void;
  "poll:closed": (closed: PollClosed) => void;
  /** A player trade (api trades.ts) opened or changed — sent to its two sides only. */
  "trade:update": (view: TradeView) => void;
  "trade:closed": (closed: { id: string }) => void;
  /** An ally joined or left the party (api storageWorld savePartyAllies) — read /allies again. */
  "party:allies:changed": () => void;
  "goals:update": (data: { characterId: string; goals: Goal[] }) => void;
  /** Answer to character:levelUp — refused with why, or applied with the HP the server rolled. */
  "character:levelUp:result": (data: { ok: true; hpGain: number; hpDie: number } | { ok: false; error: string }) => void;
  /** Full replacement, broadcast to the whole campaign on any track change. */
  "groups:update": (groups: PartyGroups) => void;
  "npc:conversation": (conversation: NpcConversation) => void;
}

export interface ClientToServerEvents {
  /** The GM's seat only (co-GM games): a line to the whole table as the Game Master. */
  "gm:say": (payload: { text: string }) => void;
  /** The GM's seat only: hand the table to the VDM (true) or take it back (false). */
  "gm:tag": (payload: { vdmTagged: boolean }) => void;
  /** The GM's seat only: switch one AI section on or off, its areas left as they are. */
  "gm:ai": (payload: { group: AiGroup; on: boolean }) => void;
  /** The GM's seat only: switch one area inside a section on or off. */
  "gm:ai:area": (payload: { area: AiArea; on: boolean }) => void;
  /** The GM's seat only: start a fight with these creatures, for every connected player not already fighting. */
  "gm:fight:start": (payload: { picks: GmFightPick[]; /** A library arena (chunk 2b); omitted: a fresh battle room. */ arenaId?: string }) => void;
  /** The GM's seat only: end the GM's fight. */
  "gm:fight:end": (payload: { how: GmFightEnd }) => void;
  /** The GM's seat only, on that creature's turn: walk it to a cell, within its speed. */
  "gm:creature:move": (payload: { id: string; gx: number; gy: number }) => void;
  /** The GM's seat only, on that creature's turn: one swing of its Attack (attacks[attack]) at a target. */
  "gm:creature:attack": (payload: { id: string; attack: number; targetId: string }) => void;
  /** The GM's seat only, on that creature's turn: one of its special actions (actions[].id) at a target. */
  "gm:creature:action": (payload: { id: string; actionId: string; targetId: string }) => void;
  /** The GM's seat only, on that creature's turn: let the engine's tactics play the rest of it. */
  "gm:creature:auto": (payload: { id: string }) => void;
  /** The GM's seat only: end the creature turn the GM is running. */
  "gm:turn:end": () => void;
  /** The GM's seat only: give these characters XP. */
  "gm:xp": (payload: { characterIds: string[]; amount: number }) => void;
  /** The GM's seat only: ask a player for a check (a skill, or an ability for a save). The GM says how it went. */
  "gm:check": (payload: { player: string; skill: string; type: "check" | "save" }) => void;
  /** The GM's seat only: hand a player an item (by name) and/or coins of any denomination. */
  "gm:give": (payload: { player: string; item?: string; magicItemId?: string; coins?: Coins }) => void;
  /** The GM's seat only: change an arena — the live map with this id, else the library arena (docs/CO-GM.md). */
  "gm:arena:edit": (payload: { mapId: string; ops: ArenaOp[] }) => void;
  "gm:world:get": () => void;
  "gm:world:edit": (payload: { ops: WorldOp[] }) => void;
  "gm:party:move": (payload: { track: GroupColor; to: GmPartyTo }) => void;
  "gm:town:get": (payload: { slug: string }) => void;
  "gm:town:edit": (payload: { slug: string; ops: TownOp[] }) => void;
  /** Undoes the town's last edit (Ctrl+Z in the town editor). */
  "gm:town:undo": (payload: { slug: string }) => void;
  /** An NPC placed in building `at` of the town (their Found at, its place — made for a plain house), or taken out. */
  "gm:town:resident": (payload: { slug: string; at: number; npc: string; here: boolean }) => void;
  /** Puts a group in a scene (chunk 4c), or takes it off the scene it's in (null). */
  "gm:scene:table": (payload: { sceneId: string | null; track: GroupColor }) => void;
  /** Links a scene to a place on the world map, or unlinks it (null). */
  "gm:scene:link": (payload: { place: string; sceneId: string | null }) => void;
  /** A player takes their group into the scene of the place it's at. */
  "scene:enter": (payload: { sceneId: string }) => void;
  /** The GM's seat only: a new, empty library arena, sent back as `gm:arena`. */
  "gm:arena:new": (payload: { name: string; width: number; height: number }) => void;
  /** The GM's seat only: open a library arena in the editor (`gm:arena`). */
  "gm:arena:open": (payload: { arenaId: string }) => void;
  /** The GM's seat only: save a map (live or library) into the library as a new arena. */
  "gm:arena:save": (payload: { mapId: string; name?: string }) => void;
  "gm:arena:delete": (payload: { arenaId: string }) => void;
  /** The GM's seat only, AI helpers (Scenes area): a new library arena from a description, sent back as `gm:arena`. */
  "gm:arena:ai:build": (payload: { brief: string; width: number; height: number }) => void;
  /** The GM's seat only, AI helpers (Scenes area): furnish a map (live or library) from a description. */
  "gm:arena:ai:dress": (payload: { mapId: string; brief: string }) => void;
  /** The GM's seat only, AI helpers (Images switch): draw a new prop into the game's setting, sent back as `gm:prop`. */
  "gm:arena:ai:prop": (payload: { noun: string; description: string; category: string; width: number; height: number }) => void;
  /** The GM's seat only, a boss in the fight (chunk 2c): fire its next setback now, whatever its HP. */
  "gm:boss:setback": (payload: { id: string }) => void;
  /** The GM's seat only (chunk 3): who knows a codex entry, by character name. The list replaces the old one. */
  "gm:codex:reveal": (payload: { key: string; players: string[] }) => void;
  /** A player asks for their codex: `codex:entries` comes back. */
  "codex:get": () => void;
  /** The GM's seat only, on a boss's turn: ready one of its set pieces (it lands at the start of its next turn). */
  "gm:creature:setpiece": (payload: { id: string; name: string }) => void;
  /** The GM's seat only: a legendary action for after the current turn, instead of the one the engine would pick. */
  "gm:creature:legendary": (payload: { id: string; option: LegendaryOption; targetId?: string }) => void;
  "roll:check": (payload: {
    campaignId: string;
    characterId: string;
    stat: string;
    skill?: string;
    /** Origin feat Lucky — spend a Luck Point for Advantage on this roll. */
    useLuckPoint?: boolean;
  }) => void;
  "roll:save": (payload: {
    campaignId: string;
    characterId: string;
    stat: string;
    /** Origin feat Lucky — spend a Luck Point for Advantage on this roll. */
    useLuckPoint?: boolean;
  }) => void;
  "spell:cast:exploration": (payload: {
    campaignId: string;
    characterId: string;
    spellName: string;
  }) => void;
  "chat:message": (payload: { text: string; senderName: string }) => void;
  /** Adventure Log input activity — re-sent as a heartbeat while typing, false on send/clear. */
  "chat:typing": (typing: boolean) => void;
  /** Adventure Log "Continue": nobody speaks — the scene plays on one beat through the people around the party. */
  "chat:continue": () => void;
  /** This player's pointer on the map they're viewing; null when it leaves the map. */
  "cursor:move": (cursor: CursorPos | null) => void;
  /** A long-press ping at a spot on the map this player is viewing. */
  "cursor:ping": (ping: CursorPos) => void;
  "note:add": (payload: { text: string; authorName: string; pinnedBy?: string; locationSlug?: string; hex?: Hex }) => void;
  /** Creates a reminder (no id) or updates the player's own one with that id. */
  "reminder:save": (reminder: Omit<Reminder, "id"> & { id?: string }) => void;
  "reminder:delete": (payload: { id: string }) => void;
  /** Asks for this player's reminders (answered with reminder:list). */
  "reminder:get": () => void;
  /** Asks for the learned story events (answered with calendar:events) — each time the calendar opens. */
  "calendar:events:get": () => void;
  "token:move": (pos: TokenPosition) => void;
  /** Walk my own token to a cell of my group's town grid (shared townGrid.ts). */
  "town:move": (cell: { gx: number; gy: number }) => void;
  /** Toggles a door open/closed — a no-op server-side if it's locked or the requester isn't within 5ft of it. See toggleDoor. */
  "door:toggle": (payload: { campaignId: string; doorId: string; characterName: string }) => void;
  /** Warps the requester to the paired stairs entity's coordinates — a no-op server-side if the requester isn't within 5ft of it. See useStairs. */
  "stairs:use": (payload: { campaignId: string; stairsId: string; characterName: string }) => void;
  "combat:turn:end": () => void;
  /** Removes a familiar from Character.familiars by name (the Find Familiar modal's stored list). Doesn't dismiss a summoned one. */
  "character:familiar:delete": (payload: { characterId: string; name: string }) => void;
  /** Pact of the Blade (Bonus Action in combat): conjure a catalog weapon (`weaponId`, PACT_WEAPON_CHOICES) or bond a magic one already carried (`itemId`), optionally swapping its damage type (PACT_WEAPON_DAMAGE_TYPES). */
  "combat:pact:bond": (payload: { characterId: string; weaponId?: string; itemId?: string; damageType?: string }) => void;
  /** Pact of the Chain: the Warlock forgoes their attack so their familiar attacks `targetId` with its Reaction (EnemyStatBlock.reactionAttack). */
  "combat:familiar:attack": (payload: { attackerId: string; targetId: string }) => void;
  /** The hover's hit chance on a creature for the attack being aimed (api previewPlayerAttack); null when it isn't an attack roll. */
  "combat:attack:preview": (payload: AttackPreviewRequest, ack: (preview: AttackPreview | null) => void) => void;
  "combat:attack": (payload: {
    attackerId: string;
    attackerName: string;
    targetId: string;
    weapon: Weapon;
    // Present when bundling a one-shot self-buff smite spell (e.g. Divine Smite) into this
    // same attack — cast (bonus action) and attack (action) resolved together, one hit.
    bonusSpell?: Spell;
    /** The damage type picked for the bundled spell's swing (True Strike: Radiant or the weapon's own). */
    bonusSpellDamageType?: string;
    /** The slot level the bundled spell is cast at (Divine Smite's upcast); spent when the swing hits. Omitted = the spell's own level. */
    bonusSpellSlotLevel?: number;
    /** Origin feat Lucky — spend a Luck Point for Advantage on this roll. */
    useLuckPoint?: boolean;
    /** Unarmed Strike only — Grapple/Shove instead of damage (2024 PHB). */
    unarmedMode?: UnarmedMode;
    /** Weapon Mastery's free Cleave swing at this second creature (resolveCleave). */
    cleave?: boolean;
    flurry?: boolean;
  }) => void;
  /** The grappler lets go of a creature they're holding (free, no action). */
  "combat:grapple:release": (payload: { grapplerId: string; targetId: string }) => void;
  "combat:spell:attack": (payload: {
    casterId: string;
    casterName: string;
    /** A Sorcerer's Metamagic option shaping this cast. */
    metamagic?: string[];
    /** One entry per attack roll — blasts (Spellfire Flare) or the
     * plain single-target case (most attack spells) all go through the same array. */
    targetIds: string[];
    spell: Spell;
    slotLevel: number;
    /** Caster's pick when the spell's onHit damage declares damageTypeOptions (Chromatic Orb). Chaos Bolt derives its type from the roll instead, see rollChainableDamage. */
    chosenDamageType?: string;
    /** Read off this Spell Scroll in the caster's inventory instead of a slot (api combat/runtime/scrolls.ts). */
    scrollId?: string;
    /** A magic item's power or spell, by its part (api combat/runtime/magicItems.ts) — paid by its charges. */
    itemCast?: { itemId: string; part: number };
  }) => void;
  "combat:spell:cast": (payload: {
    casterId: string;
    casterName: string;
    /** A Sorcerer's Metamagic option shaping this cast. */
    metamagic?: string[];
    spell: Spell;
    slotLevel: number;
    targetIds: string[];
    chosenDamageType?: string;
    /** Caster's pick when the spell declares commandOptions (Command's Approach/Drop/Flee/Grovel/Halt), or a free-text one-word entry. */
    chosenCommand?: string;
    /** Caster's pick when the spell declares skillOptions (Guidance's chosen skill). */
    chosenSkill?: string;
    /** Caster's pick when the spell declares abilityOptions (Hex's chosen ability). */
    chosenAbility?: AbilityKey;
    /** Caster's pick when the spell declares modeOptions (Mold Earth's terrain, Control Flames' extinguish). */
    chosenMode?: string;
    /** Find Familiar's modal pick: its name, appearance, and form (a PACT_FAMILIAR_FORMS key for Pact of the Chain, else unset). Saved to Character.familiars. */
    chosenFamiliar?: StoredFamiliar;
    /** placesTrap spells only — the grid cell the caster targeted. */
    originGx?: number;
    originGy?: number;
    /** Area spells: where the template is aimed (a cone/line/cube points from the origin toward it) — lets the server work out which props the area reaches. */
    aimGx?: number;
    aimGy?: number;
    /** Cast as a Ritual (out of a fight only): no spell slot, the casting time plus 10 minutes. */
    /** The plan an omen spell asks about (Augury). */
    question?: string;
    ritual?: boolean;
    /** Read off this Spell Scroll in the caster's inventory instead of a slot (api combat/runtime/scrolls.ts). */
    scrollId?: string;
    /** A magic item's power or spell, by its part (api combat/runtime/magicItems.ts) — paid by its charges. */
    itemCast?: { itemId: string; part: number };
  }) => void;
  /** Generic "use ability" action (AbilityDef, abilities.ts) — Rage, Second Wind, Bardic Inspiration, ... — the counterpart to combat:attack/combat:spell:cast for class features that are neither. */
  /** Druid Wild Shape out of a fight: into a known form, or back (form null). In a fight it is combat:ability:use. */
  "character:wildShape": (payload: { characterId: string; form: string | null }) => void;
  /** A character made before languages existed picks its two Standard languages, once. */
  "character:languages:set": (payload: { characterId: string; languages: string[] }) => void;
  /** Warlock Magical Cunning: the 1-minute rite, out of a fight. */
  "character:magicalCunning": (payload: { characterId: string }) => void;
  /** A feature used out of a fight from the sheet's Skills tab (AbilityDef.outOfCombat). targetId: the party member's character id. */
  "character:ability:use": (payload: { characterId: string; abilityKey: string; targetId?: string; chosenItem?: string; chosenAmount?: number; cureCondition?: Condition }) => void;
  "combat:ability:use": (payload: {
    casterId: string;
    casterName: string;
    abilityKey: string;
    /** Required when the AbilityDef's target is 'ally' (Bardic Inspiration) — who onUse/hooks apply to. Ignored for 'self' abilities. */
    targetId?: string;
  }) => void;
  "character:equipment:update": (payload: {
    characterId: string;
    slot: "head" | "body" | "gloves" | "boots" | "mainHand" | "offHand" | "shieldArm";
    itemId: string | null;
  }) => void;
  /** targetName: a healing item given to a party member within 5 ft instead of drunk (resolvePlayerItemUse). */
  "consumable:used": (payload: { characterId: string; itemId: string; targetName?: string }) => void;
  /** A poison put on a weapon or ammunition (api inventory.ts coatWith). */
  "potion:coat": (payload: { characterId: string; poisonId: string; targetId: string }) => void;
  /** A Wizard starts copying a Spell Scroll into their spellbook (rules/spellScrolls.ts): pays, uses up the scroll, adds a study project. */
  "scroll:learn": (payload: { characterId: string; itemId: string }) => void;
  /** Crafting (rules/crafting.ts): take up a recipe as a project, drop one, or buy its supplies in the open shop. */
  "craft:prepare": (payload: { characterId: string; recipeId?: string; spell?: string; design?: unknown }) => void;
  "craft:cancel": (payload: { characterId: string; projectId: string }) => void;
  "craft:supplies": (payload: { characterId: string; projectId: string }) => void;
  "downtime:submit": (payload: { plan: Record<string, number> }) => void;
  /** Attune to a magic item, or end it (rules/magicItemPoints.ts). */
  "item:attune": (payload: { characterId: string; itemId: string; attune: boolean }) => void;
  /** Use a magic item's part out of a fight, or a narrative one anywhere: the DM plays it (api socketHandlers/inventory.ts). */
  "item:use": (payload: { characterId: string; itemId: string; part: number }) => void;
  /** The shop overlay's Commission tab (api shops/trade.ts): order something made, and collect it when ready. */
  "shop:commission": (payload: { characterId: string; recipeId: string }) => void;
  "shop:collect": (payload: { characterId: string; orderId: string }) => void;
  "downtime:check": () => void;
  /** Drag an item into a container (`toContainerId`) or back out to the top-level inventory (null). */
  "character:inventory:move": (payload: { characterId: string; itemId: string; toContainerId: string | null }) => void;
  /** Rename one of your weapons (its detail page) — 1..ITEM_NAME_MAX characters; the owner gets the inventory back. */
  "character:item:rename": (payload: { characterId: string; itemId: string; name: string }) => void;
  /** Set a rune into a weapon or take one out (shared/types/runes.ts); refusals come back as a chat notice. */
  "character:rune": (payload: { characterId: string } & RuneRequest) => void;
  /** Carry out a trade at the open shop — goes through when it's fair to the shopkeeper or is their counter-offer. */
  "shop:trade": (payload: { characterId: string; proposal: ShopProposal }) => void;
  /** The missive board overlay's Take: that notice comes down and becomes the reader's group's quest (api socketHandlers/missives.ts). */
  "board:take": (payload: { characterId: string; poster: string }) => void;
  /** The board's icon on the town map, clicked — opens the board, only from inside its place. */
  "board:read": (payload: { characterId: string }) => void;
  /** Put a trade the shopkeeper loses on to them, on a Charisma check (shopValue.ts haggleDc). */
  "shop:haggle": (payload: { characterId: string; proposal: ShopProposal; skill: HaggleSkill }) => void;
  "character:tactics:update": (payload: { characterId: string; tactics: Manoeuvre[]; aiControlled: boolean }) => void;
  "combat:reaction:respond": (payload: {
    requestId: string;
    /** Which option's spellName was picked, or null to decline/take the hit. */
    spellName: string | null;
  }) => void;
  /** Origin feat Alert pause — live preview of the pick (no game effect), relayed to the fight as combat:alert:preview. */
  "combat:alert:select": (payload: { campaignId: string; characterId: string; targetId: string | null }) => void;
  /** Origin feat Alert pause — Confirm (targetId set: swap) or Cancel/empty Confirm (null: no change). */
  "combat:alert:resolve": (payload: { campaignId: string; characterId: string; targetId: string | null }) => void;
  /** Origin feat Healer — Utilize action, expend a Healer's Kit use to tend an ally within 5ft. */
  "combat:healerKit:use": (payload: { casterId: string; casterName: string; targetId: string }) => void;
  /** Spend an action to shake a creature within 5 feet out of a spell that allows it (Sleep). */
  "combat:condition:wake": (payload: { actorId: string; targetId: string }) => void;
  /** Player-initiated escape attempt against a recurringDamage hook's escapeSkillCheck (Ensnaring Strike/Entangle's Restrained) — spends the actor's action. */
  "combat:condition:escape": (payload: { targetId: string; name: Condition }) => void;
  /** The same check made for someone else — "a creature within reach of it" (Ensnaring Strike). The actor spends their own action; refused unless the hold lets helpers try and they are within 5 ft. */
  "combat:condition:free": (payload: { actorId: string; targetId: string; name: Condition }) => void;
  /** Stand up from Prone (2024: costs half Speed — the client spends that movement; the server ends the condition). */
  "combat:stand": (payload: { targetId: string }) => void;
  /** Sets a token's height off the ground — dropping it 10+ft triggers fall damage (see applyElevationChange, runtime.ts), gated by any 'Falling'-named damageResistance hook (Feather Fall). */
  "combat:elevation:set": (payload: { targetId: string; elevationFt: number }) => void;
  /** Rolls investigatorId's Investigation against every illusionTag targetId carries (Disguise Self) — result comes back privately via combat:illusion:investigate:result, not broadcast. */
  "combat:illusion:investigate": (payload: { targetId: string; investigatorId: string }) => void;
  /** Hunter's Echo: list what Study can learn from targetId (answered by combat:study:moves). */
  "combat:study:open": (payload: { targetId: string }) => void;
  /** Hunter's Echo: the Study action on targetId to learn moveId — spends the Action and rolls. */
  "combat:study:learn": (payload: { targetId: string; moveId: string }) => void;
  /** Hunter's Echo, after combat:study:full: replaceId gives way to the new move, null lets it go. */
  "combat:study:keep": (payload: { replaceId: string | null }) => void;
  /** Moves the caster's own placed illusion (Silent Image) so it is centred on (gx, gy) — a Magic action, within the spell's movesIllusion range of the caster. */
  "combat:illusion:move": (payload: { illusionId: string; gx: number; gy: number }) => void;
  /** Roll your own rolling hazard (Flaming Sphere) with a Bonus Action — api combat/runtime/rollingHazard.ts. */
  "combat:hazard:move": (payload: { hazardId: string; gx: number; gy: number }) => void;
  /** Marks actorId's movement as not provoking Opportunity Attacks for the rest of this turn (Participant.disengaging, cleared on their next refillResources). */
  "combat:disengage": (payload: { actorId: string }) => void;
  "combat:movement:sync": (ft: number) => void;
  "combat:standardAction:used": (payload: { actorId: string; key: string; effect?: string }) => void;
  /** Use a HUD action a spell unlocked (Jump): the server checks the hook is active and, for a once-per-turn one, that it has not been used this turn, then grants its movement. */
  "combat:unlock:use": (payload: { actorId: string; action: string }) => void;
  /** A shield's own action (api combat/runtime/shields.ts): Block, plant it for Cover in the adjacent cell `at`, or pick it up. */
  "combat:shield": (payload: { actorId: string; use: "block" | "plant" | "pickUp"; at?: { gx: number; gy: number } }) => void;
  /** Asks the party to rest: opens the rest poll, unless one is already open. */
  "rest:open": () => void;
  /** What the socket's character puts in the open rest poll's food pot — replaces their last pick. No picks: just resend the pot. */
  "rest:food": (payload: { picks?: ShopPick[] }) => void;
  /** The after-rest overlay's answer for the socket's own character (rules/restChoices.ts). An empty answer is Cancel: keep everything. Either way pendingRestChoices clears. */
  "rest:choices:submit": (payload: { answer: Record<string, (string | null)[] | number[]> }) => void;
  /** Answer a poll as the socket's own character. `payload` is the kind's form (a rest vote's RestChoice). */
  "poll:vote": (payload: { pollId: string; option: string; payload?: unknown }) => void;
  /** Take your answer back while the poll is still open. */
  "poll:retract": (payload: { pollId: string }) => void;
  /** Player trades — always as the socket's own character. Open asks `withId`, starting with `itemId` on the table when opened from an item. */
  "trade:open": (payload: { withId: string; itemId?: string }) => void;
  "trade:offer": (payload: { tradeId: string; offer: TradeOffer }) => void;
  /** What you ask the other side for — shown to them, never put on their side. */
  "trade:request": (payload: { tradeId: string; request: TradeOffer }) => void;
  "trade:accept": (payload: { tradeId: string }) => void;
  "trade:decline": (payload: { tradeId: string }) => void;
  /** Explicit save, not live-as-you-type — nothing reaches goals.json until this fires. Omit `id` (or pass one this character doesn't already own) to create a new goal; a matching id updates it in place. */
  "goal:save": (payload: { characterId: string; id?: string; tier: GoalTier; description: string }) => void;
  "goal:delete": (payload: { characterId: string; id: string }) => void;
  /** The quest log's backup when the narrator missed a quest's end: an open quest marked done, paying nothing (quests/progress.ts resolveByHand). */
  "quest:resolve": (payload: { questId: string }) => void;
  /** Requests this character's goals via `goals:update` — the character sheet's Goals tab fetches on open rather than caching from join, since goals can change (session-end review) while the sheet is closed. */
  "goals:fetch": (payload: { characterId: string }) => void;
  /** Take one level in `className` with the level-up screen's picks (shared levelUpSections ids). The server validates and applies it, and rolls the HP. */
  "character:levelUp": (payload: { className: string; picks: Record<string, string[]> }) => void;
  /** Moves the sender's own character onto `track` — no payload for whom, the server only ever moves the requester. Rejected mid-fight. */
  "groups:move": (payload: { track: GroupColor }) => void;
  /** Adds the next unused colour from GROUP_COLORS as a new, empty track. */
  "groups:track:add": () => void;
  /** Deletes an added (non-permanent) track — a no-op unless it's empty. */
  "groups:track:remove": (payload: { track: GroupColor }) => void;
  /** Show a route to the sender's group before travelling it; empty hexes withdraws it. */
  "map:route:preview": (payload: { hexes: Hex[] }) => void;
  /** Travel the sender's group along `hexes` (each adjacent to the last, starting beside the group's hex).
   * `forceEvent` (Dev Tools, honoured in development only): the first hex has a travel event. */
  "map:travel": (payload: { hexes: Hex[]; forceEvent?: boolean }) => void;
  /** Search the sender's group's own hex — costs what crossing it would. `forceEvent` as for map:travel. */
  "map:search": (payload?: { forceEvent?: boolean }) => void;
  /** Ask for a visible place's (or region's) panel; answered with map:location. */
  "map:location:get": (payload: { slug: string }) => void;
  /** A visible place's panel straight back to the asker (the World overlay) — leaves map:location's panel alone. */
  "map:place:get": (payload: { slug: string }, ack: (detail: LocationDetail | null) => void) => void;
  /** A visible settlement's saved town layout, as players see it — null when it isn't laid out yet (never lays one out). */
  "map:town:get": (payload: { slug: string }, ack: (town: PlayerTownMap | null) => void) => void;
  /** Put walking into the settlement the sender's group stands outside of to a party vote. */
  "map:town:enter": (payload: { slug: string }) => void;
  /** Put booking passage to another continent to a party vote (api voyage.ts). */
  "voyage:book": (payload: { to: string; mode: VoyageMode }) => void;
  /** The day's voyage event is played out — sail on. */
  "voyage:continue": () => void;
}

export interface SpellVfxPayload {
  casterId: string; casterName: string;
  shape: VfxShape; element: VfxElement;
  targetIds: string[];
  /** Where the effect starts when it isn't the caster: a leap's previous target (Chaos Bolt, Chromatic Orb). */
  fromId?: string | undefined;
  /** The area's centre for an origin:"point" area; for self areas the caster's token is the origin. */
  originGx?: number | undefined; originGy?: number | undefined;
  /** Where a cone/line points. */
  aimGx?: number | undefined; aimGy?: number | undefined;
  /** origin:"self" — the area starts at the caster (cones, emanations). */
  fromSelf: boolean;
  /** The area's size in feet (cone/line length, sphere radius, emanation reach) — absent for a single-target spell. */
  areaFt?: number | undefined;
}

/** The attack being aimed at `targetId`, for its hit chance — the weapon or spell as combat:attack / combat:spell:attack would send it. */
export type AttackPreviewRequest = { targetId: string } & (
  | { kind: "weapon"; weapon: Weapon; bonusSpell?: Spell | undefined }
  | { kind: "spell"; spell: Spell }
);

/** What the real roll would face right now: the to-hit bonus (dice at their average), the AC with every modifier and cover, per part too, and the d20 mode. */
export interface AttackPreview {
  targetId: string;
  bonus: number;
  ac: number;
  /** AC when aiming at each body part, by name. */
  parts: Record<string, number>;
  mode: RollBreakdown["mode"];
  cover: CoverDegree;
}
