import { randomUUID } from 'node:crypto';
import path from 'path';
import type { Response, Router } from 'express';
import sharp from 'sharp';
import { PICKABLE_ROLES, type EnemyStatBlock, type GmUnit, type GmUnitRank, type GmUnitRole } from 'shared';
import { gmOnly } from './owner.ts';
import { checkEncounter, partyMeasureFor, priceEncounter } from './encounterPrice.ts';
import { writeEncounter, writeUnit } from './encounterAi.ts';
import { creatureOptions } from './fight.ts';
import { GmRefusal } from './refusal.ts';
import { uploadUrl } from '../storageArenas.ts';
import { deleteGmEncounter, listGmEncounters, readGmEncounter, saveGmEncounter } from '../storageEncounters.ts';
import { safe, writeUpload } from '../storageArenas.ts';
import { CAMPAIGNS_DIR, getConfig, getWorldMeta, listCharacters } from '../storage.ts';
import { catalogueGenre, parseTemplateKey, readCreatureBucket, slotTemplates, templatePortraitUrl, templateStatBlock } from '../dungeon/creatureCatalogue.ts';
import { drawPortrait } from '../dungeon/creaturePortraits.ts';
import { buildEnemy } from '../testBattle/enemies.ts';
import { logError } from '../logger.ts';
import { withUsageTags } from '../usage.ts';
import { aiOffMessage, aiOnFor } from './gate.ts';

// The encounter designer's HTTP side (docs/CO-GM.md, Encounter Design): the game's saved encounters, Price, the
// pre-made monster search, a unit type's starting block, and a creature's token picture drawn by the AI.

