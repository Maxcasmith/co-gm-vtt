// The GM's folder tree (docs/CO-GM.md, Folders): gm-folders.json files the game's scenes, NPCs, factions, settlements,
// points of interest, encounters, nemeses, quests and sessions under folders the GM makes. Labels only — no entity, scene or encounter moves on
// disk. GM-only: never sent to players.
import { GM_FOLDER_LIMITS, GM_TREE_DEFAULTS, GM_TREE_KINDS, pointsOfInterest, type GmTreeKind, type GmFolderOp, type GmFolders, type GmTree, type GmTreeItem } from 'shared';
import { readCampaignFile, readWorldMap } from '../storageWorld.ts';
import { updateCampaignFile } from '../storage.ts';
import { listLibraryArenas } from '../storageArenas.ts';
import { listGmEncounters } from '../storageEncounters.ts';
import { listWorld } from './worldEntities.ts';
import { listSettlements } from './settlements.ts';
import { listRecords } from './chronicle.ts';
import { GmRefusal } from './refusal.ts';

const FILE = 'gm-folders.json';

const parse = (raw: string | null): GmFolders => {
  try {
    const f = raw ? JSON.parse(raw) as Partial<GmFolders> : {};
    return {
      folders: Array.isArray(f.folders) ? f.folders : [], placed: f.placed && typeof f.placed === 'object' ? f.placed : {},
      ...(f.defaults && typeof f.defaults === 'object' ? { defaults: f.defaults } : {}),
    };
  } catch { return { folders: [], placed: {} }; } // a broken file starts over
};

/** The kinds with no folder of their own yet: all of them in a new file, or those added to the tree since it was made. A
 * kind whose folder the GM deleted still has an entry (''), so it isn't made again. */
const unmade = (f: GmFolders) => GM_TREE_KINDS.filter(k => f.defaults?.[k] === undefined);

/** The file, with a folder per kind made the first time (GM_TREE_DEFAULTS): one the GM already has by that name is
 * taken as it. */
export async function readFolders(cid: string): Promise<GmFolders> {
  const now = parse(await readCampaignFile(cid, FILE));
  if (!unmade(now).length) return now;
  let made = now;
  await updateCampaignFile(cid, FILE, current => {
    made = parse(current);
    for (const kind of unmade(made)) {
      made.defaults = { ...made.defaults, [kind]: GM_TREE_DEFAULTS[kind] };
      if (!made.folders.includes(GM_TREE_DEFAULTS[kind])) made.folders.push(GM_TREE_DEFAULTS[kind]);
    }
    return JSON.stringify(made);
  });
  return made;
}

/** Every item in the game, by kind, as the tree shows it. */
async function listItems(cid: string): Promise<GmTreeItem[]> {
  const [arenas, npcs, factions, places, settlements, encounters, map, records] = await Promise.all([
    listLibraryArenas(cid), listWorld(cid, 'npc'), listWorld(cid, 'faction'), listWorld(cid, 'location'),
    listSettlements(cid), listGmEncounters(cid), readWorldMap(cid), listRecords(cid),
  ]);
  const item = (kind: GmTreeItem['kind'], id: string, name: string): GmTreeItem => ({ key: `${kind}/${id}`, kind, id, name });
  return [
    ...arenas.map(a => item('scene', a.id, a.name)),
    ...npcs.map(n => item('npc', n.slug, n.name)),
    ...factions.map(f => item('faction', f.slug, f.name)),
    ...settlements.map(s => item('settlement', s.slug, s.name)),
    ...pointsOfInterest(map, places, settlements).map(p => item('poi', p.slug, p.name)),
    ...encounters.map(e => item('encounter', e.id, e.name)),
    ...records.flatMap(r => (r.kind === 'hero' ? [] : [item(r.kind, r.id, r.name)])),
  ];
}

/** The tree: every folder, and every item with its folder — the one the GM filed it under, else its kind's. An item
 * deleted since it was filed is simply gone; one filed under a folder that's gone sits at the top. */
export async function listTree(cid: string): Promise<GmTree> {
  const [{ folders, placed, defaults = {} }, items] = await Promise.all([readFolders(cid), listItems(cid)]);
  const known = new Set(['', ...folders]);
  const folderOf = (i: GmTreeItem) => {
    const at = i.key in placed ? placed[i.key]! : defaults[i.kind] ?? '';
    return known.has(at) ? at : '';
  };
  return { folders: [...folders].sort(), items: items.map(i => ({ ...i, folder: folderOf(i) })), defaults };
}

