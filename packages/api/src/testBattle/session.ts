import { randomUUID } from 'crypto';
import { HEALING_POTION_TIERS, PotionOfHealing, XP_THRESHOLDS, applyResourceRestRegain } from 'shared';
import type { Character } from 'shared';
import { getMediaStore, getTextStore } from '../storage/index.ts';
import { CAMPAIGNS_DIR, deleteCampaign, emptyManifest, partyDir, getWorldMeta, listCharacters, writeCharacter, writeManifest, writeWorldMeta } from '../storage.ts';
import { activeSessions, clearCampaignRuntimeState } from '../state.ts';
import { issueToken } from '../characterAuth.ts';

/** Holds the party between visits — characters are made here, never fought with. */
export const ROSTER_ID = 'test-battle-roster';
const SESSION_PREFIX = 'test-battle-run-';

// Level 20's threshold (index = level - 1) — everyone starts able to level all the way up.
const START_XP = XP_THRESHOLDS[19]!;

export async function ensureRoster(): Promise<void> {
  if (await getWorldMeta(ROSTER_ID)) return;
  await writeWorldMeta(ROSTER_ID, { id: randomUUID(), name: 'Test Battle Roster', campaignDir: ROSTER_ID, type: 'dungeon-crawl', testBattle: true });
}

export async function isTestBattle(cid: string): Promise<boolean> {
  return (await getWorldMeta(cid))?.testBattle === true;
}

export interface TestLogin { campaignId: string; characterId: string; name: string; portraitPath: string; token: string }

/**
 * A fresh skeleton campaign for one sitting: world.json, manifest, and a copy of the roster at full
 * HP with START_XP. Nothing is generated — no model call runs. The first character is the one the
 * browser plays (its login is minted here, so there is no password step); the rest play themselves.
 */
export async function createSession(): Promise<TestLogin> {
  await ensureRoster();
  await sweepSessions();
  const roster = (await listCharacters(ROSTER_ID)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!roster.length) throw new Error('Add a character first');
  const campaignId = `${SESSION_PREFIX}${randomUUID().slice(0, 8)}`;
  await writeWorldMeta(campaignId, { id: randomUUID(), name: 'Test Battle', campaignDir: campaignId, type: 'dungeon-crawl', partySize: roster.length, testBattle: true });
  await writeManifest(campaignId, emptyManifest());

  let login: TestLogin | undefined;
  for (const [i, source] of roster.entries()) {
    const char: Character = {
      ...source,
      campaignId,
      xp: START_XP,
      deathSaves: { successes: 0, failures: 0, stable: false },
      aiControlled: i > 0,
    };
    // Left unset, a character starts the fight at full health (lifecycle.ts's `currentHp ?? maxHp`).
    delete char.currentHp;
    delete char.deathState;
    if (i === 0) {
      const { token, fields } = issueToken(char, 'test-battle');
      Object.assign(char, fields);
      login = { campaignId, characterId: char.id, name: char.name, portraitPath: char.portraitPath ?? '', token };
    }
    // Portrait and token come along (the character file itself is rewritten right after).
    await getMediaStore().copyPrefix(partyDir(ROSTER_ID, char.id), partyDir(campaignId, char.id));
    await writeCharacter(campaignId, char.id, char);
  }
  // Running from the start: the "Start session" step is a model call (the DM's recap) and a test has no use for it.
  activeSessions.set(campaignId, randomUUID());
  return login!;
}

/** The boss test's hero: who it copies (by name, from any real campaign) and how it makes them unkillable enough to test with. */
const BOSS_TEST_HERO = 'Gia';
const BOSS_TEST_HP = 500;
const BOSS_TEST_POTIONS = 50;

/**
 * The boss test: a fresh skeleton campaign holding Gia exactly as she is in her campaign, but with BOSS_TEST_HP and a
 * stack of supreme healing potions — and flagged so "Start fight" brings in Castle Black's Count (fight.ts).
 */
export async function createBossSession(): Promise<TestLogin> {
  await sweepSessions();
  const campaigns = (await getTextStore().list(CAMPAIGNS_DIR)).filter(n => !n.startsWith('test-battle'));
  let found: { cid: string; char: Character } | undefined;
  for (const cid of campaigns) {
    const char = (await listCharacters(cid)).find(c => c.name === BOSS_TEST_HERO);
    if (char) { found = { cid, char }; break; }
  }
  if (!found) throw new Error(`No character called ${BOSS_TEST_HERO} in any campaign`);
  const campaignId = `${SESSION_PREFIX}${randomUUID().slice(0, 8)}`;
  await writeWorldMeta(campaignId, { id: randomUUID(), name: 'Boss Test', campaignDir: campaignId, type: 'dungeon-crawl', partySize: 1, testBattle: true, bossTest: true });
  await writeManifest(campaignId, emptyManifest());
  const potions = new PotionOfHealing({
    id: 'boss-test-supreme-healing', name: 'Potion of Supreme Healing', description: `Restores ${HEALING_POTION_TIERS.supreme} HP.`,
    healDice: HEALING_POTION_TIERS.supreme, quantity: BOSS_TEST_POTIONS,
  });
  const char: Character = {
    ...found.char,
    campaignId,
    maxHp: BOSS_TEST_HP,
    deathSaves: { successes: 0, failures: 0, stable: false },
    aiControlled: false,
    inventory: [...(found.char.inventory ?? []).filter(i => i.id !== potions.id), potions],
    // Fresh as after a Long Rest: every slot, use and Hit Die back, nothing lingering.
    spellSlotsUsed: [], pactSlotsUsed: 0, hitDiceUsed: 0, resourceUses: applyResourceRestRegain(found.char, 'long'),
    conditions: [], tempHp: 0, exhaustion: 0,
  };
  delete char.currentHp; // full health at the fight's start
  delete char.deathState;
  const { token, fields } = issueToken(char, 'test-battle');
  Object.assign(char, fields);
  await getMediaStore().copyPrefix(partyDir(found.cid, char.id), partyDir(campaignId, char.id));
  await writeCharacter(campaignId, char.id, char);
  activeSessions.set(campaignId, randomUUID());
  return { campaignId, characterId: char.id, name: char.name, portraitPath: char.portraitPath ?? '', token };
}

/** Drops one character from the roster — the only thing in the roster that is ever deleted. */
export async function removeFromRoster(charId: string): Promise<void> {
  const dir = partyDir(ROSTER_ID, charId);
  await Promise.all([getTextStore().deletePrefix(dir), getMediaStore().deletePrefix(dir)]);
}

export async function deleteSession(campaignId: string): Promise<void> {
  if (!campaignId.startsWith(SESSION_PREFIX)) return;
  const meta = await getWorldMeta(campaignId);
  if (meta && !meta.testBattle) return;
  // Runtime state first: a live fight or chat save landing after the delete recreates the folder.
  clearCampaignRuntimeState(campaignId);
  await deleteCampaign(campaignId);
}

// A tab closed without Leave leaves its skeleton behind — binned the next time one is made.
async function sweepSessions(): Promise<void> {
  // By folder name, not listCampaigns: leftovers from a late save have no world.json.
  const stale = (await getTextStore().list(CAMPAIGNS_DIR)).filter(n => n.startsWith(SESSION_PREFIX));
  await Promise.all(stale.map(deleteSession));
}
