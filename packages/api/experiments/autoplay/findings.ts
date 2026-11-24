// Autoplay findings (docs/AUTOPLAY-PLAN.md): what a detector or the judge flags, the report a run writes, and the
// known.json ledger that keeps a flagged-and-triaged signature from being raised again every run.
import fs from 'node:fs/promises';
import path from 'node:path';

export type Severity = 'bug' | 'risk' | 'judge';

export interface Finding {
  detector: string;
  severity: Severity;
  /** Index into the session's chat log, when the finding sits on one message. */
  msgIndex?: number;
  /** Stable across runs for the same issue — what the ledger keys on. No timestamps or run ids in it. */
  signature: string;
  summary: string;
  evidence?: string;
  /** Whose problem it is: the game's (the default — detectors, the judge) or the test harness's (the bot looping, the
   * runner). Harness findings are never game bugs to fix. */
  source?: 'game' | 'harness';
}

export type LedgerStatus = 'open' | 'intentional' | 'fixed';
export type Ledger = Record<string, { status: LedgerStatus; note?: string }>;

export const AUTOPLAY_DIR = path.resolve(import.meta.dirname, '../../storage/autoplay');
const LEDGER = path.join(AUTOPLAY_DIR, 'known.json');

export async function readLedger(): Promise<Ledger> {
  try { return JSON.parse(await fs.readFile(LEDGER, 'utf8')) as Ledger; } catch { return {}; }
}

/** Writes findings.jsonl + report.md into `dir`. New signatures go into the ledger as open; an open or intentional
 * one is listed under "Already known", never raised again; a fixed one firing again is raised and reopened. */
export async function writeReport(dir: string, title: string, findings: Finding[], notes: string[] = []): Promise<{ fresh: Finding[]; known: Finding[] }> {
  await fs.mkdir(dir, { recursive: true });
  const ledger = await readLedger();
  // A "fixed" finding that fires again is a regression: raised as new, and reopened.
  const isKnown = (f: Finding) => ledger[f.signature] && ledger[f.signature]!.status !== 'fixed';
  const fresh = findings.filter(f => !isKnown(f)).map(f => ledger[f.signature]?.status === 'fixed' ? { ...f, summary: `REGRESSED (was fixed) — ${f.summary}` } : f);
  const known = findings.filter(isKnown);
  await fs.writeFile(path.join(dir, 'findings.jsonl'), findings.map(f => JSON.stringify(f)).join('\n') + (findings.length ? '\n' : ''));
  const line = (f: Finding) => `- **${f.severity}** \`${f.detector}\`${f.msgIndex !== undefined ? ` msg ${f.msgIndex}` : ''} — ${f.summary}${f.evidence ? `\n  > ${f.evidence.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
  const order: Severity[] = ['bug', 'risk', 'judge'];
  const md = [
    `# ${title}`, '',
    ...notes.map(n => `- ${n}`), ...(notes.length ? [''] : []),
    `## New game findings (${fresh.filter(f => f.source !== 'harness').length})`, '',
    ...order.flatMap(s => fresh.filter(f => f.source !== 'harness' && f.severity === s).map(line)),
    '', `## New harness findings (${fresh.filter(f => f.source === 'harness').length})`, '',
    ...fresh.filter(f => f.source === 'harness').map(line),
    '', `## Already known (${known.length})`, '',
    ...known.map(f => `${line(f)} _(${ledger[f.signature]!.status})_`),
    '',
  ].join('\n');
  await fs.writeFile(path.join(dir, 'report.md'), md);
  // A stub run's findings are about the stub, not the game: reported, never remembered.
  if (process.env.LLM_STUB === '1') return { fresh, known };
  for (const f of fresh) ledger[f.signature] = { status: 'open' };
  await fs.mkdir(AUTOPLAY_DIR, { recursive: true });
  await fs.writeFile(LEDGER, JSON.stringify(ledger, null, 2));
  return { fresh, known };
}