/** A folder path as given, checked: names 1–80 characters, no slashes inside one, not too deep. */
function pathOf(raw: unknown): string {
  if (typeof raw !== 'string') throw new GmRefusal('Name the folder');
  const parts = raw.split('/').map(p => p.trim());
  if (parts.some(p => !p)) throw new GmRefusal('Name the folder');
  if (parts.some(p => p.length > GM_FOLDER_LIMITS.name)) throw new GmRefusal(`Keep a folder's name to ${GM_FOLDER_LIMITS.name} characters`);
  if (parts.length > GM_FOLDER_LIMITS.depth) throw new GmRefusal(`Folders go ${GM_FOLDER_LIMITS.depth} deep at most`);
  return parts.join('/');
}
const parentOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
/** `p` with the folder `from` (or anything under it) re-rooted at `to` ('' the top). */
const reroot = (p: string, from: string, to: string) =>
  p === from ? to : p.startsWith(`${from}/`) ? (to ? `${to}/` : '') + p.slice(from.length + 1) : p;
const under = (p: string, folder: string) => p === folder || p.startsWith(`${folder}/`);

/** One change to the tree, checked against the folders and the game's items; returns the tree after it. */
export async function editFolders(cid: string, raw: unknown): Promise<GmTree> {
  const op = (raw ?? {}) as Partial<GmFolderOp> & Record<string, unknown>;
  // Checked before the write: an item must exist to be filed.
  if (op.op === 'move' && !(typeof op.key === 'string' && (await listItems(cid)).some(i => i.key === op.key))) throw new GmRefusal('No such item');
  let refusal = null as string | null;
  await updateCampaignFile(cid, FILE, current => {
    const f = parse(current);
    const has = (p: string) => p === '' || f.folders.includes(p);
    try {
      switch (op.op) {
        case 'mkdir': {
          const path = pathOf(op.path);
          if (f.folders.includes(path)) throw new GmRefusal('There is a folder by that name here already');
          if (!has(parentOf(path))) throw new GmRefusal('No such folder');
          if (f.folders.length >= GM_FOLDER_LIMITS.folders) throw new GmRefusal(`${GM_FOLDER_LIMITS.folders} folders at most`);
          f.folders.push(path);
          break;
        }
        case 'rename': {
          const from = pathOf(op.from), to = pathOf(op.to);
          if (!f.folders.includes(from)) throw new GmRefusal('No such folder');
          if (from === to) break;
          if (under(to, from)) throw new GmRefusal("A folder can't go inside itself");
          if (f.folders.includes(to)) throw new GmRefusal('There is a folder by that name there already');
          if (!has(parentOf(to))) throw new GmRefusal('No such folder');
          if (f.folders.some(p => under(p, from) && reroot(p, from, to).split('/').length > GM_FOLDER_LIMITS.depth)) throw new GmRefusal(`Folders go ${GM_FOLDER_LIMITS.depth} deep at most`);
          f.folders = f.folders.map(p => reroot(p, from, to));
          for (const k of Object.keys(f.placed)) f.placed[k] = reroot(f.placed[k]!, from, to);
          for (const k of Object.keys(f.defaults ?? {}) as GmTreeKind[]) f.defaults![k] = reroot(f.defaults![k]!, from, to);
          break;
        }
        case 'rmdir': {
          const path = pathOf(op.path);
          if (!f.folders.includes(path)) throw new GmRefusal('No such folder');
          // What's inside goes up a level: its folders join the parent's (a same-named one there merges with it).
          const up = parentOf(path);
          f.folders = [...new Set(f.folders.filter(p => p !== path).map(p => reroot(p, path, up)))];
          for (const k of Object.keys(f.placed)) f.placed[k] = reroot(f.placed[k]!, path, up);
          for (const k of Object.keys(f.defaults ?? {}) as GmTreeKind[]) f.defaults![k] = reroot(f.defaults![k]!, path, up);
          break;
        }
        case 'move': {
          const to = op.to === '' ? '' : pathOf(op.to);
          if (!has(to)) throw new GmRefusal('No such folder');
          // '' kept: the top, chosen — not the kind's folder.
          f.placed[op.key as string] = to;
          break;
        }
        default:
          throw new GmRefusal("That isn't a folder change");
      }
    } catch (err) {
      if (!(err instanceof GmRefusal)) throw err;
      refusal = err.message;
      return current ?? JSON.stringify({ folders: [], placed: {} });
    }
    return JSON.stringify(f);
  });
  if (refusal) throw new GmRefusal(refusal);
  return listTree(cid);
}
