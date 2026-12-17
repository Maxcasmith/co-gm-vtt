import path from 'path';
import { GM_WORLD_FIELDS, GM_WORLD_KINDS, LORE_SECTIONS, type GmFormOf, type GmWorldEntity, type GmWorldKind, type GmWorldListing, type LoreSection } from 'shared';
import { entityDir, listEntitySlugs, readEntity, readEntityMeta, updateEntityMeta, updateEntityPart, writeEntityPart } from '../storageEntities.ts';
import { npcPortrait } from '../npcPortrait.ts';
import { isFaceUrl } from '../npcFaces.ts';
import { uploadUrl } from '../storageArenas.ts';
import { readCampaignFile, readQuests, readWorldMap, updateWorldMap } from '../storageWorld.ts';
import { getWorldMeta, updateCampaignFile } from '../storage.ts';
import { getTextStore } from '../storage/index.ts';
import { toSlug } from '../combat/dice.ts';
import { parseFactionProfile, parseNpcProfile, parsePlaceProfile, renderFactionProfile, renderNpcProfile, renderPlaceProfile } from '../worldProfiles.ts';
import { GmRefusal } from './refusal.ts';

// The GM's world editors on disk (docs/CO-GM.md, chunk 3): NPCs, places and factions as the same entity files the
// Planning VDM writes (worldProfiles.ts renders both), their free notes as the entity's notes part, and the lore as
// world.md's sections. An NPC's place lists them under People here, as world gen does; nothing else is deleted while
// another entity or a quest still points at it.

const MAX_FIELD = 5000;
const MAX_NOTES = 20000;
const PARSE: { [K in GmWorldKind]: (md: string) => GmFormOf[K] } = { npc: parseNpcProfile, faction: parseFactionProfile, location: parsePlaceProfile };
const RENDER: { [K in GmWorldKind]: (f: GmFormOf[K]) => string } = { npc: renderNpcProfile, faction: renderFactionProfile, location: renderPlaceProfile };

export function worldKind(kind: unknown): GmWorldKind {
  const k = GM_WORLD_KINDS.find(x => x === kind);
  if (!k) throw new GmRefusal('Pick people, places or factions');
  return k;
}

const profileKey = (cid: string, kind: string, slug: string, part = 'profile') => path.join(entityDir(cid, kind, slug), `${part}.md`);
const readProfile = (cid: string, kind: string, slug: string) => getTextStore().get(profileKey(cid, kind, slug));

export async function listWorld(cid: string, kind: GmWorldKind): Promise<GmWorldListing[]> {
  const slugs = await listEntitySlugs(cid, kind).catch(() => [] as string[]);
  const rows = await Promise.all(slugs.map(async slug => {
    const md = await readProfile(cid, kind, slug);
    if (md === null) return null;
    const form = PARSE[kind](md) as { name: string; in?: string; role?: string; faction?: string; foundAt?: string };
    const meta = kind === 'location' ? {} : await readEntityMeta(cid, kind, slug);
    const portrait = kind === 'npc' ? meta.portrait : undefined;
    const colour = kind === 'faction' ? meta.colour : undefined;
    return {
      kind, slug, name: form.name || slug, ...(form.in ? { in: form.in } : {}),
      ...(form.role ? { role: form.role } : {}), ...(form.faction ? { faction: form.faction } : {}), ...(portrait ? { portrait } : {}),
      ...(kind === 'npc' && form.foundAt ? { foundAt: form.foundAt } : {}),
      ...(colour ? { colour } : {}),
    };
  }));
  return rows.filter((r): r is GmWorldListing => !!r).sort((a, b) => a.name.localeCompare(b.name));
}

export async function readWorld<K extends GmWorldKind>(cid: string, kind: K, slug: string): Promise<GmWorldEntity<K> | null> {
  if (!(await listEntitySlugs(cid, kind).catch(() => [] as string[])).includes(slug)) return null;
  const md = await readProfile(cid, kind, slug);
  if (md === null) return null;
  const meta = kind === 'location' ? {} : await readEntityMeta(cid, kind, slug);
  const colour = kind === 'faction' ? meta.colour : undefined;
  const portrait = kind === 'npc' ? meta.portrait : undefined;
  return { kind, slug, form: { ...PARSE[kind](md), ...(colour ? { colour } : {}), ...(portrait ? { portrait } : {}) }, notes: (await getTextStore().get(profileKey(cid, kind, slug, 'notes'))) ?? '' };
}

/** The form as sent, checked field by field: every field text, none too long, a name. */
function formOf<K extends GmWorldKind>(kind: K, raw: unknown): GmFormOf[K] {
  const f = (raw ?? {}) as Record<string, unknown>;
  for (const k of GM_WORLD_FIELDS[kind] as readonly string[]) {
    if (typeof f[k] !== 'string') throw new GmRefusal('Fill in every field (leave it empty if it has nothing)');
    if ((f[k] as string).length > MAX_FIELD) throw new GmRefusal(`Write each field in up to ${MAX_FIELD} characters`);
  }
  if (kind === 'location' && (!Array.isArray(f.people) || f.people.some(p => typeof p !== 'string'))) throw new GmRefusal('Fill in every field (leave it empty if it has nothing)');
  if (!(f.name as string).trim()) throw new GmRefusal('Give it a name');
  const form = Object.fromEntries((GM_WORLD_FIELDS[kind] as readonly string[]).map(k => [k, k === 'extra' ? f[k] : (f[k] as string).trim()]));
  return (kind === 'location' ? { ...form, people: f.people } : form) as GmFormOf[K];
}

