import { formatWorldTime } from 'shared';
import type { ChatPayload } from 'shared';
import { getConfig, readEntity, readEntityMeta, readManifest, readWorldMap, updateEntityMeta, updateEntityPart, writeEntityPart } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { planningStream } from '../planningProgress.ts';
import { audienceTracks, readChatContext, sceneFor, type ChatAudience } from '../partyGroups.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logError } from '../logger.ts';
import { toSlug } from '../combat/dice.ts';
import { buildNpcDigestPrompt } from './prompts.ts';

// Planning VDM, in small bites: an NPC_MET tag (Playing VDM) queues one pass that writes this NPC's
// entities/npc/<slug>/interactions.md from the chat log. NPC_REL tags move relationships.md. Session
// triage only reads both. See CLAUDE-README "NPC memory".

const CHAT_WINDOW = 60;
const DEBOUNCE_MS = 3000;
const DEFAULT_SCORE = 50;

/** Creates the NPC's folder with a stub profile when it has none yet; returns its slug. */
export async function ensureNpc(cid: string, npcName: string): Promise<string> {
  const slug = toSlug(npcName);
  if (!(await readEntity(cid, 'npc', slug))) await writeEntityPart(cid, 'npc', slug, 'profile', `# ${npcName}\n`);
  return slug;
}

/** relationships.md: `- Tobin: 62 — note` per party member; absent = neutral (50). Delta is clamped to 0–100 total. */
export async function applyNpcRel(cid: string, npcSlug: string, character: string, delta: number, note: string): Promise<void> {
  await updateEntityPart(cid, 'npc', npcSlug, 'relationships', cur => {
    const lines = (cur.trim() || '## Relationships').split('\n');
    const at = lines.findIndex(l => l.toLowerCase().startsWith(`- ${character.toLowerCase()}: `));
    const old = at === -1 ? DEFAULT_SCORE : parseInt(lines[at]!.slice(2 + character.length + 2), 10) || DEFAULT_SCORE;
    const line = `- ${character}: ${Math.max(0, Math.min(100, old + delta))} — ${note}`;
    if (at === -1) lines.push(line); else lines[at] = line;
    return `${lines.join('\n')}\n`;
  });
}

// ponytail: debounce keeps the last audience per NPC; two split groups hitting one NPC inside 3s
// share one pass. Per-audience queues if that ever shows up.
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; participants: Set<string> }>();

/** The DM's final line of a beat is appended to the chat log after its tags apply, so the pass waits a moment — and a
 * second tag for the same NPC inside that moment folds into the same pass. */
export function queueNpcDigest(cid: string, npcSlug: string, npcName: string, participants: string[], audience: ChatAudience): void {
  const key = `${cid}:${npcSlug}`;
  const entry = pending.get(key) ?? { timer: undefined as never, participants: new Set<string>() };
  clearTimeout(entry.timer);
  participants.forEach(p => entry.participants.add(p));
  entry.timer = setTimeout(() => {
    pending.delete(key);
    digestNpc(cid, npcSlug, npcName, [...entry.participants], audience).catch(err => logError('npcMemory:digest', err));
  }, DEBOUNCE_MS);
  pending.set(key, entry);
}

const headerOf = (block: string) => block.split('\n')[0]!;
/** Same conversation = same world day, place and company; the time of day moves as it goes on. */
const sameTalk = (a: string, b: string) => a.replace(/^### (Day \d+), [\d:]+ [AP]M/, '$1') === b.replace(/^### (Day \d+), [\d:]+ [AP]M/, '$1');

export async function digestNpc(cid: string, npcSlug: string, npcName: string, participants: string[], audience: ChatAudience): Promise<void> {
  const config = await getConfig();
  if (!hasFeatureProvider(config, 'sessionTriage')) return;
  const since = (await readEntityMeta(cid, 'npc', npcSlug)).lastDigestAt ?? 0;
  const fresh = (await readChatContext(cid, audience)).filter((m: ChatPayload) => m.timestamp > since).slice(-CHAT_WINDOW);
  if (!fresh.length) return;

  const manifest = await readManifest(cid);
  const scene = manifest ? await sceneFor(cid, manifest, await audienceTracks(cid, audience)) : null;
  const here = scene?.currentLocation;
  const place = here ? (await readWorldMap(cid))?.locations[here]?.name ?? here.replace(/-/g, ' ') : 'somewhere on the road';
  const header = `### ${formatWorldTime(manifest?.worldTimeSecs ?? 43200)} · ${place} · with ${participants.join(', ') || 'the party'}`;

  const log = (await readEntity(cid, 'npc', npcSlug, ['interactions'])) ?? '';
  const last = log.split(/^(?=### )/m).filter(b => b.startsWith('### ')).at(-1);
  const prior = last && sameTalk(headerOf(last), header) ? last.split('\n').slice(1).join('\n').trim() : null;

  const transcript = fresh.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  const raw = await planningStream(cid, 'npcDigest', `Remembering ${npcName}`, getFeatureProvider(config, 'sessionTriage'), buildNpcDigestPrompt(npcName, participants, transcript, prior));
  const { summary } = parseLlmJson<{ summary?: string }>(raw);
  if (!summary?.trim()) return;

  const block = `${header}\n${summary.trim()}\n`;
  await updateEntityPart(cid, 'npc', npcSlug, 'interactions', cur => {
    const blocks = (cur.trim() || '## Interactions').split(/^(?=### )/m);
    const tail = blocks.at(-1)!;
    if (tail.startsWith('### ') && sameTalk(headerOf(tail), header)) blocks.pop();
    return `${[...blocks.map(b => b.trimEnd()), block.trimEnd()].join('\n\n')}\n`;
  });
  await updateEntityMeta(cid, 'npc', npcSlug, m => { m.lastDigestAt = fresh.at(-1)!.timestamp; });
  console.log(`[npc] digested ${npcSlug}`);
}
