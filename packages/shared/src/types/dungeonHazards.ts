// One cell of ground a spell or effect lays on a dungeon map (Dungeon.hazardCells) — split out of dungeon.ts for size.
import type { AbilityKey } from "./character.ts";
import type { Condition } from "./conditions.ts";

export interface HazardCell {
  gx: number; gy: number;
  multiplier?: number | undefined; obscures?: boolean | undefined; expiresOnRound?: number | undefined;
  /** Magical darkness (Darkness): no nonmagical light lights the cell (litAt), on top of `obscures`. */
  darkness?: boolean | undefined;
/** A wall of wind (Wind Wall): a ranged weapon attack whose line crosses it misses (hazards.ts windWallBlocks). */
deflects?: boolean | undefined;
  /** A zone (Silence): whoever stands here has these conditions, and is immune to these damage types (api runtime/zones.ts). */
  zone?: { conditions: Condition[]; immuneTo: string[] } | undefined;
  /** `dice` of `damageType` for every 5 ft moved into or within the cell (Spike Growth): api runtime/spikes.ts. */ perStep?: { dice: string; damageType: string } | undefined;
  /** The fight whose rounds `expiresOnRound` counts — several fights can run at once, each with its own round number. */
  fightId?: string | undefined;
  /** How this cell is drawn (Canvas.tsx's drawHazardCell) — omitted entirely for a hazard with no visual (none exist today, but the mechanic doesn't require one). */
  style?: 'vines' | 'smudge' | undefined;
  color?: string | undefined;
  /** Light this cell gives off, in feet from its centre (Create Bonfire's fire). */
  emission?: number | undefined;
  /** The spell that laid this cell — it goes when the caster loses concentration on it (Entangle's vines, Fog Cloud, Create Bonfire's fire). */
  spell?: { casterId: string; name: string } | undefined;
  /**
   * Ground that makes a creature save when it moves into the cell or ends its turn in it (Create Bonfire's burn, Grease's fall): `ability` save
   * against `dc`, failing takes `dice` of `damageType` and/or gains `condition`. `id` is shared by every cell of one cast, so a 3x3 patch is
   * one hazard; `oncePerTurn` limits a creature to one entry save per turn per cast.
   */
  saveEffect?: { id: string; ability: AbilityKey; dc: number; dice?: string | undefined; damageType?: string | undefined; condition?: Condition | undefined; oncePerTurn: boolean;
    /** Only a creature ending its turn here saves, not one moving in (Flaming Sphere). */
    endOnly?: boolean | undefined;
    /** A success takes half the damage instead of none (Flaming Sphere). */
    halfOnSave?: boolean | undefined;
    /** Which turn edge owes the save: 'end' (default — Create Bonfire) or 'start' (Web: "starts its turn there"). */
    turnTrigger?: "start" | "end" | undefined;
    /** A failure lays this spell's own hooks on the creature (Web's escapable Restrained), joined to the caster's concentration;
     * a creature one of them already holds doesn't save again. */
    hookSpell?: { name: string; slotLevel: number; casterLevel: number; /** The cast's pick (Conjure Elemental's element): its hooks are that option's. */ mode?: string | undefined } | undefined;
    /** While a creature is held by `hookSpell`'s hooks, no one else saves against it (Conjure Elemental). */
    holdsOne?: boolean | undefined;
    /** The caster's side is healed this (dice + the casting modifier, fixed at the cast) instead of saving (Conjure Celestial). */
    healsAllies?: { dice: string; mod: number } | undefined;
    /** A failure pushes the creature this many feet away from the caster (Gust of Wind). */
    pushFt?: number | undefined;
    /** Only the caster's foes save (Conjure Animals); once a turn counts the end-of-turn save too (2024 Moonbeam). */ sparesCasterSide?: boolean | undefined; oncePerTurnAll?: boolean | undefined; /** A failure ends its Concentration (Sleet Storm). */ breaksConcentration?: boolean | undefined;
    /** A failure costs its Action and Bonus Action this turn (Stinking Cloud). */ losesActions?: boolean | undefined;
    /** Its damage counts toward its rolling hazard's `damageCap` (Guardian of Faith). */ capped?: boolean | undefined;
    /** No save: the damage just lands (Wall of Fire's burning side). */ autoFail?: boolean | undefined } | undefined;
}
