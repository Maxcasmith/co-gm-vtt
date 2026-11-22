// Session audit (docs/AUTOPLAY-PLAN.md, phase 1): runs every detector over one session and writes a report. No model
// calls. From packages/api:
//   npx tsx experiments/autoplay/audit.ts <campaign> [session-id|live]
// Default session: the newest file in sessions/ (or the live chat.json when it's newer and not empty). Report:
// storage/autoplay/audit-<campaign>-<session>/report.md + findings.jsonl; triage statuses in storage/autoplay/known.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChatPayload } from 'shared';
import { runDetectors, type AuditContext, type AuditLocation, type AuditNpc, type AuditQuest } from './detectors.ts';
import { AUTOPLAY_DIR, writeReport, type Finding } from './findings.ts';

const API = path.resolve(import.meta.dirname, '../..');
const STORAGE = path.join(API, 'storage');

const readJson = async <T>(file: string): Promise<T | undefined> => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) as T; } catch { return undefined; }
};
const dirs = async (dir: string) => (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory()).map(d => d.name);
const heading = (md: string | undefined) => md?.match(/^# (.+)$/m)?.[1]?.trim();

async function loadChat(campaignDir: string, session?: string): Promise<{ id: string; chat: ChatPayload[] }> {
  if (session === 'live') return { id: 'live', chat: (await readJson<ChatPayload[]>(path.join(campaignDir, 'chat.json'))) ?? [] };
  const files = (await fs.readdir(path.join(campaignDir, 'sessions')).catch(() => [] as string[])).filter(f => f.endsWith('.json')).sort();
  const pick = session ? `${session.replace(/\.json$/, '')}.json` : files.at(-1);
  const live = (await readJson<ChatPayload[]>(path.join(campaignDir, 'chat.json'))) ?? [];
  const archived = pick ? (await readJson<ChatPayload[]>(path.join(campaignDir, 'sessions', pick))) ?? [] : [];
  if (!session && live.length && (live.at(-1)!.timestamp > (archived.at(-1)?.timestamp ?? 0))) return { id: 'live', chat: live };
  if (!pick) throw new Error(`no sessions in ${campaignDir}`);
  return { id: pick.replace(/\.json$/, ''), chat: archived };
}

const localDate = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** The day-log lines between `from` and `to` (epoch ms). A line without its own stamp (a stack trace, a logged reply's
 * text) takes the stamp of the line before it. */
export async function loadLog(from: number, to: number, logDir = path.join(STORAGE, 'logs')): Promise<{ at: number; line: string }[]> {
  const days = new Set<string>();
  for (let t = from; t <= to + 86400000; t += 86400000) if (t <= to) days.add(localDate(t));
  days.add(localDate(to));
  const out: { at: number; line: string }[] = [];
  for (const day of [...days].sort()) {
    const raw = await fs.readFile(path.join(logDir, `${day}.log`), 'utf8').catch(() => '');
    let at = 0;
    for (const line of raw.split(/\r?\n/)) {
      const hms = line.match(/^\[\w+ (\d{2}):(\d{2}):(\d{2})\]/);
      if (hms) at = new Date(`${day}T${hms[1]}:${hms[2]}:${hms[3]}`).getTime();
      if (at >= from && at <= to && line) out.push({ at, line });
    }
  }
  return out;
}

async function effectTypes(): Promise<Set<string>> {
  const src = await fs.readFile(path.join(API, 'src/tag-processor.ts'), 'utf8');
  return new Set([...src.matchAll(/\{ type: '([a-z_]+)'/g)].map(m => m[1]!));
}

async function loadQuests(dir: string): Promise<AuditQuest[]> {
  const out: AuditQuest[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await loadQuests(p));
    else if (e.name.endsWith('.json')) {
      const q = await readJson<Partial<AuditQuest>>(p);
      if (q?.id && q.name) out.push({ id: q.id, name: q.name, description: q.description ?? '', status: q.status ?? 'unknown' });
    }
  }
  return out;
}

export async function buildContext(cid: string, chat: ChatPayload[], logDir?: string, key = cid): Promise<AuditContext> {
  const campaignDir = path.join(STORAGE, 'campaigns', cid);
  const npcs: AuditNpc[] = [];
  for (const slug of await dirs(path.join(campaignDir, 'entities/npc'))) {
    const name = heading(await fs.readFile(path.join(campaignDir, 'entities/npc', slug, 'profile.md'), 'utf8').catch(() => undefined));
    if (name) npcs.push({ slug, name });
  }
  const locations: AuditLocation[] = [];
  for (const slug of await dirs(path.join(campaignDir, 'entities/location'))) {
    const dir = path.join(campaignDir, 'entities/location', slug);
    const name = heading(await fs.readFile(path.join(dir, 'profile.md'), 'utf8').catch(() => undefined));
    const hasBoard = await fs.access(path.join(dir, 'missive-board.md')).then(() => true, () => false);
    if (name) locations.push({ slug, name, hasBoard });
  }
  const first = chat[0]?.timestamp ?? Date.now(), last = chat.at(-1)?.timestamp ?? first;
  const world = await readJson<{ worldTimeSecs?: number }>(path.join(campaignDir, 'manifest.json'));
  return {
    cid, key, chat, npcs, locations,
    quests: await loadQuests(path.join(campaignDir, 'quests')),
    log: await loadLog(first - 60_000, last + 120_000, logDir),
    effectTypes: await effectTypes(),
    ...(world?.worldTimeSecs !== undefined ? { worldEndSecs: world.worldTimeSecs } : {}),
  };
}

/** Audits one session; returns the findings and where the report went. `extra` are findings the caller already has
 * (a bot run's stalls, the judge's). */
export async function audit(cid: string, session?: string, extra: Finding[] = [], outDir?: string, notes: string[] = [], key = cid): Promise<{ dir: string; findings: Finding[]; fresh: Finding[] }> {
  const { id, chat } = await loadChat(path.join(STORAGE, 'campaigns', cid), session);
  const findings = [...runDetectors(await buildContext(cid, chat, undefined, key)), ...extra];
  const dir = outDir ?? path.join(AUTOPLAY_DIR, `audit-${cid}-${id}`);
  const { fresh } = await writeReport(dir, `Audit — ${cid} / ${id}`, findings, [...notes, `${chat.length} chat messages`]);
  return { dir, findings, fresh };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cid, session] = process.argv.slice(2);
  if (!cid) { console.error('usage: audit.ts <campaign> [session-id|live]'); process.exit(1); }
  const { dir, findings, fresh } = await audit(cid, session);
  console.log(`${findings.length} finding(s), ${fresh.length} new — ${path.join(dir, 'report.md')}`);
  for (const f of findings) console.log(`  ${f.severity.padEnd(5)} ${f.detector.padEnd(18)} ${f.msgIndex ?? ''}\t${f.summary}`);
}
