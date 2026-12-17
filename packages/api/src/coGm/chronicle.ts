import path from 'node:path';
import {
  CHRONICLE_KINDS, chronicleKey, type ChatPayload, type ChronicleIndex, type ChronicleKind, type ChronicleLink, type ChroniclePage,
  type ChronicleRef, type ChronicleSection, type GmRecordKind, type NemesisRecord, type Quest, pointsOfInterest,
} from 'shared';
import {
  QUEST_STATUSES, campaignDir, listCharacters, listEntitySlugs, placeNameKey, readCampaignFile, readEntity, readNemeses, readQuests, readWorldMap, slugify,
} from '@/storage.ts';
import { getTextStore } from '@/storage/index.ts';
import { parseFactionProfile, parseNpcProfile } from '@/worldProfiles.ts';
import type { GateDecision } from '@/nemesis/gate.ts';
import { listSettlements } from './settlements.ts';
import { listWorld } from './worldEntities.ts';
import { labelOf, readFrontmatter, readProfile, toBlocks, toSections, type LinkResolver } from './chronicleText.ts';

// The Chronicle (docs/CO-GM.md "Records and the Chronicle"): the GM's read-only view of everything on file as linked pages — people,
// factions, places, nemeses, heroes, quests and sessions — and the graph of how they connect. Built on each ask from the
// files play and triage already write; nothing is stored, so it can't drift. Links come from what's there: frontmatter
// connections, [[slug]] and [[NPC:Name]] links, an NPC's faction and place, a quest's giver and place, a nemesis's
// target, who an NPC has feelings about or talked with, and names said in a session or written in notes.

const ENTITY_KINDS = ['npc', 'faction', 'location'] as const;
/** A name this short isn't looked for in running text: too many false hits ("Ash", "Bo"). */
const MIN_MENTION = 4;
/** A session page shows at most this many of its lines. */
const SESSION_LINES = 400;

interface Entry {
  ref: ChronicleRef;
  /** Everything written about it, for finding the names it mentions. */
  text: string;
  /** Links its own fields give (faction, place, target…), before mentions. */
  fields: ChronicleLink[];
}

interface Campaign {
  entries: Map<string, Entry>;
  resolve: LinkResolver;
  /** The pages each page links to, worked out for all of them (backlinks are these reversed). */
  links: Map<string, ChronicleLink[]>;
  nemeses: NemesisRecord[];
  quests: Quest[];
  sessions: Map<string, ChatPayload[]>;
}

