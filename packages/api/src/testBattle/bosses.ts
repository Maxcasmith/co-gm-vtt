import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { cleanTemperament } from 'shared';
import type { Dungeon, EnemyStatBlock } from 'shared';
import { getTextStore } from '../storage/index.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { BOSS_RULE, CREATURE_FIELDS, toConcept } from '../dungeon/manifest.ts';
import { resolveCreatures } from '../dungeon/creatureResolve.ts';
import { writeBossKit } from '../dungeon/bossKit.ts';
import { listCharacters } from '../storage.ts';
import { ROSTER_ID } from './session.ts';

/**
 * Test Battle's bosses: Castle Black's Count as the saved adventure holds him, and every boss generated here — made by
 * the dungeon's own steps (conceived in the manifest's words, then resolveCreatures and writeBossKit unchanged), minus
 * the portrait — kept so it can be fought again.
 */

export const COUNT_ID = 'the-pale-count';
// The committed fixture, not the saved adventure in storage/ (gitignored, so a local cleanup could delete it).
const CASTLE_BLACK = new URL('../dungeon/fixtures/castle-black.json', import.meta.url);
const BOSS_DIR = 'test-bosses';
/** Each generated boss is a folder: its kit's files (dungeon/bossKit.ts) and boss.json, the fighting whole. */
const folderOf = (id: string) => `${BOSS_DIR}/${id}`;
const keyOf = (id: string) => `${folderOf(id)}/boss.json`;

export interface BossEntry { id: string; name: string; cr: number; generated: boolean }

function readTheCount(): EnemyStatBlock {
  const d = JSON.parse(readFileSync(CASTLE_BLACK, 'utf-8')) as Dungeon;
  const count = d.pendingSpawns?.find(p => p.statBlock.isBoss)?.statBlock;
  if (!count) throw new Error('Castle Black has no boss held back');
  // He talks first in his hall; here he comes to fight.
  const { meets: _meets, regard: _regard, ...fighting } = count;
  return fighting;
}

export async function listBosses(): Promise<BossEntry[]> {
  const count = readTheCount();
  const store = getTextStore();
  const generated = await Promise.all((await store.list(BOSS_DIR)).map(async id => {
    const b = JSON.parse((await store.get(keyOf(id))) ?? 'null') as EnemyStatBlock | null;
    return b && { id, name: b.name, cr: b.cr, generated: true };
  }));
  return [{ id: COUNT_ID, name: count.name, cr: count.cr, generated: false }, ...generated.filter((b): b is BossEntry => !!b)];
}

/** A fresh copy to fight — its own id each fight, so two runs never share a creature. */
export async function readBoss(id: string): Promise<EnemyStatBlock> {
  if (id === COUNT_ID) return readTheCount();
  const raw = await getTextStore().get(keyOf(id));
  if (!raw) throw new Error('No such boss');
  return { ...JSON.parse(raw) as EnemyStatBlock, id: randomUUID() };
}

export async function deleteBoss(id: string): Promise<void> {
  if (id !== COUNT_ID) await getTextStore().deletePrefix(folderOf(id));
}

/** The concept step: one boss, in the manifest's own fields and boss rule. */
function conceptPrompt(idea: string, partySize: number, partyLevel: number): string {
  return `You are designing the boss of a D&D dungeon for a party of ${partySize} level ${partyLevel} player characters. ${idea ? `It is: ${idea}.` : 'Choose any fitting villain or monster.'}
It should be a genuine threat for ${partySize} characters, not a single trivial monster. ${BOSS_RULE}

Return ONLY valid JSON, no markdown fences — one creature with "isBoss": true:
${CREATURE_FIELDS}`;
}

/** The one creature asked for, whatever shape it came back in: an object, or a list (a model that adds guards too) or
 * a manifest-style {"creatures": [...]} — the one marked boss, else the first. */
function theBoss(parsed: unknown): Record<string, unknown> {
  const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { creatures?: unknown })?.creatures) ? (parsed as { creatures: unknown[] }).creatures : [parsed];
  const objects = list.filter((c): c is Record<string, unknown> => !!c && typeof c === 'object');
  const boss = objects.find(c => c.isBoss === true) ?? objects[0];
  if (!boss || typeof boss.name !== 'string') throw new Error('The model conceived no boss');
  return boss;
}

export type GenStage = 'concept' | 'stats' | 'kit';

/** Conceives, stats and kits a boss as a dungeon does — its concept, then its build priced for the test roster as it
 * stands (a test fight starts at once, with no time to build when it's chosen: regenerate after levelling the roster). */
export async function generateBoss(idea: string, partySize: number, partyLevel: number, onStage: (s: GenStage) => void, onToken: (t: string) => void, adapter: StoryProviderAdapter): Promise<BossEntry> {
  onStage('concept');
  const raw = theBoss(parseLlmJson<unknown>(await adapter.stream(conceptPrompt(idea.trim(), partySize, partyLevel), onToken)));
  const concept = toConcept({ ...raw, isBoss: true } as Parameters<typeof toConcept>[0], `boss-${randomUUID().slice(0, 8)}`, partyLevel, partySize);
  onStage('stats');
  const [block] = await resolveCreatures([concept], undefined, `a party of ${partySize} level ${partyLevel} player characters`, adapter);
  onStage('kit');
  // How it can be talked down (and how it holds its nerve) rides on the concept, as the dungeon lays it on (manifest.ts).
  const temperament = cleanTemperament(raw.temperament);
  const roster = await listCharacters(ROSTER_ID);
  if (!roster.length) throw new Error('Add a character first — the boss is priced for the roster');
  const { boss } = await writeBossKit({ ...block!, ...(temperament ? { temperament } : {}) }, idea.trim(), roster, adapter, onToken, [], folderOf(concept.id));
  await getTextStore().put(keyOf(concept.id), JSON.stringify(boss, null, 2));
  return { id: concept.id, name: boss.name, cr: boss.cr, generated: true };
}
