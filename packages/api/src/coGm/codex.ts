import { GM_WORLD_KINDS, LORE_SECTIONS, type CodexEntry, type CodexKey, type CodexReveals, type GmFormOf, type GmWorldKind } from 'shared';
import { io, playerCharIds, playerSocketIds } from '../state.ts';
import { listCharacters, updateCampaignFile } from '../storage.ts';
import { readCampaignFile } from '../storageWorld.ts';
import { readEntityMeta } from '../storageEntities.ts';
import { logError } from '../logger.ts';
import { readLore, readWorld } from './worldEntities.ts';
import { GmRefusal } from './refusal.ts';

// The players' codex in a co-GM game (docs/CO-GM.md, chunk 3): codex.json says who knows each entry; a player is sent
// only the entries they know, and of those only the public lines picked here. Nothing else of a profile is ever read
// into an entry — a secret, motive, DM notes, notes, the background part and a faction's plans stay the GM's.

const FILE = 'codex.json';

export async function readCodex(cid: string): Promise<CodexReveals> {
  const raw = await readCampaignFile(cid, FILE);
  try { return raw ? JSON.parse(raw) as CodexReveals : {}; } catch { return {}; }
}

type Parsed = { kind: GmWorldKind; slug: string } | { kind: 'lore'; section: (typeof LORE_SECTIONS)[number] };
function parseKey(key: unknown): Parsed | null {
  if (typeof key !== 'string') return null;
  const m = /^([a-z]+)\/(.+)$/.exec(key);
  if (!m) return null;
  if (m[1] === 'lore') { const section = LORE_SECTIONS.find(s => s === m[2]); return section ? { kind: 'lore', section } : null; }
  const kind = GM_WORLD_KINDS.find(k => k === m[1]);
  return kind && /^[a-z0-9-]{1,120}$/.test(m[2]!) ? { kind, slug: m[2]! } : null;
}

/** Sets who knows `key` (character names; an empty list hides it again), then sends every player their codex. */
export async function revealCodex(cid: string, key: unknown, players: unknown): Promise<void> {
  const k = parseKey(key);
  const exists = !k ? false : k.kind === 'lore' ? true : !!(await readWorld(cid, k.kind, k.slug));
  if (!exists) throw new GmRefusal('No such entry');
  if (!Array.isArray(players) || players.some(p => typeof p !== 'string')) throw new GmRefusal('Pick the players who know it');
  const names = (await listCharacters(cid)).map(c => c.name);
  const who = players.map(p => {
    const name = names.find(n => n.toLowerCase() === (p as string).trim().toLowerCase());
    if (!name) throw new GmRefusal(`${p} isn't in this game`);
    return name;
  });
  await updateCampaignFile(cid, FILE, raw => {
    let codex: CodexReveals = {};
    try { codex = raw ? JSON.parse(raw) as CodexReveals : {}; } catch { /* a broken file starts over */ }
    if (who.length) codex[key as CodexKey] = [...new Set(who)];
    else delete codex[key as CodexKey];
    return JSON.stringify(codex, null, 2);
  });
  await pushCodex(cid);
}

const line = (label: string, text: string) => (text.trim() ? [{ label, text: text.trim() }] : []);

/** The entries `player` knows, public lines only. */
export async function codexFor(cid: string, player: string): Promise<CodexEntry[]> {
  const codex = await readCodex(cid);
  const who = player.toLowerCase();
  const known = (Object.keys(codex) as CodexKey[]).filter(k => codex[k]?.some(n => n.toLowerCase() === who));
  const knows = (key: string) => known.includes(key as CodexKey);
  /** A place's name, only when this player knows that place. */
  const placeName = async (slug: string) => (slug && knows(`location/${slug}`) ? (await readWorld(cid, 'location', slug))?.form.name ?? '' : '');
  const lore = known.some(k => k.startsWith('lore/')) ? await readLore(cid) : null;
  const out: CodexEntry[] = [];
  for (const key of known) {
    const k = parseKey(key);
    if (!k) continue;
    if (k.kind === 'lore') { out.push({ key, kind: 'lore', name: k.section, lines: line(k.section, lore![k.section]) }); continue; }
    const got = await readWorld(cid, k.kind, k.slug);
    if (!got) continue;
    if (k.kind === 'npc') {
      const f = got.form as GmFormOf['npc'];
      const portrait = (await readEntityMeta(cid, 'npc', k.slug)).portrait;
      out.push({
        key, kind: 'npc', name: f.name, ...(portrait ? { portrait } : {}),
        lines: [...line('Role', f.role), ...line('Race', f.race), ...line('Gender', f.gender), ...line('Occupation', f.occupation),
          ...line('Found at', await placeName(f.foundAt)), ...line('Personality', f.personality)],
      });
    } else if (k.kind === 'location') {
      const f = got.form as GmFormOf['location'];
      out.push({ key, kind: 'location', name: f.name, lines: [...line('Description', f.description), ...line('Kind', f.kind), ...line('In', await placeName(f.in))] });
    } else {
      const f = got.form as GmFormOf['faction'];
      out.push({ key, kind: 'faction', name: f.name, lines: line('Description', f.description) });
    }
  }
  const order = ['npc', 'location', 'faction', 'lore'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}

/** Every connected player's codex, to their own socket. */
export async function pushCodex(cid: string): Promise<void> {
  await Promise.all([...(playerCharIds.get(cid) ?? [])].map(async ([name, charId]) => {
    const sid = playerSocketIds.get(charId);
    if (sid) io.to(sid).emit('codex:entries', await codexFor(cid, name));
  })).catch(err => logError('coGm/codex:push', err));
}