const titled = (slug: string) => slug.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** An entity's name: its frontmatter `name:`, its profile's `# Name`, else its slug's words. */
function nameIn(md: string | null, slug: string): string {
  const fm = md?.match(/^name:\s*(.+)$/m)?.[1]?.trim().replace(/^["'](.*)["']$/, '$1');
  const heading = md?.match(/^#\s+(.+)$/m)?.[1]?.trim();
  return fm || heading || titled(slug);
}

const sessionName = (file: string) => {
  const m = /^(\d{4}-\d{2}-\d{2})-(\d+)/.exec(file);
  return m ? `Session ${m[1]} #${Number(m[2])}` : file;
};

async function readSessions(cid: string): Promise<Map<string, ChatPayload[]>> {
  const dir = path.join(campaignDir(cid), 'sessions');
  const files = (await getTextStore().list(dir)).filter(f => f.endsWith('.json')).sort();
  const out = new Map<string, ChatPayload[]>();
  for (const f of files) {
    const raw = await getTextStore().get(path.join(dir, f));
    try { out.set(f.replace(/\.json$/, ''), raw ? JSON.parse(raw) as ChatPayload[] : []); } catch { out.set(f.replace(/\.json$/, ''), []); }
  }
  return out;
}

/** The nemeses, heroes, quests and sessions on file, by name: the folder tree lists all but the heroes too (gmFolders.ts). */
export async function listRecords(cid: string): Promise<Array<ChronicleRef & { kind: GmRecordKind | 'hero' }>> {
  const [nemeses, nemesisFiles, heroes, quests, sessions] = await Promise.all([
    readNemeses(cid), listEntitySlugs(cid, 'nemesis'), listCharacters(cid, { includeDead: true }), readQuests(cid, QUEST_STATUSES),
    getTextStore().list(path.join(campaignDir(cid), 'sessions')),
  ]);
  const named = new Map(nemeses.map(n => [n.id, n.name]));
  // On record, and any with only a file.
  const slugs = [...new Set([...named.keys(), ...nemesisFiles])];
  const nemesisRefs = await Promise.all(slugs.map(async id => ({ kind: 'nemesis' as const, id, name: named.get(id) ?? nameIn(await readEntity(cid, 'nemesis', id), id) })));
  return [
    ...nemesisRefs,
    ...heroes.map(h => ({ kind: 'hero' as const, id: h.id, name: h.name })),
    ...quests.map(q => ({ kind: 'quest' as const, id: q.id, name: q.name })),
    ...sessions.filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, '')).sort().map(id => ({ kind: 'session' as const, id, name: sessionName(id) })),
  ];
}

/** The window each place opens in: its settlement's, or the world map for a point of interest. */
async function placeWindows(cid: string): Promise<Map<string, 'settlement' | 'poi'>> {
  const [places, settlements, map] = await Promise.all([listWorld(cid, 'location'), listSettlements(cid), readWorldMap(cid)]);
  return new Map([
    ...pointsOfInterest(map, places, settlements).map(p => [p.slug, 'poi'] as const),
    ...settlements.map(s => [s.slug, 'settlement'] as const),
  ]);
}

async function load(cid: string): Promise<Campaign> {
  const [nemeses, quests, sessions, records, opens] = await Promise.all([
    readNemeses(cid), readQuests(cid, QUEST_STATUSES), readSessions(cid), listRecords(cid), placeWindows(cid),
  ]);
  const entries = new Map<string, Entry>();
  const add = (ref: ChronicleRef, text: string, fields: ChronicleLink[] = []) => entries.set(chronicleKey(ref), { ref, text, fields });

  // People, factions and places: every part of the file is read for mentions.
  const pending: Array<{ kind: (typeof ENTITY_KINDS)[number]; slug: string; md: string; profile: string }> = [];
  for (const kind of ENTITY_KINDS) {
    for (const slug of await listEntitySlugs(cid, kind)) {
      const [md, profile] = await Promise.all([readEntity(cid, kind, slug), readEntity(cid, kind, slug, ['profile'])]);
      pending.push({ kind, slug, md: md ?? '', profile: profile ?? '' });
      const at = kind === 'location' ? opens.get(slug) : undefined;
      add({ kind, id: slug, name: nameIn(profile || md, slug), ...(at ? { opens: at } : {}) }, md ?? '');
    }
  }
  // Nemeses, heroes, quests and sessions, each with what's written about it.
  const questText = new Map(quests.map(q => [q.id, [q.description, ...q.log.map(l => l.text)].join('\n')]));
  for (const ref of records) {
    add(ref, ref.kind === 'quest' ? questText.get(ref.id) ?? ''
      : ref.kind === 'session' ? (sessions.get(ref.id) ?? []).map(m => `${m.senderName}: ${m.text}`).join('\n')
        : (await readEntity(cid, ref.kind === 'hero' ? 'character' : 'nemesis', ref.kind === 'hero' ? slugify(ref.name) : ref.id)) ?? '');
  }

  // Lookups for links: by slug (each entity kind), by name, and by a place's loose name.
  const bySlug = new Map<string, ChronicleRef>();
  const byName = new Map<string, ChronicleRef>();
  const byPlace = new Map<string, ChronicleRef>();
  for (const { ref } of entries.values()) {
    if (ref.kind !== 'session' && ref.kind !== 'quest' && !bySlug.has(ref.id)) bySlug.set(ref.id, ref);
    if (ref.kind !== 'session' && !byName.has(ref.name.toLowerCase())) byName.set(ref.name.toLowerCase(), ref);
    if (ref.kind === 'location') byPlace.set(placeNameKey(ref.name), ref).set(placeNameKey(ref.id), ref);
  }
  for (const { ref } of entries.values()) if (ref.kind === 'hero' && !bySlug.has(slugify(ref.name))) bySlug.set(slugify(ref.name), ref);
  const resolve: LinkResolver = target => {
    const typed = /^(NPC|Location|Faction|Place|Person|Nemesis):\s*(.+)$/i.exec(target);
    const name = (typed ? typed[2]! : target).trim();
    return bySlug.get(name) ?? bySlug.get(slugify(name)) ?? byName.get(name.toLowerCase()) ?? byPlace.get(placeNameKey(name)) ?? null;
  };

  // Links a page's own fields give.
  const field = (key: string, ref: ChronicleRef | null, why: string) => { if (ref) entries.get(key)?.fields.push({ ref, why }); };
  for (const { kind, slug, md, profile } of pending) {
    const key = `${kind}/${slug}`;
    if (kind === 'npc') {
      const p = parseNpcProfile(profile);
      field(key, p.faction ? resolve(p.faction) : null, 'faction');
      field(key, p.foundAt ? resolve(p.foundAt) : null, 'found at');
    }
    if (kind === 'faction') {
      const f = parseFactionProfile(profile);
      field(key, f.seat ? resolve(f.seat) : null, 'seat');
      field(key, f.region ? resolve(f.region) : null, 'region');
    }
    const { scalars, lists } = readFrontmatter(md);
    for (const m of md.matchAll(/^\s+-?\s*entity:\s*(.+)$/gm)) field(key, resolve(m[1]!.trim().replace(/^["'](.*)["']$/, '$1')), 'connection');
    const placed = [...scalars.map(([k, v]) => [k, [v]] as [string, string[]]), ...lists];
    for (const [k, items] of placed) if (k === 'location' || k === 'region') for (const i of items) field(key, resolve(i), labelOf(k).toLowerCase());
    for (const m of md.matchAll(/^- ([^:\n]+):\s*-?\d+/gm)) field(key, resolve(m[1]!.trim()), 'feelings');
    for (const m of md.matchAll(/ with ([^\n]+)$/gm)) for (const n of m[1]!.split(/,\s*|\s+and\s+/)) field(key, byName.get(n.trim().toLowerCase()) ?? null, 'talked with');
  }
  for (const n of nemeses) field(`nemesis/${n.id}`, n.boundTo === 'party' ? null : resolve(n.boundTo), 'bound to');
  for (const q of quests) {
    field(`quest/${q.id}`, q.relatedNpc ? resolve(q.relatedNpc) : null, 'giver');
    field(`quest/${q.id}`, q.relatedLocation ? resolve(q.relatedLocation) : null, 'place');
  }

  // Every page's links: its fields, its [[...]] links, then names it mentions. One link per page it reaches, the most
  // telling reason kept.
  const mentionable = [...entries.values()].map(e => e.ref).filter(r => r.kind !== 'session' && r.name.length >= MIN_MENTION);
  const pattern = (name: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu');
  const patterns = new Map(mentionable.map(r => [chronicleKey(r), pattern(r.name)]));
  const links = new Map<string, ChronicleLink[]>();
  for (const [key, e] of entries) {
    const found = new Map<string, ChronicleLink>();
    const put = (l: ChronicleLink) => { const k = chronicleKey(l.ref); if (k !== key && !found.has(k)) found.set(k, l); };
    e.fields.forEach(put);
    for (const m of e.text.matchAll(/\[\[([^\]]+)\]\]/g)) { const ref = resolve(m[1]!.trim()); if (ref) put({ ref, why: 'linked' }); }
    for (const r of mentionable) if (patterns.get(chronicleKey(r))!.test(e.text)) put({ ref: r, why: e.ref.kind === 'session' ? 'in this session' : 'mentioned' });
    links.set(key, [...found.values()]);
  }
  return { entries, resolve, links, nemeses, quests, sessions };
}

/** Every page, and every link between two of them (the graph). */
export async function chronicleIndex(cid: string): Promise<ChronicleIndex> {
  const c = await load(cid);
  const pages = [...c.entries.values()].map(e => e.ref)
    .sort((a, b) => CHRONICLE_KINDS.indexOf(a.kind) - CHRONICLE_KINDS.indexOf(b.kind) || a.name.localeCompare(b.name));
  const edges = [...c.links].flatMap(([from, ls]) => ls.map(l => ({ from, to: chronicleKey(l.ref), why: l.why })));
  return { pages, edges };
}

const facts = (pairs: Array<[string, string | number | undefined | null]>): Array<[string, string]> =>
  pairs.filter((p): p is [string, string | number] => p[1] !== undefined && p[1] !== null && `${p[1]}`.trim() !== '').map(([k, v]) => [k, `${v}`]);

/** An entity's parts as sections, and its frontmatter as facts and lists. */
async function entitySections(cid: string, type: string, slug: string, resolve: LinkResolver) {
  const part = (p: string) => readEntity(cid, type, slug, [p]).then(s => s ?? '');
  const [profile, background, state, relationships, interactions, notes] = await Promise.all(
    ['profile', 'background', 'current-state', 'relationships', 'interactions', 'notes'].map(part));
  const prof = readProfile(profile!, resolve);
  const fm = readFrontmatter(notes!);
  const shown = new Set(['type', 'name', 'character', 'last_updated', 'connections']);
  const sections: ChronicleSection[] = [
    ...toSections(prof.rest, 'Profile', resolve),
    ...toSections(state!, 'Current state', resolve),
    ...toSections(background!, 'Background', resolve),
    ...toSections(relationships!, 'Relationships', resolve),
    ...toSections(interactions!, 'Conversations', resolve),
    ...fm.lists.filter(([k]) => !shown.has(k)).map(([k, items]) => ({ title: labelOf(k), blocks: toBlocks(items.map(i => `- ${i}`), resolve) })),
    ...toSections(fm.body, 'Notes', resolve),
  ];
  const updated = fm.scalars.find(([k]) => k === 'last_updated')?.[1];
  return { facts: [...prof.facts, ...fm.scalars.filter(([k]) => !shown.has(k)).map(([k, v]) => [labelOf(k), v] as [string, string]), ...facts([['Last updated', updated]])], sections };
}

/** One page, or null when there's no such page. */
export async function chroniclePage(cid: string, kind: ChronicleKind, id: string): Promise<ChroniclePage | null> {
  const c = await load(cid);
  const key = `${kind}/${id}`;
  const entry = c.entries.get(key);
  if (!entry) return null;
  const links = c.links.get(key) ?? [];
  const backlinks = [...c.links].flatMap(([from, ls]) => ls.filter(l => chronicleKey(l.ref) === key).map(l => ({ ref: c.entries.get(from)!.ref, why: l.why })));
  const page: ChroniclePage = { ref: entry.ref, facts: [], sections: [], links, backlinks };

  if (kind === 'npc' || kind === 'faction' || kind === 'location') {
    Object.assign(page, await entitySections(cid, kind, id, c.resolve));
  } else if (kind === 'nemesis') {
    const n = c.nemeses.find(r => r.id === id);
    const { facts: own, sections } = await entitySections(cid, 'nemesis', id, c.resolve);
    const raw = await readCampaignFile(cid, 'nemesis-gate.json');
    const decision = (raw ? JSON.parse(raw) as GateDecision[] : []).filter(d => slugify(d.name) === id).at(-1);
    page.facts = [...facts([
      ['Status', n?.status ?? 'not on record'], ['Bound to', n?.boundTo], ['Deaths', n ? `${n.deathCount}/3` : undefined],
      ['CR', n?.statBlock.cr], ['HP', n?.statBlock.hp], ['AC', n?.statBlock.ac],
      ['Gate', decision ? `${decision.score}/20${decision.passed ? '' : ' (not passed)'}` : undefined],
    ]), ...own.filter(([k]) => !['Status', 'Deaths', 'Death count', 'Bound to', 'BoundTo'].includes(k))];
    page.sections = [...sections, ...(decision ? [{
      title: 'Why it became a nemesis',
      blocks: toBlocks(decision.answers.filter(a => a.yes).map(a => `- Q${a.q}: ${a.why ?? 'yes'}`), c.resolve),
    }] : [])];
  } else if (kind === 'hero') {
    const hero = (await listCharacters(cid, { includeDead: true })).find(h => h.id === id)!;
    const { facts: own, sections } = await entitySections(cid, 'character', slugify(hero.name), c.resolve);
    page.facts = [...facts([['Species', hero.species], ['Class', hero.class], ['Level', hero.level]]), ...own];
    page.sections = sections;
  } else if (kind === 'quest') {
    const q = c.quests.find(x => x.id === id)!;
    page.facts = facts([['Status', q.status], ['Added', q.addedAt], ['When', q.when]]);
    page.sections = [
      { title: 'The job', blocks: toBlocks(q.description.split('\n'), c.resolve) },
      ...(q.posted ? [{ title: 'Posted as (what players read)', blocks: toBlocks([q.posted], c.resolve) }] : []),
      ...(q.log.length ? [{ title: 'Log', blocks: toBlocks(q.log.map(l => `- ${l.date}: ${l.text}`), c.resolve) }] : []),
    ].filter(s => s.blocks.length);
  } else if (kind === 'session') {
    const log = c.sessions.get(id) ?? [];
    const next = [...c.sessions.keys()].sort().find(f => f > id);
    const ends = log.at(-1)?.timestamp ?? 0;
    const nextStarts = next ? c.sessions.get(next)?.[0]?.timestamp ?? Infinity : Infinity;
    // The Virtual DM's notes carry no session: those written after this session's last line and before the next's first.
    const notesRaw = await readCampaignFile(cid, 'notes.json');
    const notes = (notesRaw ? JSON.parse(notesRaw) as Array<{ text: string; authorName?: string; timestamp: number }> : [])
      .filter(n => n.authorName === 'Virtual DM' && n.timestamp >= ends && n.timestamp < nextStarts);
    const speakers = [...new Set(log.map(m => m.senderName))];
    page.facts = facts([['Lines', log.length], ['Who spoke', speakers.join(', ')],
      ['From', log[0] ? new Date(log[0].timestamp).toLocaleString() : undefined], ['To', log.at(-1) ? new Date(log.at(-1)!.timestamp).toLocaleString() : undefined]]);
    page.sections = [
      ...(notes.length ? [{ title: "The Virtual DM's notes", blocks: toBlocks(notes.map(n => `- ${n.text}`), c.resolve) }] : []),
      ...(log.length ? [{ title: log.length > SESSION_LINES ? `The log (last ${SESSION_LINES} lines)` : 'The log',
        blocks: toBlocks(log.slice(-SESSION_LINES).map(m => `- ${m.senderName}: ${m.text}`), c.resolve) }] : []),
    ];
  }
  return page;
}
