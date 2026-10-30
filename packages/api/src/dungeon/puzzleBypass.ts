// Silver bullet or alternative (Max, 2026-10-29): both are allowed, both are logged, so later puzzles can be set
// against the silver bullets. The model answers four yes/no questions about the way past; the engine decides
// (`bypassKind`). Calibrated on Max's own labels (a warded hatch: an opening
// spell, a picked lock, a smashed lid, dispelling then forcing, asking a corpse the answer and a short teleport are
// silver; trying every option through its penalty, taking the mechanism apart, working it by hand, using its penalty,
// reasoning from the place, an hour's climb, three hours' digging and charming a guardian are alternatives).
import { bypassQuestions, type BypassChecks, type BypassKind, type Character } from 'shared';
import { readCampaignFile, writeCampaignFile } from '../storage.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logDebug } from '../logger.ts';

/** ORPHANED ON PURPOSE (Max, 2026-10-30): we're trialling puzzles without any silver-bullet handling — any reasonable
 * way past works alongside the real answer, nothing is labelled or logged, and no ward is written. Everything in this
 * file is kept but switched off by this constant at every call site (puzzle.ts, puzzleStage.ts, puzzleLayer.ts,
 * director.ts). Don't flip it or call these from new code without Max. Laterbase: "Puzzles: what's deliberately
 * simple" (3). */
export const SILVER_BULLETS_ON = false as boolean;

// A plain spell, check or pick that skips the puzzle is silver even if the model also calls it working the pieces (Max,
// 2026-10-30) — a long job or a creature won over still makes it an alternative (an hour's climb, a charmed guardian).
export const bypassKind = (c: BypassChecks): BypassKind => (c.pieces && !c.skipped) || c.effort || c.wonOver ? 'alternative' : 'silver';

export interface BypassRecord { kind: BypassKind; layer: string; how: string; by: string; checks: BypassChecks; at: string }

const FILE = 'puzzle-bypasses.json';
export async function bypassLog(campaignId: string): Promise<BypassRecord[]> {
  try { return JSON.parse(await readCampaignFile(campaignId, FILE) ?? '[]') as BypassRecord[]; } catch { return []; }
}
export async function logBypass(campaignId: string, r: BypassRecord): Promise<void> {
  await writeCampaignFile(campaignId, FILE, JSON.stringify([...await bypassLog(campaignId), r], null, 2));
}
/** The silver bullets seen in this campaign, one line each — what the next puzzle is set against. */
export const silverBulletLog = async (campaignId: string) => (await bypassLog(campaignId)).filter(r => r.kind === 'silver').map(r => `${r.layer} — ${r.how}`);

/** What each hero brings that might get past a lock: class, species, strength, tools, feats, prepared spells. */
export const partyKit = (chars: Character[]) => chars.map(ch => [
  `${ch.name} (${ch.species} ${ch.class}${ch.level ? ` ${ch.level}` : ''}): Strength ${ch.stats.str}`,
  ch.toolProficiencies?.length && `tools: ${ch.toolProficiencies.join(', ')}`,
  ch.feats?.length && `feats: ${ch.feats.join(', ')}`,
  ch.spells?.length && `spells: ${ch.spells.join(', ')}`,
].filter(Boolean).join('; '));

const yes = (v: unknown) => v === true || v === 'true';
const lines = (raw: string, key: string): string[] => {
  const r = parseLlmJson<Record<string, unknown>>(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  return Array.isArray(r[key]) ? (r[key] as unknown[]).map(String).map(s => s.trim()).filter(Boolean) : [];
};

/** Before any ward is written: the party's own silver bullets — what in their kit gets past a puzzle's lock, or hands
 * them its answer, with none of the three. One cheap call per puzzle. */
export async function partySilverBullets(kit: string[], a: StoryProviderAdapter): Promise<string[]> {
  if (!kit.length) return [];
  const prompt = `A tabletop RPG party is about to meet a puzzle that locks something away (a sealed door, a locked chest, a mechanism that opens only to the right answer). Their kit:
${kit.map(k => `- ${k}`).join('\n')}

A way past is a SILVER BULLET when none of these is true of it:
${bypassQuestions()}
Go through each hero in turn, and each thing in their kit: tools that open locks, strength enough to force one, and every spell that opens, passes through or around, ends magic, or makes something tell them an answer. Each quick, one-move way round the puzzle is a silver bullet.

List every silver bullet this party has: who, and what they would do, one line each. Return ONLY JSON: {"silver": ["string"]}`;
  try { return lines(await a.complete(prompt), 'silver'); } catch (err) { logDebug(`[puzzle] party silver bullets: ${String(err)}`); return []; }
}

/** After a core's ward is written: which of the party's silver bullets it still lets through. */
export async function wardHoles(spotlight: string, ward: string, threats: string[], a: StoryProviderAdapter): Promise<string[]> {
  if (!threats.length) return [];
  const prompt = `A puzzle in a tabletop RPG: ${spotlight}
Its ward — what stops the easy ways past: ${ward}

For each way past below, would it still work against this ward, as written? Judge only by what the ward says.
${threats.map((t, i) => `${i + 1}. ${t}`).join('\n')}

Return ONLY JSON: {"through": [${threats.length} booleans, in order — true when it still gets past]}`;
  try {
    const r = parseLlmJson<{ through?: unknown[] }>((await a.complete(prompt)).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    return threats.filter((_, i) => yes(r.through?.[i]));
  } catch { return []; }
}

/** The Director's four answers, as it sent them — anything not a plain yes is a no. */
export const readChecks = (c: Partial<Record<keyof BypassChecks, unknown>>): BypassChecks => ({ skipped: yes(c.skipped), pieces: yes(c.pieces), effort: yes(c.effort), wonOver: yes(c.wonOver) });