/** A slug for a new entity of this kind: its name's, numbered when that's taken. */
async function freshSlug(cid: string, kind: GmWorldKind, name: string): Promise<string> {
  const taken = new Set(await listEntitySlugs(cid, kind).catch(() => [] as string[]));
  const base = toSlug(name) || kind;
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** Adds the NPC to, or takes them off, a place's People here. */
async function setPresent(cid: string, place: string, npc: string, here: boolean): Promise<void> {
  if (!(await readProfile(cid, 'location', place))) return;
  await updateEntityPart(cid, 'location', place, 'profile', md => {
    const p = parsePlaceProfile(md);
    const people = p.people.filter(s => s !== npc);
    return renderPlaceProfile({ ...p, people: here ? [...people, npc] : people });
  });
}

export interface WorldSave { slug?: unknown; form?: unknown; notes?: unknown }

/** Writes the entity — new, or over `slug` — and returns its slug. A person saved over keeps the Found at they have:
 * only `placing` (put in a building or on a map, npcHomes.ts) moves them (Max, 2026-12-11). */
export async function saveWorld(cid: string, kind: GmWorldKind, save: WorldSave, { placing = false } = {}): Promise<string> {
  const form = formOf(kind, save.form);
  const colour = kind === 'faction' ? (save.form as { colour?: unknown } | null)?.colour : undefined;
  if (colour !== undefined && colour !== '' && !(typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour))) throw new GmRefusal('Pick a colour');
  // An NPC's picture: one of the face sets, or an image uploaded to this game (arenaRoutes.ts) — never a URL off-site.
  const portrait = kind === 'npc' ? (save.form as { portrait?: unknown } | null)?.portrait : undefined;
  const uploaded = (src: string) => src.startsWith(uploadUrl(cid, '')) && /^[0-9a-f-]{36}\.webp$/.test(src.slice(uploadUrl(cid, '').length));
  if (portrait !== undefined && portrait !== '' && !(typeof portrait === 'string' && (isFaceUrl(portrait) || uploaded(portrait)))) throw new GmRefusal('Upload the picture first');
  if (save.notes !== undefined && (typeof save.notes !== 'string' || save.notes.length > MAX_NOTES)) throw new GmRefusal(`Keep the notes to ${MAX_NOTES} characters`);
  const places = new Set(await listEntitySlugs(cid, 'location').catch(() => [] as string[]));
  const refs = kind === 'npc' ? [(form as GmFormOf['npc']).foundAt] : kind === 'faction' ? [(form as GmFormOf['faction']).region, (form as GmFormOf['faction']).seat] : [(form as GmFormOf['location']).in];
  for (const r of refs) if (r && !places.has(r)) throw new GmRefusal(`No such place: ${r}`);
  if (kind === 'location') {
    const npcs = new Set(await listEntitySlugs(cid, 'npc').catch(() => [] as string[]));
    for (const p of (form as GmFormOf['location']).people) if (!npcs.has(p)) throw new GmRefusal(`No such person: ${p}`);
  }
  let slug: string;
  let was: string | null = null;
  let old: GmWorldEntity<'npc'> | null = null;
  if (save.slug === undefined || save.slug === null || save.slug === '') slug = await freshSlug(cid, kind, form.name);
  else {
    const prev = typeof save.slug === 'string' ? await readWorld(cid, kind, save.slug) : null;
    if (!prev) throw new GmRefusal('No such entry to save over');
    slug = prev.slug;
    if (kind === 'npc') {
      old = prev as GmWorldEntity<'npc'>; was = old.form.foundAt;
      if (!placing) (form as GmFormOf['npc']).foundAt = was;
    }
  }
  await writeEntityPart(cid, kind, slug, 'profile', RENDER[kind](form));
  if (typeof save.notes === 'string') await writeEntityPart(cid, kind, slug, 'notes', save.notes);
  if (kind === 'faction') await updateEntityMeta(cid, kind, slug, m => { if (colour) m.colour = (colour as string).toLowerCase(); else delete m.colour; });
  if (kind === 'npc') {
    // Their face from the face sets, as world gen gives one (npcPortrait.ts) — picked again when race or gender changed.
    const n = form as GmFormOf['npc'];
    // An uploaded picture stays: the GM chose it. A face is picked again when race or gender changed, or the upload went.
    if (typeof portrait === 'string' && portrait) await updateEntityMeta(cid, 'npc', slug, m => { m.portrait = portrait; });
    else if (portrait === '' || (old && !uploaded(old.form.portrait ?? '') && (old.form.race !== n.race || old.form.gender !== n.gender))) {
      await updateEntityMeta(cid, 'npc', slug, m => { delete m.portrait; });
    }
    await npcPortrait(cid, slug);
    const now = n.foundAt;
    if (was && was !== now) await setPresent(cid, was, slug, false);
    if (now) await setPresent(cid, now, slug, true);
  }
  // A place on the world map keeps its own copy of the name: renamed here, renamed there too.
  if (kind === 'location' && (await readWorldMap(cid))?.locations[slug]?.name !== undefined) {
    const name = form.name;
    await updateWorldMap(cid, map => { const pin = map.locations[slug]; if (pin && pin.name !== name) pin.name = name; });
  }
  return slug;
}

