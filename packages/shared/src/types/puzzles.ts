// Dungeon puzzles (Max, 2026-10-29). Two halves, after plot hooks (plotHooks.ts): an admin writes a puzzle they ran, a
// model strips it to a reusable template (no names, no props — only what each layer does), and dungeon generation
// picks one and dresses it for the place (api/src/dungeon/puzzleStage.ts) into a DungeonPuzzle the engine plays.
//
// What makes one good (Max's framework): it fits whoever built it; its clues are found before it's met; it bars
// something the party needs, with no silver bullet; it's layered (one solved to open the next); wrong answers cost
// something, and a deadly one is telegraphed; it's clear before it's clever; it uses the rest of the dungeon; and help
// is there, a hint at a time.

/** How the answer is given — what the engine checks. */
export const PUZZLE_SHAPES = [
  /** Pick the one right thing of several (drink one, pull one lever). */
  "choose-one",
  /** Put several things in the right sequence. */
  "order",
  /** Pair each thing with its partner. */
  "match",
  /** Say or set a word, number or combination. */
  "code",
  /** Set the right object in the right place. */
  "place-item",
  /** Open a lock with a key item found elsewhere (often guarded). */
  "use-key",
] as const;
export type PuzzleShape = typeof PUZZLE_SHAPES[number];

/** What a wrong answer costs. Lethal only with a telegraph the party is shown first. */
export const PUZZLE_STAKES = ["none", "harmful", "lethal"] as const;
export type PuzzleStakes = typeof PUZZLE_STAKES[number];

/** A dungeon crawl's puzzle difficulty, chosen at creation: how many layers, how hard, how many hints up front. */
export const PUZZLE_DIFFICULTY = {
  easy: { layerWeights: [60, 35, 5], upfrontHints: 2 },
  medium: { layerWeights: [30, 50, 20], upfrontHints: 1 },
  hard: { layerWeights: [10, 45, 45], upfrontHints: 0 },
} as const;
export type PuzzleDifficulty = keyof typeof PUZZLE_DIFFICULTY;

/**
 * One layer as a template: its job, never its props.
 * - core: the thinking the puzzle exists for. Getting past it any other way is a silver bullet — allowed, logged, and
 *   prepared against next time.
 * - gate: what stands in front of the core (a locked case, a barred way). Getting past it another way is an
 *   alternative — "yes, and".
 */
export interface PuzzleTemplateLayer {
  order: number;
  role: "core" | "gate";
  shape: PuzzleShape;
  /** What this layer does in the puzzle, no concrete nouns. */
  function: string;
  /** The clues it needs, as roles ("a note describing each option's look", "a list of ingredients and their effects"). */
  clueRoles: string[];
  stakes: PuzzleStakes;
}

export interface PuzzleTemplate {
  id: string;
  title: string;
  /** Original admin-entered prose, kept so a re-normalize never loses it. */
  rawText: string;
  /** Who would build a puzzle like this, as a role ("a reclusive maker of brews") — "who put this here?". */
  builderRole: string;
  difficulty: PuzzleDifficulty;
  /** Solve order: layers[0] first. */
  layers: PuzzleTemplateLayer[];
  createdAt: string;
  usedIn: Array<{ campaignId: string; usedAt: string }>;
}

/** What solving a layer does. */
export type PuzzleEffect =
  /** A door opens, or a container unlocks. */
  | { kind: "open"; targetId: string }
  /** Something hidden is found. */
  | { kind: "reveal"; targetId: string }
  /** The solver gains an item. */
  | { kind: "give"; item: string }
  /** The solver is moved to a cell (past a barrier, into a sealed room). */
  | { kind: "transport"; to: { gx: number; gy: number } };

/** How a layer was got past. */
export type PuzzleSolve =
  | { how: "answer"; by: string }
  | { how: "alternative" | "silver"; by: string; account: string };

export interface PuzzleLayer {
  id: string;
  role: "core" | "gate";
  shape: PuzzleShape;
  /** The entity it is or sits on (the case, the door, the altar). */
  lockId: string;
  /** What the party sees the moment they look at it — the mechanism in plain sight ("clear before clever"). */
  spotlight: string;
  /** The choices (choose-one, order, match, place-item); empty for code and use-key. */
  options: string[];
  /** The right answer: one option for choose-one, the full sequence for order, "a=b" pairs for match, the code. */
  answer: string[];
  effect: PuzzleEffect;
  stakes: PuzzleStakes;
  /** What a wrong answer does, in the fiction. */
  penalty: string;
  /** How the danger is shown before anyone risks it. Required when stakes are lethal. */
  telegraph: string;
  /** Increasingly direct, the last one all but the answer. */
  hints: string[];
  /** How many of `hints` the party has been given (starts at the difficulty's upfrontHints). */
  hintsGiven: number;
  /** The readable items (Dungeon.documents names) that carry its clues. */
  clues: string[];
  solved?: PuzzleSolve;
}

/** A dungeon's puzzle — one to three puzzles in different rooms, each solved to give what the next needs, the last
 * guarding something a story thread needs. Server-only (Dungeon.puzzle, stripped by toClientDungeon). */
export interface DungeonPuzzle {
  id: string;
  templateId?: string;
  title: string;
  /** Who built it, in this place's terms. */
  builder: string;
  /** Why they set it here — what it keeps from intruders. */
  why?: string;
  /** What it guards, in a line: a story thread's key, thing or room (api dungeon/puzzleAnchor.ts). */
  guards?: string;
  difficulty: PuzzleDifficulty;
  /** Solve order. */
  layers: PuzzleLayer[];
  /** Layers whose answer the party voted to be told. */
  revealed: string[];
}

/** ORPHANED for the trial (Max, 2026-10-30) — unused while api dungeon/puzzleBypass.ts SILVER_BULLETS_ON is false.
 * Silver bullet or alternative (Max, 2026-10-29) — both allowed, both logged (api dungeon/puzzleBypass.ts). `skipped` beats
 * `pieces`; otherwise any yes among the rest is an alternative, all no a silver bullet. */
export const BYPASS_CHECKS = {
  skipped: "they used a prepared spell, a skill check or a lockpick to bypass the puzzle completely, never solving it — picking or forcing the lock, door or lid it guards counts, however many tries it took",
  pieces: "it worked the puzzle's own pieces — its mechanism, its options, its clues, its penalty, what an earlier part handed on — or reasoned out the answer from what the place shows, or put things found there together into something new that got them past (however quick). A lock, door or wall around it is not one of its pieces, and trying it again is still not working a piece, and an answer handed over by magic is not reasoning",
  effort: "the way they chose is a long job by its nature — a climb, a dig, a haul, a search, crude or not. A quick action is a no however many times they try it: picking again, casting again, hitting again until it works is still one quick action. No set time or number of checks decides this",
  wonOver: "it won over a creature that could refuse (talked, bargained, charmed) and that creature chose to act for them — a spell that only makes something answer does not count",
} as const;
export type BypassChecks = Record<keyof typeof BYPASS_CHECKS, boolean>;
export type BypassKind = "alternative" | "silver";
/** The three questions, one per line, for a prompt. */
export const bypassQuestions = () => Object.entries(BYPASS_CHECKS).map(([k, q]) => `"${k}": ${q}`).join("\n");