const NOT_GM = "Only this game's GM can design encounters";
/** The search's query: 2 to 60 letters, digits, spaces, apostrophes or hyphens. */
export const SEARCH_MIN = 2;
const SEARCH_MAX = 60;
const SEARCH_OK = /^[\p{L}\p{N} '-]+$/u;
const SEARCH_HITS = 20;
const ROLES = PICKABLE_ROLES.filter((r): r is GmUnitRole => r !== 'Civilian');

function failed(res: Response, what: string, err: unknown): void {
  if (err instanceof GmRefusal) { res.status(400).json({ error: err.message }); return; }
  logError(`coGm/encounterRoutes:${what}`, err);
  res.status(500).json({ error: "That didn't work — see the API log." });
}

/** The rank a pre-made monster starts at, from its CR against the party's average level: a fraction of it is a minion,
 * past it a heavy. The GM can change it. */
export function rankFor(cr: number, level: number): GmUnitRank {
  if (cr <= level / 4) return 'minion';
  return cr >= level ? 'heavy' : 'regular';
}

/** Why a search query won't do, or null. */
export function searchProblem(q: unknown): string | null {
  if (typeof q !== 'string' || q.trim().length < SEARCH_MIN) return `Type at least ${SEARCH_MIN} letters`;
  if (q.length > SEARCH_MAX) return `Up to ${SEARCH_MAX} letters`;
  return SEARCH_OK.test(q.trim()) ? null : 'Letters, numbers, spaces, apostrophes and hyphens only';
}

export function registerEncounterRoutes(router: Router): void {
  router.get('/:id/gm/encounters', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await listGmEncounters(cid));
  });

  /** Before /:encounterId, which would take "price" for an id. */
  router.post('/:id/gm/encounters/price', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await priceEncounter(cid, (req.body ?? {}).encounter)); } catch (err) { failed(res, 'price', err); }
  });

  /** Who it's priced against, measured once (`track`: one group; none: the whole party) — the browser prices the open
   * creature from it live, on every edit. Before /:encounterId, which would take "party" for an id. */
  router.get('/:id/gm/encounters/party', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const track = typeof req.query.track === 'string' && req.query.track ? req.query.track : undefined;
    try { res.json(await partyMeasureFor(cid, track ? { kind: 'group', track } : { kind: 'all' })); } catch (err) { failed(res, 'party', err); }
  });

  /** The AI writes a whole fight for the encounter as sent (its creatures replaced), or one creature in it. */
  router.post('/:id/gm/encounters/ai', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json({ encounter: await writeEncounter(cid, req.body ?? {}) }); } catch (err) { failed(res, 'ai', err); }
  });
  router.post('/:id/gm/encounters/ai/unit', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json({ unit: await writeUnit(cid, req.body ?? {}) }); } catch (err) { failed(res, 'ai-unit', err); }
  });

  /** A creature's token picture drawn by the AI from its name and look, kept with the GM's uploads. */
  router.post('/:id/gm/encounters/portrait', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const { name, appearance, isBoss } = (req.body ?? {}) as { name?: unknown; appearance?: unknown; isBoss?: unknown };
    if (typeof name !== 'string' || !name.trim() || name.length > 80) { res.status(400).json({ error: 'It needs a name' }); return; }
    if (typeof appearance !== 'string' || !appearance.trim() || appearance.length > 1000) { res.status(400).json({ error: 'Describe what it looks like first' }); return; }
    if (!aiOnFor(cid, 'bestiaryPortraits')) { res.status(400).json({ error: `${aiOffMessage('creaturePortraits')} — upload one instead` }); return; }
    try {
      // Tagged with the game: its Creature Portraits switch is checked again at the call, and the picture is billed to it.
      const drawn = await withUsageTags({ campaign: cid }, async () => drawPortrait(path.join(CAMPAIGNS_DIR, cid, 'gm-portraits', randomUUID()), name.trim(), appearance.trim(), isBoss === true, await getConfig()));
      if (!drawn) { res.status(400).json({ error: 'Creature portraits are off, or it could not be drawn — upload one instead' }); return; }
      const file = `${randomUUID()}.webp`;
      await writeUpload(cid, file, await sharp(drawn).webp({ quality: 90 }).toBuffer());
      res.json({ url: uploadUrl(cid, file) });
    } catch (err) { failed(res, 'portrait', err); }
  });

  router.get('/:id/gm/encounters/:encounterId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const enc = await readGmEncounter(cid, req.params.encounterId ?? '');
    if (!enc) { res.status(404).json({ error: 'No such encounter' }); return; }
    res.json(enc);
  });

  /** Saves the encounter as sent; one with no id yet gets one. */
  router.post('/:id/gm/encounters', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const enc = checkEncounter((req.body ?? {}).encounter);
      const id = enc.id || randomUUID();
      if (!safe(id)) throw new GmRefusal('That encounter id is not allowed');
      await saveGmEncounter(cid, { ...enc, id, name: enc.name.trim() });
      res.json({ id });
    } catch (err) { failed(res, 'save', err); }
  });

  router.delete('/:id/gm/encounters/:encounterId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    await deleteGmEncounter(cid, req.params.encounterId ?? '');
    res.json({ ok: true });
  });

  /** The pre-made monsters whose name holds `q` — those starting with it first — at most 20. */
  router.get('/:id/gm/monsters', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const problem = searchProblem(req.query.q);
    if (problem) { res.status(400).json({ error: problem }); return; }
    const q = String(req.query.q).trim().toLowerCase();
    const hits = (await creatureOptions(cid)).filter(o => o.name.toLowerCase().includes(q));
    res.json(hits.sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q))).slice(0, SEARCH_HITS));
  });

  /** A pre-made monster as a unit to start from: its block as written, its portrait, its rank against the party. */
  router.get('/:id/gm/monsters/:type/:size/:slug', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const key = `${req.params.type}/${req.params.size}/${req.params.slug}`;
    const parsed = parseTemplateKey(key);
    const genre = (await getWorldMeta(cid))?.genre;
    const template = parsed && slotTemplates(await readCreatureBucket(genre), parsed.type, parsed.size)[parsed.slug];
    if (!parsed || !template) { res.status(404).json({ error: 'No such monster in this game\'s bestiary' }); return; }
    const chars = await listCharacters(cid);
    const level = chars.length ? chars.reduce((t, c) => t + (c.level ?? 1), 0) / chars.length : 1;
    const block = templateStatBlock(parsed.slug, template.statBlock);
    const role = ROLES.find(r => r === template.statBlock.role) ?? 'Infantry';
    const unit: Omit<GmUnit, 'id' | 'count' | 'upgrades'> = {
      template: key, rank: rankFor(block.cr, level), role,
      base: { ...block, id: randomUUID(), role, templateKey: key, portraitSrc: templatePortraitUrl(catalogueGenre(genre), key) },
    };
    res.json(unit);
  });

  /** A unit type's starting block: its stats, attack, actions and tactics (testBattle/enemies.ts). */
  router.get('/:id/gm/unit-types/:role', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const role = ROLES.find(r => r === req.params.role);
    if (!role) { res.status(404).json({ error: 'No such unit type' }); return; }
    const base: EnemyStatBlock = buildEnemy(role, `New ${role}`);
    res.json({ base });
  });
}
