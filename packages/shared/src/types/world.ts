import type { EnemyStatBlock } from "./combat.ts";
import type { PlotHookTag } from "./plotHooks.ts";
import type { CurrencyDenomination } from "./character.ts";
import type { QuestGoal } from "./questlines.ts";
import type { CalendarStart } from "../calendar.ts";
import type { TempUnit } from "../climate.ts";
import type { PuzzleDifficulty } from "./puzzles.ts";
import type { StoryboardMusic } from "./storyboard.ts";
import type { AiArea, AiGroup } from "./aiGroups.ts";

export interface WorldConcept {
  name: string;
  description: string;
}

/** Fixed sets, classified once from the campaign's tags at creation (see api
 * dungeon/genreTiles.ts's classifyCampaignGenre) and persisted. Purely a key for narrowing which
 * reusable tile art is offered (see GenreTileMap in dungeon.ts) — setting decides the material
 * palette, tone decides which variant of a material fits (clean vs bloodstained tile). */
export const GENRE_SETTINGS = ["fantasy", "modern", "scifi"] as const;
export type GenreSetting = (typeof GENRE_SETTINGS)[number];
export const GENRE_TONES = ["standard", "grim", "horror", "whimsical"] as const;
export type GenreTone = (typeof GENRE_TONES)[number];
export interface CampaignGenre {
  setting: GenreSetting;
  tone: GenreTone;
}
export const DEFAULT_CAMPAIGN_GENRE: CampaignGenre = { setting: "fantasy", tone: "standard" };

export const GENRE_SETTING_DESCRIPTIONS: Record<GenreSetting, string> = {
  fantasy: "pre-industrial — swords, magic, stone, timber.",
  modern: "industrial era to today, roughly 1800s onward — railways, gunpowder, iron, concrete. Includes westerns, Victorian, steampunk, dieselpunk, present day.",
  scifi: "future technology — spacecraft, advanced machines, other worlds.",
};

export const GENRE_TONE_DESCRIPTIONS: Record<GenreTone, string> = {
  standard: "the setting's natural look, no strong treatment — clean or lived-in, balanced colour. e.g. LOTR's Shire, Star Trek, a modern police station.",
  grim: "human-caused hardship — war, poverty, neglect, brutality. Mud, scorch, wear, desaturated greys and browns. Dark but nothing unnatural. e.g. The Witcher, Game of Thrones, Band of Brothers, Mad Max.",
  horror: "wrongness — supernatural, disease, the monstrous. Blood, rot, unnatural growth, sickly colour, deep shadow. e.g. Van Helsing, Resident Evil, Alien, Bloodborne.",
  whimsical: "storybook, heightened — saturated colour, soft or magical surfaces, cosy or playful. e.g. Fable, Studio Ghibli, Alice in Wonderland, Pixar.",
};

export interface Campaign {
  id: string;
  name: string;
  type: WorldMeta["type"];
  concept?: { name: string; description: string };
  tags?: string[];
  scenarioSynopsis?: string;
  /** Generated campaigns and dungeon crawls only. 'pending' (red) until it's playable — pass 1, or
   * the whole crawl; 'failed' (red) when that stopped on an error and waits for a retry; 'building'
   * (yellow, campaigns only) while the background world passes run; 'ready' (green) once it's all
   * done — until a session starts after that. Absent otherwise (the tile shows no dot). */
  worldStatus?: "pending" | "failed" | "building" | "ready";
  /** WorldMeta.mode: 'co-gm' when a human GM runs it. */
  mode?: WorldMeta["mode"];
  /** Generated as a small test world (AppConfig.devTestWorlds). */
  testWorld?: boolean;
  /** A dungeon crawl whose story has ended (ending.json): its lobby leads to the Hall of Fame, not back into play. */
  finished?: boolean;
  /** Has generated cover art (WorldMeta.cover), served at GET /api/campaigns/:id/cover. */
  hasCover?: true;
}

/** Which of the 5 placeholder cover gradients a game without cover art gets — stable per campaign
 * id, so a card keeps its colour. Used by the client home page and web My Games. */
export function coverGradientIndex(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(hash) % 5;
}

/** A dungeon crawl's combat setting, chosen at creation: the share of its rooms that hold a fight. */
export const CRAWL_COMBAT_SHARE = { none: 0, light: 0.25, medium: 0.5, heavy: 0.75, maximum: 1 } as const;
export type CrawlCombat = keyof typeof CRAWL_COMBAT_SHARE;

