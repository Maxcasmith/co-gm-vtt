import type { ChatPayload, EnemyStatBlock } from 'shared';
import { getConfig, readCampaignFile, readNemeses, writeCampaignFile } from '@/storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '@/providers/index.ts';
import { planningStream } from '@/planningProgress.ts';
import { applyEffects } from '@/effects.ts';
import { toSlug } from '@/combat/dice.ts';
import { logError } from '@/logger.ts';
import type { ChatAudience } from '@/partyGroups.ts';
import type { NemesisCandidate } from '@/session-processor/imagePrompts.ts';

// The nemesis gate (Max, 2026-12-14; CLAUDE-README "Nemesis gate"). Every enemy an AI pass wants to make a nemesis —
// after a fight, a boss fleeing its finale, a villain session triage picks out — is checked against 20 yes/no questions.
// The model only answers them; the engine counts the yeses and makes the nemesis at NEMESIS_PASS or more. A nemesis
// already on record coming back is not asked again. A human GM's own nemesis (none yet) would not go through it.

export const NEMESIS_QUESTIONS = [
  'Is it still alive or unaccounted for (fled, escaped, vanished, body never found)?',
  'Does it have its own name or title, not just its creature kind?',
  'Did it speak, taunt or trade words with a hero?',
  'Did it single out one hero, or did one hero single it out?',
  'Did a hero hurt, shame or thwart it in a way it would remember?',
  "Did it hurt, shame or cost a hero something they'd remember?",
  'Does it have a clear reason to want revenge on the party or one hero?',
  'Does it have goals of its own beyond this encounter?',
  'Is it smart enough to plan, hold a grudge and come back on purpose?',
  'Did the party spend more effort or attention on it than on anything else in the scene?',
  'Was it the leader, the boss, or the most dangerous foe present?',
  'Did it show a distinctive power, trick or way of fighting worth meeting again?',
  'Did it get away with something: an item, a hostage, a secret, or knowledge of the party?',
  'Does it know who the heroes are or where to find them?',
  'Is it tied to a place, faction or plot thread the story is still following?',
  'Did the encounter leave a lasting mark on it (a scar, curse, changed form, broken weapon)?',
  'Would the players recognise it if it came back?',
  'Does it stand apart from the others of its kind, rather than being one of a crowd of identical foes?',
  "Is it free to act on its own, rather than mindless or only following a master's orders?",
  'Would its return change the story, rather than repeat the same fight?',
] as const;

/** Yeses needed out of the 20. */
export const NEMESIS_PASS = 15;

/** The evidence the gate reads: the most recent lines, so a long session can't swamp the call. */
const EVIDENCE_LINES = 300;
/** Decisions kept in campaigns/<game>/nemesis-gate.json, newest last. */
const KEPT_DECISIONS = 50;

export interface GateAnswer { q: number; yes: boolean; why?: string }
export interface GateDecision {
  name: string;
  boundTo: string;
  /** Where the candidate came from: 'combat', 'fled', 'triage'. */
  source: string;
  score: number;
  passed: boolean;
  answers: GateAnswer[];
  at: string;
}

export function buildGatePrompt(candidate: NemesisCandidate, evidence: ChatPayload[]): string {
  const lines = evidence.slice(-EVIDENCE_LINES).map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  return `You are judging whether one enemy in a tabletop roleplaying game has earned the right to come back as a recurring nemesis. Answer each question below about this one enemy, from the evidence only.

Enemy: ${candidate.name}
Bound to: ${candidate.boundTo}
What happened to it: ${candidate.detail}

Evidence:
${lines || '(none)'}

Questions:
${NEMESIS_QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join('\n')}

Answer every question with yes or no. If the evidence doesn't show it, the answer is no. Give a few words of why for each yes.
Return ONLY a JSON array of ${NEMESIS_QUESTIONS.length} answers, in order: [{"q": 1, "yes": true, "why": "<few words>"}, {"q": 2, "yes": false}, ...]`;
}

/** The 20 answers, or null when the reply isn't exactly one answer per question (the gate then fails closed). */
export function parseGate(raw: string): GateAnswer[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, '').trim());
  } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  const byQ = new Map<number, GateAnswer>();
  for (const a of parsed as Array<{ q?: unknown; yes?: unknown; why?: unknown }>) {
    if (typeof a?.q !== 'number' || typeof a.yes !== 'boolean' || a.q < 1 || a.q > NEMESIS_QUESTIONS.length) continue;
    byQ.set(a.q, { q: a.q, yes: a.yes, ...(typeof a.why === 'string' && a.why.trim() ? { why: a.why.trim() } : {}) });
  }
  if (byQ.size !== NEMESIS_QUESTIONS.length) return null;
  return [...byQ.values()].sort((a, b) => a.q - b.q);
}

export const scoreOf = (answers: GateAnswer[]) => answers.filter(a => a.yes).length;

async function keepDecision(cid: string, decision: GateDecision): Promise<void> {
  const raw = await readCampaignFile(cid, 'nemesis-gate.json');
  const kept = [...(raw ? JSON.parse(raw) as GateDecision[] : []), decision].slice(-KEPT_DECISIONS);
  await writeCampaignFile(cid, 'nemesis-gate.json', JSON.stringify(kept, null, 2));
}

/**
 * The only way an AI pass makes a nemesis. A nemesis already on record (active) coming back is applied as before — no
 * questions. Anyone else is judged; at NEMESIS_PASS yeses or more `nemesis_create` is applied. Returns whether a
 * nemesis was made or returned. No nemesisGeneration model, an unreadable reply or a failed call: nothing is made.
 */
export async function earnNemesis(
  cid: string, candidate: NemesisCandidate, evidence: ChatPayload[], source: string,
  { statBlock, audience = 'all' }: { statBlock?: EnemyStatBlock; audience?: ChatAudience } = {},
): Promise<boolean> {
  const create = () => applyEffects(cid, [{ type: 'nemesis_create', boundTo: candidate.boundTo, name: candidate.name, detail: candidate.detail, ...(statBlock ? { statBlock } : {}) }], audience);
  try {
    const existing = (await readNemeses(cid)).find(n => n.id === toSlug(candidate.name));
    if (existing) {
      if (existing.status !== 'active') return false;
      await create();
      return true;
    }
    const config = await getConfig();
    if (!hasFeatureProvider(config, 'nemesisGeneration')) return false;
    const raw = await planningStream(cid, 'nemesisGate', `Is ${candidate.name} a nemesis?`, getFeatureProvider(config, 'nemesisGeneration'), buildGatePrompt(candidate, evidence));
    const answers = parseGate(raw) ?? [];
    const score = scoreOf(answers);
    const passed = answers.length === NEMESIS_QUESTIONS.length && score >= NEMESIS_PASS;
    await keepDecision(cid, { name: candidate.name, boundTo: candidate.boundTo, source, score, passed, answers, at: new Date().toISOString() });
    console.log(`[nemesis-gate] ${candidate.name} (${source}): ${answers.length ? `${score}/${NEMESIS_QUESTIONS.length}` : 'unreadable reply'} — ${passed ? 'made a nemesis' : 'not a nemesis'}`);
    if (passed) await create();
    return passed;
  } catch (err) {
    logError('nemesis/gate', err);
    return false;
  }
}
