// The bot's characters: the creator's own downloaded files (characters/*.character, client characterFile.ts format —
// XOR + base64 over { v, uncapped, draft }), turned into the same POST /party body the creator sends
// (client PlayerCreatePage.tsx handleCreate). Kept in step with that body by hand: a field added there is missing
// here until copied over.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BACKGROUND_SKILLS, fixedTools, WEAPON_MASTERY_KEY } from 'shared';

const DIR = path.join(import.meta.dirname, 'characters');
const KEY = Buffer.from('co-gm-vtt:character');
const MAGIC = 'COGM1:';

interface Draft {
  name: string; species: string; subspecies?: string; draconicAncestry?: string; speciesOriginFeat?: string;
  background: string; characterClass: string; backstory?: string; gender?: string; appearance?: string;
  attributeMethod: 'roll' | 'pointBuy' | 'standardArray';
  stats: number[]; pointBuyStats: number[]; standardArrayStats: number[];
  backgroundAsi: Record<string, number>;
  skillProficiencies: Record<string, unknown>; toolProficiencies: Record<string, unknown>; expertiseSkills: string[];
  languages: string[]; fightingStyle?: string; classOrder?: string; invocations: string[]; weaponMasteries: string[];
  inventory: unknown[]; gold: number; learnedSpells: Record<string, string>;
}

export function decodeCharacter(text: string): Draft {
  if (!text.startsWith(MAGIC)) throw new Error('not a character file');
  const bytes = Buffer.from(text.slice(MAGIC.length).trim(), 'base64');
  for (let i = 0; i < bytes.length; i++) bytes[i]! ^= KEY[i % KEY.length]!;
  const file = JSON.parse(bytes.toString('utf8')) as { v?: number; draft?: Draft };
  if (file.v !== 1 || !file.draft?.name) throw new Error('unsupported character file');
  return file.draft;
}

export async function listCharacterFiles(): Promise<string[]> {
  return (await fs.readdir(DIR)).filter(f => f.endsWith('.character')).map(f => f.replace(/\.character$/, ''));
}

/** The POST /api/campaigns/:id/party body for `stem` (a file in characters/), as the creator would send it. */
export async function partyBody(stem: string, password: string): Promise<Record<string, unknown>> {
  const d = decodeCharacter(await fs.readFile(path.join(DIR, `${stem}.character`), 'utf8'));
  const base = d.attributeMethod === 'pointBuy' ? d.pointBuyStats : d.attributeMethod === 'standardArray' ? d.standardArrayStats : d.stats;
  const [str = 0, dex = 0, con = 0, int = 0, wis = 0, cha = 0] = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'].map((k, i) => (base[i] ?? 0) + (d.backgroundAsi[k] ?? 0));
  return {
    name: d.name, password, species: d.species, background: d.background, class: d.characterClass,
    ...(d.subspecies ? { subspecies: d.subspecies } : {}),
    ...(d.draconicAncestry ? { draconicAncestry: d.draconicAncestry } : {}),
    speciesOriginFeat: d.speciesOriginFeat ?? '', backstory: d.backstory ?? '',
    ...(d.gender ? { gender: d.gender } : {}),
    ...(d.appearance?.trim() ? { appearance: d.appearance.trim() } : {}),
    stats: { str, dex, con, int, wis, cha },
    skillProficiencies: [...(BACKGROUND_SKILLS[d.background] ?? []), ...Object.keys(d.skillProficiencies)],
    toolProficiencies: [...new Set([...Object.keys(fixedTools(d.characterClass, d.background)), ...Object.keys(d.toolProficiencies)])],
    expertiseSkills: d.expertiseSkills, languages: ['Common', ...d.languages],
    fightingStyle: d.fightingStyle ?? '', classOrder: d.classOrder ?? '', invocations: d.invocations,
    ...(d.weaponMasteries.length ? { featureChoices: { [WEAPON_MASTERY_KEY]: d.weaponMasteries } } : {}),
    // No portrait: the source files' paths point into the campaign they were made in.
    portraitPath: '', tokenPath: '',
    inventory: d.inventory, gold: d.gold,
    spells: Object.keys(d.learnedSpells), spellSources: d.learnedSpells,
    level: 1, proficiencyBonus: 2,
  };
}