export interface WorldMeta {
  id: string;
  name: string;
  campaignDir: string;
  type: "campaign" | "one-shot" | "dungeon-crawl" | "module";
  concept?: { name: string; description: string };
  tags?: string[];
  adventureSlug?: string;
  houseRules?: HouseRules;
  gamePassword?: string;
  /** Dungeon-crawl worlds only — the rich scenario synopsis generated before the dungeon itself,
   * shown in full in the game lobby and fed into manifest generation as story context. */
  scenarioSynopsis?: string;
  /** Dungeon-crawl worlds only — the share of rooms (bar the entrance) holding a fight (CRAWL_COMBAT_SHARE). */
  combat?: CrawlCombat;
  /** How hard its dungeons' puzzles are (PUZZLE_DIFFICULTY), chosen at creation. Unset reads as medium. */
  puzzleDifficulty?: PuzzleDifficulty;
  /** Present while the game isn't playable yet — a campaign's pass 1 or a dungeon crawl, generated in
   * the background (worldGen.ts, dungeon/crawlGen.ts). `error` once that stopped on a failure; a
   * retry, or the next server start, carries on from the step that failed. */
  generating?: { error?: string };
  /** Set when a session starts after the world finished generating — clears the tile's green dot. */
  worldGenSeen?: boolean;
  /** The starting town's gates, shut while pass 1.5 lays out the rest of the world. `asked` once the
   * party tried to leave; `open` once pass 1.5 is done and that attempt is owed a DM announcement.
   * Deleted when the gates open silently or once they've been announced. What the DM reads is the
   * town's own `seal` part (worldGen.ts). */
  seal?: { reason: string; asked: boolean; open?: boolean };
  /** The saved adventure generated alongside this game (adventures/storage.ts) — generation's writes
   * land in both. Campaigns and dungeon crawls only. */
  savedAdventure?: string;
  /** Generated as a small test world (AppConfig.devTestWorlds) — shows a "Test" badge. */
  testWorld?: boolean;
  /** cover.png was generated (coverArt.ts, the coverArt image feature) — shown on the game card and in the lobby. */
  cover?: true;
  /** Optional track for the campaign/dungeon storyboard, uploaded in the lobby Jukebox. */
  storyboardMusic?: StoryboardMusic;
  /** A game started from a saved adventure: that adventure's own title, before the new game was renamed.
   * Cover art (coverArt.ts) paints this one, so every copy carries the adventure's title. */
  originalName?: string;
  /** Admin Test Battle (development only) — a throwaway skeleton campaign (api/src/testBattle/): no generation, no model calls to set a fight up. */
  testBattle?: true;
  /** Grown from actual play (session-end classification), not set at creation — what this campaign's
   * play has actually proven to be about, used to filter the plot hook pool. Empty/undefined means
   * "not yet known", not "nothing fits" — pool eligibility treats that as no tag filter at all. */
  storyTags?: PlotHookTag[];
  /** Set once at creation, never changed. Tile-lookup key only — see GENRE_SETTINGS/GENRE_TONES.
   * Undefined on campaigns saved before this field existed; treated as "no genre map filtering". */
  genre?: CampaignGenre;
  /** The signed-in account that created this game (SaaS) — only it may start and end sessions (api gameOwner.ts).
   * Unset on desktop installs (no browser login there) and on games made before this field existed. */
  ownerUserId?: string;
  /** 'co-gm': a human GM (the owner) runs the table, with AI only where `gm` switches it on (docs/CO-GM.md).
   * Unset means a full-AI game — every game made before co-GM existed, and every one made the old way. */
  mode?: "co-gm";
  /** Co-GM games only. `ai`: the GM's switch per AiGroup. `aiOff`: the areas inside them switched off, kept while their
   * section is off (unset: every area on, as in games made before areas). `vdmTagged`: the VDM has taken over — every feature runs
   * as in a full-AI game until the GM tags back out, which restores `ai` as it was. */
  gm?: { ai: Record<AiGroup, boolean>; aiOff?: AiArea[]; vdmTagged: boolean };
}

/** Which ability-score generation methods a game's character creation offers. At least one
 * must stay true — the settings UI refuses to uncheck the last one. */
export interface AttributeGenerationMethods {
  diceRoll: boolean;
  pointBuy: boolean;
  standardArray: boolean;
}