/** What still points at the entity: another entity's text (an NPC's place listing them aside), an NPC in the faction,
 * a quest. */
async function linksTo(cid: string, kind: GmWorldKind, slug: string, name: string): Promise<string[]> {
  const out: string[] = [];
  for (const k of [...GM_WORLD_KINDS, 'nemesis']) {
    for (const s of await listEntitySlugs(cid, k).catch(() => [] as string[])) {
      if (k === kind && s === slug) continue;
      const md = await readEntity(cid, k, s);
      if (!md) continue;
      const text = kind === 'npc' ? md.split('\n').filter(l => !l.startsWith('**People here:**')).join('\n') : md;
      const profile = (await readProfile(cid, k, s)) ?? '';
      const member = kind === 'faction' && k === 'npc' && parseNpcProfile(profile).faction.toLowerCase() === name.toLowerCase();
      if (text.includes(`[[${slug}]]`) || member) out.push(parseNpcProfile(profile).name || s);
    }
  }
  const quests = await readQuests(cid, ['undiscovered', 'open', 'resolved', 'failed']);
  for (const q of quests) if (q.relatedNpc === slug || q.relatedLocation === slug) out.push(`quest ${q.name}`);
  if (kind === 'location' && (await readWorldMap(cid))?.locations[slug]) out.push('the world map');
  return out;
}

export async function deleteWorld(cid: string, kind: GmWorldKind, slug: string): Promise<void> {
  const got = await readWorld(cid, kind, slug);
  if (!got) throw new GmRefusal('No such entry');
  const links = await linksTo(cid, kind, slug, got.form.name);
  if (links.length) throw new GmRefusal(`Still linked from: ${links.join(', ')}. Change those first`);
  if (kind === 'npc') {
    for (const place of await listEntitySlugs(cid, 'location').catch(() => [] as string[])) {
      const md = await readProfile(cid, 'location', place);
      if (md && parsePlaceProfile(md).people.includes(slug)) await setPresent(cid, place, slug, false);
    }
  }
  await getTextStore().deletePrefix(entityDir(cid, kind, slug));
}

// ── Lore: world.md's sections ────────────────────────────────────────────────────────────────────────────────────

interface Section { heading: string; body: string }
/** world.md as its head (the title and anything before the first section) and its sections. */
function sectionsOf(md: string): { head: string; sections: Section[] } {
  const parts = md.split(/^## /m);
  return {
    head: parts[0]!.trimEnd(),
    sections: parts.slice(1).map(p => { const nl = p.indexOf('\n'); return nl < 0 ? { heading: p.trim(), body: '' } : { heading: p.slice(0, nl).trim(), body: p.slice(nl + 1).trim() }; }),
  };
}

export async function readLore(cid: string): Promise<Record<LoreSection, string>> {
  const { sections } = sectionsOf((await readCampaignFile(cid, 'world.md')) ?? '');
  return Object.fromEntries(LORE_SECTIONS.map(s => [s, sections.find(x => x.heading === s)?.body ?? ''])) as Record<LoreSection, string>;
}

export async function writeLore(cid: string, section: unknown, text: unknown): Promise<void> {
  const s = LORE_SECTIONS.find(x => x === section);
  if (!s) throw new GmRefusal('No such lore section');
  if (typeof text !== 'string' || text.length > MAX_NOTES) throw new GmRefusal(`Keep a section to ${MAX_NOTES} characters`);
  const title = `# ${(await getWorldMeta(cid))?.name ?? 'World'}`;
  await updateCampaignFile(cid, 'world.md', current => {
    const { head, sections } = sectionsOf(current ?? title);
    const at = sections.findIndex(x => x.heading === s);
    if (at >= 0) sections[at] = { heading: s, body: text.trim() };
    else {
      // Before the first later section of ours, so the tabs' order holds.
      const later = LORE_SECTIONS.slice(LORE_SECTIONS.indexOf(s) + 1);
      const next = sections.findIndex(x => (later as readonly string[]).includes(x.heading));
      sections.splice(next < 0 ? sections.length : next, 0, { heading: s, body: text.trim() });
    }
    return `${head || title}\n\n${sections.map(x => `## ${x.heading}\n${x.body}\n`).join('\n')}`;
  });
}
