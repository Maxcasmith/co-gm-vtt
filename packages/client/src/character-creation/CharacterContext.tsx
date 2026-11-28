import { createContext, useContext, useState, type ReactNode } from 'react';
import type { CharacterGender, CharacterStats, InventoryItem, StoryboardMusic } from 'shared';
import { STANDARD_ARRAY, type StatName } from './srd.ts';

export type AttributeMethod = 'roll' | 'pointBuy' | 'standardArray';

export interface CharacterDraft {
  id: string;
  name: string;
  password: string;
  species: string;
  subspecies: string;
  draconicAncestry: string; // Dragonborn only — dragon within the lineage (Red, Silver, ...)
  speciesOriginFeat: string;
  background: string;
  backgroundAsi: Partial<Record<StatName, number>>;
  characterClass: string;
  skillProficiencies: Record<string, string>; // skill name → source label
  toolProficiencies: Record<string, string>;  // tool name → source label (picks only — fixed grants come from fixedTools)
  stats: number[];       // 6 slots, 0 = unassigned — Dice Roll tab's assignment
  pool: number[];        // rolled values not yet placed
  rolled: boolean;
  rerollUsed: boolean;
  attributeMethod: AttributeMethod;
  pointBuyStats: number[];      // 6 slots, each 8-15
  standardArrayStats: number[]; // 6 slots, 0 = unassigned
  standardArrayPool: number[];  // STANDARD_ARRAY values not yet placed
  portraitBase64: string;
  portraitPath: string;
  tokenPath: string;
  expertiseSkills: string[];
  /** The two Standard languages picked beside Common (LanguagesTab). */
  languages: string[];
  fightingStyle: string;
  classOrder: string;
  invocations: string[];
  weaponMasteries: string[]; // kinds of weapons ("Longsword") — saved as featureChoices["Weapon Mastery"]
  activeTab: 'profile' | 'class' | 'classFeatures' | 'species' | 'attributes' | 'skills' | 'languages' | 'spells' | 'shop' | 'info' | 'finished';
  gold: number;
  inventory: InventoryItem[];
  learnedSpells: Record<string, string>; // spell name → source label (class name or feat name)
  backstory: string;
  /** The optional storyboard track, already uploaded under this draft's id (StoryboardMusicField). */
  storyboardMusic: StoryboardMusic | null;
  gender: CharacterGender | '';
  /** A voice name from the narration workflow's lists, or '' for None. */
  voice: string;
  appearance: string;
  aiConcept: string;
  aiConceptSuggestions: ConceptSuggestions | null;
}

export interface ConceptOption {
  class: string;
  species: string;
  subspecies: string | null;
  skills: string[];
  spells: string[];
  reason: string;
}

export interface ConceptSuggestions {
  summary: string;
  options: ConceptOption[];
}

interface CharacterContextValue extends CharacterDraft {
  /** The draft alone, without the helpers below — what the creation snapshot saves. */
  draft: CharacterDraft;
  set: <K extends keyof CharacterDraft>(key: K, value: CharacterDraft[K]) => void;
  /** Replaces the whole draft (an uploaded character file) — keeps this draft's id and password. */
  load: (loaded: Partial<CharacterDraft>) => void;
  toStats: () => CharacterStats;
  activeStats: number[];
  attributesComplete: boolean;
}

const CharacterContext = createContext<CharacterContextValue | null>(null);

export function useCharacter(): CharacterContextValue {
  const ctx = useContext(CharacterContext);
  if (!ctx) throw new Error('useCharacter must be used inside CharacterProvider');
  return ctx;
}

const BLANK: Omit<CharacterDraft, 'id'> = {
  name: '', password: '',
  species: '', subspecies: '', draconicAncestry: '', speciesOriginFeat: '',
  background: '', backgroundAsi: {},
  characterClass: '', skillProficiencies: {}, toolProficiencies: {},
  stats: [0, 0, 0, 0, 0, 0], pool: [], rolled: false, rerollUsed: false,
  attributeMethod: 'roll',
  pointBuyStats: [8, 8, 8, 8, 8, 8],
  standardArrayStats: [0, 0, 0, 0, 0, 0],
  standardArrayPool: [...STANDARD_ARRAY],
  portraitBase64: '', portraitPath: '', tokenPath: '',
  expertiseSkills: [],
  languages: [],
  fightingStyle: '',
  classOrder: '',
  invocations: [],
  weaponMasteries: [],
  activeTab: 'profile',
  gold: 200,
  inventory: [],
  learnedSpells: {},
  backstory: '',
  storyboardMusic: null,
  gender: '',
  voice: '',
  appearance: '',
  aiConcept: '',
  aiConceptSuggestions: null,
};

/** The Attributes step as a fresh draft has it, on `method` — what a loaded character file falls back to when this
 * game doesn't allow how its stats were made. */
export function blankAttributes(method: AttributeMethod): Pick<CharacterDraft, 'attributeMethod' | 'stats' | 'pool' | 'rolled' | 'rerollUsed' | 'pointBuyStats' | 'standardArrayStats' | 'standardArrayPool'> {
  const { stats, pool, rolled, rerollUsed, pointBuyStats, standardArrayStats, standardArrayPool } = BLANK;
  return { attributeMethod: method, stats, pool, rolled, rerollUsed, pointBuyStats, standardArrayStats, standardArrayPool };
}

export function CharacterProvider({ children, id, initialAttributeMethod, initialGold }: { children: ReactNode; id: string; initialAttributeMethod?: AttributeMethod; initialGold?: number }) {
  const [draft, setDraft] = useState<CharacterDraft>({ ...BLANK, id, attributeMethod: initialAttributeMethod ?? BLANK.attributeMethod, gold: initialGold ?? BLANK.gold });

  function set<K extends keyof CharacterDraft>(key: K, value: CharacterDraft[K]) {
    setDraft(d => ({ ...d, [key]: value }));
  }

  // Over BLANK, so a file from before a field existed still gets its default.
  function load(loaded: Partial<CharacterDraft>) {
    setDraft(d => ({ ...BLANK, ...loaded, id: d.id, password: d.password }));
  }

  const activeStats =
    draft.attributeMethod === 'pointBuy' ? draft.pointBuyStats
    : draft.attributeMethod === 'standardArray' ? draft.standardArrayStats
    : draft.stats;

  const attributesComplete =
    draft.attributeMethod === 'pointBuy' ? true
    : draft.attributeMethod === 'standardArray' ? draft.standardArrayPool.length === 0
    : draft.rolled && draft.pool.length === 0;

  function toStats(): CharacterStats {
    const base = [...activeStats];
    const result = [0, 0, 0, 0, 0, 0].map((_, i) => (base[i] ?? 0) + (draft.backgroundAsi[(['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'] as StatName[])[i]] ?? 0));
    const [str = 0, dex = 0, con = 0, int = 0, wis = 0, cha = 0] = result;
    return { str, dex, con, int, wis, cha };
  }

  return (
    <CharacterContext.Provider value={{ ...draft, draft, set, load, toStats, activeStats, attributesComplete }}>
      {children}
    </CharacterContext.Provider>
  );
}