/** Optional per-campaign rule toggles, off by default. */
export interface HouseRules {
  /** On a crit, add the die's max value instead of rolling a second time. */
  perkinsCrit: boolean;
  /** Disables Opportunity Attacks entirely. */
  noAttacksOfOpportunity: boolean;
  /** Anyone can read any Spell Scroll, not just a caster with the spell on their class list (rules/spellScrolls.ts). */
  anyoneReadsScrolls: boolean;
  /** How many magic items a character can attune to: 3 (RAW), or their Proficiency Bonus. */
  attunementLimit: "raw" | "proficiency";
  /** Level-ups unlock only at a Long Rest — XP earned since the last one waits for the next. Off: level up whenever the XP is there (never during combat either way). */
  levelUpOnlyAfterLongRest: boolean;
  /** How HP is determined on level-up. */
  levelUpHp: "roll" | "average" | "max" | "min";
  /** Multiclass into any class with no ability-score requirement. Off (RAW): 13+ in the class's primary ability(ies). */
  freeMulticlass: boolean;
  /** How long (seconds) a reaction offer stays open before auto-declining. */
  reactionTimeoutSecs: number;
  /** Shows each reaction option's roll/AC detail panel by default, instead of just the prompt sentence. */
  reactionShowDetailsByDefault: boolean;
  /** Origin feat Alert's post-initiative swap pause — whether it auto-cancels after alertSwapTimeoutSecs. Off: waits until every Alert player answers. */
  alertSwapTimerEnabled: boolean;
  /** How long (seconds) each Alert player has to swap before it counts as Cancel. Independent of reactionTimeoutSecs. */
  alertSwapTimeoutSecs: number;
  /** Which ability-score generation methods are offered during character creation. */
  attributeMethods: AttributeGenerationMethods;
  /** Spell/damage visuals: "basic" = the built-in 2D canvas effects, "cinematic" = the WebGL element effects module (client/src/canvas/vfx/cinematic). */
  vfx: "basic" | "cinematic";
  /** Throws 3D dice over the map for every player / party-member roll. Independent of `vfx`. */
  dice3d: boolean;
  combatSfx: boolean;
  /** Celsius or Fahrenheit, wherever a temperature is shown (the calendar). */
  temperatureUnit: TempUnit;
  /** Folder name of the calendar's artwork (packages/addons/calendar-themes/<theme>, served at /api/calendar-themes). Absent = placeholder gradient. */
  calendarTheme?: string;
  /** How long (seconds) a party poll stays open before it cancels (api/src/polls.ts). The rest vote never times out. */
  pollTimeoutSecs: number;
  /** Food points each resting hero adds to a Long Rest's target (shared rules/food.ts). */
  foodPerHead: number;
  /** This game's narrator: a voice name of the DM narration workflow's provider, read in place of that workflow's own
   * voice for everything it speaks (client narration.ts). Absent = the global narrator set in AI Workflows. */
  narratorVoice?: string;
}

export const DEFAULT_HOUSE_RULES: HouseRules = {
  perkinsCrit: false,
  noAttacksOfOpportunity: false,
  anyoneReadsScrolls: false,
  attunementLimit: "raw",
  levelUpOnlyAfterLongRest: false,
  levelUpHp: "roll",
  freeMulticlass: false,
  reactionTimeoutSecs: 15,
  reactionShowDetailsByDefault: false,
  alertSwapTimerEnabled: true,
  alertSwapTimeoutSecs: 30,
  attributeMethods: { diceRoll: true, pointBuy: true, standardArray: true },
  vfx: "cinematic",
  dice3d: true,
  combatSfx: true,
  temperatureUnit: "C",
  pollTimeoutSecs: 120,
  foodPerHead: 20,
};

