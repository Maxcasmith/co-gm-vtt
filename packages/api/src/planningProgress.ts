// Live progress of the Planning VDM's model calls, per campaign. Every Planning call streams through
// `planningStream` (never a whole-reply completion): a big reply can't sit behind one long wait, and
// the create screen / lobby Progress tab show each call in flight with a progress bar and time left.
// Sizes and durations per kind of call are learned as calls finish (planning-stats.json).
import { EventEmitter } from 'node:events';
import type { PlanningEvent, PlanningStream, WorldBuildProgress } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';
import { getTextStore } from './storage/index.ts';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { logError } from './logger.ts';
import { withUsageTags } from './usage.ts';

const STATS_KEY = 'planning-stats.json';
const TAIL = 600;
const EMA = 0.3;

// ponytail: hand-set starting guesses (chars include streamed thinking) from the Laterbase notes —
// ~12k output tokens a region's lore, rooms 30s–7.5min. Each kind's real average replaces its guess.
const DEFAULT_STATS: Record<string, { chars: number; secs: number }> = {
  worldSeed: { chars: 12000, secs: 150 },
  regionsFrame: { chars: 18000, secs: 240 },
  regionSettlements: { chars: 10000, secs: 180 },
  regionLore: { chars: 16000, secs: 240 },
  settlementLore: { chars: 14000, secs: 300 },
  seedSettlement: { chars: 16000, secs: 180 },
  worldLore: { chars: 12000, secs: 240 },
  sites: { chars: 6000, secs: 120 },
  worldState: { chars: 8000, secs: 120 },
};
const FALLBACK_STATS = { chars: 6000, secs: 90 };

interface Live extends PlanningStream { tail: string }
interface Hub { streams: Map<number, Live>; world: WorldBuildProgress | null; events: EventEmitter }

const hubs = new Map<string, Hub>();
let nextId = 1;
let stats: Record<string, { chars: number; secs: number }> | null = null;
const saveStats = serialized();

function hub(slug: string): Hub {
  let h = hubs.get(slug);
  if (!h) { h = { streams: new Map(), world: null, events: new EventEmitter() }; h.events.setMaxListeners(0); hubs.set(slug, h); }
  return h;
}

async function loadStats(): Promise<Record<string, { chars: number; secs: number }>> {
  if (stats) return stats;
  try {
    const raw = await getTextStore().get(STATS_KEY);
    stats = raw ? JSON.parse(raw) as Record<string, { chars: number; secs: number }> : {};
  } catch (err) { logError('planningProgress:loadStats', err); stats = {}; }
  return stats;
}

function expected(kind: string): { chars: number; secs: number } {
  return stats?.[kind] ?? DEFAULT_STATS[kind] ?? FALLBACK_STATS;
}

async function learn(kind: string, chars: number, secs: number): Promise<void> {
  const s = await loadStats();
  const prev = s[kind] ?? DEFAULT_STATS[kind];
  s[kind] = prev
    ? { chars: Math.round(prev.chars + EMA * (chars - prev.chars)), secs: Math.round(prev.secs + EMA * (secs - prev.secs)) }
    : { chars, secs: Math.round(secs) };
  await saveStats(() => getTextStore().put(STATS_KEY, JSON.stringify(s, null, 2)));
}

function emit(slug: string, evt: PlanningEvent): void {
  hub(slug).events.emit('event', evt);
}

const view = (s: Live): PlanningStream => ({ ...s });

/** The same event without the streamed text — for viewers who mustn't see DM secrets (players in
 * the lobby, outside development). */
export function withoutText(evt: PlanningEvent): PlanningEvent {
  if (evt.type === 'token') { const { text: _text, ...rest } = evt; return rest; }
  const strip = ({ tail: _tail, ...rest }: PlanningStream): PlanningStream => rest;
  if (evt.type === 'start') return { ...evt, stream: strip(evt.stream) };
  if (evt.type === 'snapshot') return { ...evt, streams: evt.streams.map(strip) };
  return evt;
}

/** One Planning call, streamed and shown live. Returns the full answer (thinking excluded). */
export async function planningStream(slug: string, kind: string, label: string, provider: StoryProviderAdapter, prompt: string): Promise<string> {
  await loadStats();
  const { chars: expectedChars, secs: expectedSecs } = expected(kind);
  const s: Live = { id: nextId++, label, chars: 0, expectedChars, expectedSecs, startedAt: Date.now(), tail: '' };
  hub(slug).streams.set(s.id, s);
  emit(slug, { type: 'start', stream: view(s) });
  let ok = false;
  try {
    const text = await withUsageTags({ campaign: slug, kind }, () => provider.stream(prompt, t => {
      s.chars += t.length;
      s.tail = (s.tail + t).slice(-TAIL);
      emit(slug, { type: 'token', id: s.id, chars: t.length, text: t });
    }));
    ok = true;
    return text;
  } finally {
    hub(slug).streams.delete(s.id);
    emit(slug, { type: 'end', id: s.id });
    // Only real, finished calls teach the estimate: a failed call's size says nothing about its kind,
    // and self-check campaigns answer with canned replies.
    if (ok && s.chars && !slug.startsWith('__selfcheck')) void learn(kind, s.chars, (Date.now() - s.startedAt) / 1000).catch(err => logError('planningProgress:learn', err));
  }
}

/** Average seconds a call of this kind takes — for whole-build estimates. */
export async function expectedSecs(kind: string): Promise<number> {
  await loadStats();
  return expected(kind).secs;
}

/** The world build's overall progress; null once it's finished. */
export function setWorldProgress(slug: string, world: WorldBuildProgress | null): void {
  hub(slug).world = world;
  emit(slug, { type: 'world', world });
}

/** Current state, then every event after it, until the returned unsubscribe is called. */
export function subscribePlanning(slug: string, onEvent: (evt: PlanningEvent) => void): () => void {
  const h = hub(slug);
  onEvent({ type: 'snapshot', streams: [...h.streams.values()].map(view), world: h.world });
  h.events.on('event', onEvent);
  return () => { h.events.off('event', onEvent); };
}