export interface Quest {
  id: string;
  name: string;
  description: string;
  /** `failed`: it ended without its goals met (docs/QUESTLINES.md). */
  status: "undiscovered" | "open" | "resolved" | "failed";
  /** The questline it belongs to — every quest has one (api storageWorld.ts upsertQuests gives it). */
  questlineId: string;
  /** What must be true for it to be done — states of the world, smaller in scope than its questline's. */
  goals: QuestGoal[];
  log: Array<{ date: string; text: string }>;
  addedAt: string;
  /** Set when this quest was seeded by a dungeon's own goals (buildDungeonQuests) — scopes it to that dungeon's closed-world narration instead of the full campaign quest list. */
  sourceDungeonId?: string;
  /** npc entity slug this quest's hook originates from, when it has one (a missive/document-origin quest may have none). Lets the DM prompt point at a concrete NPC instead of leaving the match to inference — see session-processor/index.ts's undiscovered-quests block. */
  relatedNpc?: string;
  /** location entity slug this quest's hook is tied to, when known. */
  relatedLocation?: string;
  /** Goal.id(s) this quest was generated to serve, when it came from the session-end goal review pass — a single quest can intersect more than one party member's goal. */
  relatedGoalId?: string[];
  /** When and where its story event happens, once the party has found out (api storyEvents/, EVENT_LEARNED). */
  when?: string;
  /** A cover notice's text (api missives.ts): players see this, and no goals, until the giver tells them the real job
   * (`description`) — QUEST_REVEAL, or the quest ending, clears it. Never sent to the client (quests/questLog.ts playerQuest). */
  posted?: string;
}

export interface SessionManifest {
  currentLocation: string | null;
  npcs: string[];
  factions: string[];
  connectedZones: string[];
  /** See TrackScene.conversation. */
  conversation?: import("./partyGroups.ts").Conversation;
  updatedAt: string;
  act: number;
  worldTimeSecs: number;
  /** The date Day 1 of worldTimeSecs falls on (calendar.ts). Absent on campaigns made before the calendar — see connection.ts. */
  calendar?: CalendarStart;
  sessionsPlayed: number;
}

export interface NemesisRecord {
  id: string;
  name: string;
  boundTo: string; // 'party' or a specific character name
  status: "active" | "retired";
  deathCount: number;
  cooldownUntilSession: number;
  statBlock: EnemyStatBlock;
  createdAtSession: number;
}

export interface SavedAdventureMeta {
  slug: string;
  name: string;
  sourceType: WorldMeta["type"];
  savedAt: string;
  hasDungeon: boolean;
  /** Still being generated alongside its game — can't be deleted or played yet. */
  building?: boolean;
  /** Dungeon-crawl templates only — carried over from the source campaign's WorldMeta so a
   * "Play a Copy of X" screen can show what the dungeon is about instead of just "a dungeon". */
  scenarioSynopsis?: string;
  /** Carried over from the source campaign's WorldMeta.concept.name — the generated world's theme/premise. */
  theme?: string;
  entityCount: {
    npc: number;
    creature: number;
    faction: number;
    location: number;
  };
}

export interface CompendiumMeta {
  slug: string;
  name: string;
  source: string;
  createdAt: string;
  entityCount: {
    npc: number;
    creature: number;
    faction: number;
    location: number;
  };
  status: "complete" | "draft";
  resumeFromChunk: number;
}

export interface WorldActor {
  id: string;
  name: string;
  type: "bbeg" | "faction";
  /** The Goal (goals.json, ownerType "bbeg"|"faction", ownerId === this actor's id) this actor is pursuing. */
  goalId: string;
  currentStatus: string;
  status: "active" | "defeated" | "succeeded";
}

export interface WorldState {
  dayNumber: number;
  totalHoursElapsed: number;
  actors: WorldActor[];
}

/** In-world clock (WorldManifest.worldTimeSecs: seconds since Day 1 midnight) as "Day 2, 8:05 PM". */
export function formatWorldTime(secs: number, separator = ', '): string {
  return `Day ${Math.floor(secs / 86400) + 1}${separator}${formatClockTime(secs)}`;
}

/** Just the time of day on the in-world clock: "8:05 PM". */
export function formatClockTime(secs: number): string {
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Rough light period for the in-world clock — what generation needs to get windows and grates right. */
export function timeOfDay(secs: number): 'night' | 'dawn' | 'day' | 'dusk' {
  const h = Math.floor((secs % 86400) / 3600);
  return h < 5 || h >= 21 ? 'night' : h < 7 ? 'dawn' : h < 18 ? 'day' : 'dusk';
}

/** One notice on a town's missive board, as the board overlay shows it: a headline, the notice and its signature. */
export interface MissivePaper {
  poster: string;
  address: string;
  reward: string;
  title: string;
  body: string;
}

/** A missive board opened by a player reading it (api missives.ts `readBoard`). `place` is where it hangs. */
export interface BoardView {
  place: string;
  missives: MissivePaper[];
}
