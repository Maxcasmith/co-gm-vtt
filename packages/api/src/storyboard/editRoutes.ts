// The storyboard builder's routes (docs/CO-GM.md, chunk 5b). A board lives where it always has — a hero's in
// party/<id>/storyboard.json, the game's opening one in scenario-storyboard.json — and its pictures beside the drawn
// ones, served by the same asset routes (routes/campaigns.ts). Who may edit: a hero's own player, in any game; a co-GM
// game's GM, every board there. A full-AI game's opening board has no one to edit it.
import { randomUUID } from 'node:crypto';
import path from 'path';
import { Router, type Request, type Response } from 'express';
import { aiAllowed, filmReady, type BoardStatus, type CharacterStoryboard, type ScenarioStoryboard, type StoryboardFilm } from 'shared';
import { CAMPAIGNS_DIR, getCharacter, getCharacterStoryboard, getConfig, getScenarioStoryboard, getWorldMeta, listCharacters, writeCampaignImage, writeCharacterImage } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { getFeatureProvider, imageFeatureOn } from '../providers/index.ts';
import { imageGenerator } from '../providers/imageChain.ts';
import { withUsageTags } from '../usage.ts';
import { logError } from '../logger.ts';
import { directStoryboard } from './pipeline.ts';
import { renderFilm } from './images.ts';
import { briefPack, campaignPackFor, characterPackFor } from './load.ts';
import { tokenMatches } from '../characterAuth.ts';
import { aiOffMessage } from '../coGm/gate.ts';
import { gmSeat } from '../coGm/owner.ts';
import { campaignAssetUrl, characterAssetUrl, scenarioSlideUrl } from '../dungeon/storyboard.ts';
import { getStoryboardProgress } from './progress.ts';
import { readFilm } from './filmSchema.ts';

export const boardRouter = Router();

const SAFE = /^[\w-]+$/;
const MAX_PICTURE = 8 * 1024 * 1024;
const GAME = 'game';

/** Which board, and may this caller edit it — or the answer already sent. */
async function boardFor(req: Request, res: Response): Promise<{ cid: string; who: string } | null> {
  const cid = req.params.id ?? '';
  const who = req.params.who ?? '';
  if (!SAFE.test(cid) || !SAFE.test(who)) { res.status(400).json({ error: 'No such storyboard' }); return null; }
  const seat = await gmSeat(cid, req);
  if (seat === 'expired') { res.status(401).json({ error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' }); return null; }
  if (who === GAME) {
    if (seat !== 'ok') { res.status(403).json({ error: "Only this game's GM can edit its opening storyboard" }); return null; }
    return { cid, who };
  }
  const hero = await getCharacter(cid, who);
  if (!hero) { res.status(404).json({ error: 'No such hero' }); return null; }
  if (seat !== 'ok' && !tokenMatches(hero, req.headers['x-character-token'])) { res.status(403).json({ error: 'Only this hero\'s player can edit their storyboard' }); return null; }
  return { cid, who };
}

const assetBase = (cid: string, who: string) => (who === GAME ? campaignAssetUrl(cid, '') : characterAssetUrl(cid, who, ''));
/** Where an old slideshow board's slides are served (routes/campaigns.ts): a film made from them shows them there. */
const slideBase = (cid: string, who: string) => (who === GAME ? scenarioSlideUrl(cid, 0).slice(0, -1) : `/api/campaigns/${cid}/party/${who}/storyboard/`);
/** A board picture's file, in the board's folder: its own, or an old slide. */
const pictureFile = (cid: string, who: string, url: string) => {
  const own = assetBase(cid, who);
  if (url.startsWith(own)) return url.slice(own.length);
  const n = url.slice(slideBase(cid, who).length);
  return who === GAME ? `scenario-storyboard_slide_${n}.jpg` : `storyboard_slide_${n}.jpg`;
};
const read = (cid: string, who: string) => (who === GAME ? getScenarioStoryboard(cid) : getCharacterStoryboard(cid, who));

/** How far a board has got: 'none' (nothing saved), 'draft' (saved, but a shot shows nothing or a picture isn't
 * drawn yet), 'done' (it plays). An old slideshow board with slides plays as it is. */
function boardStatus(saved: { film?: StoryboardFilm; slides?: unknown[] } | null): BoardStatus {
  if (!saved) return 'none';
  if (saved.film) return filmReady(saved.film) ? 'done' : 'draft';
  return saved.slides?.length ? 'done' : 'draft';
}

/** Every board in the game, for its GM: the opening one first, then each hero's, how far it has got, whether its
 * pictures can be drawn from a portrait, and its music. */
boardRouter.get('/:id/boards', async (req, res) => {
  const cid = req.params.id ?? '';
  const seat = SAFE.test(cid) ? await gmSeat(cid, req) : 'refused';
  if (seat === 'expired') { res.status(401).json({ error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' }); return; }
  if (seat !== 'ok') { res.status(403).json({ error: "Only this game's GM can see every storyboard" }); return; }
  const heroes = (await listCharacters(cid)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const listing = (saved: { film?: StoryboardFilm; slides?: unknown[] } | null) => ({ made: !!saved, status: boardStatus(saved) });
  res.json([
    { who: GAME, name: 'Opening', ...listing(await getScenarioStoryboard(cid)), portrait: false, music: (await getWorldMeta(cid))?.storyboardMusic ?? null },
    ...await Promise.all(heroes.map(async h => ({
      who: h.id, name: h.name, ...listing(await getCharacterStoryboard(cid, h.id)), portrait: !!h.portraitPath, music: h.storyboardMusic ?? null,
    }))),
  ]);
});

boardRouter.get('/:id/boards/:who', async (req, res) => {
  const board = await boardFor(req, res);
  if (!board) return;
  const saved = await read(board.cid, board.who);
  if (!saved) { res.status(404).json({ error: 'No storyboard yet' }); return; }
  res.json(saved);
});

/** Saves the film in the board's own file — what plays from then on. */
boardRouter.put('/:id/boards/:who', async (req, res) => {
  const board = await boardFor(req, res);
  if (!board) return;
  const { cid, who } = board;
  if (who !== GAME && ((await getStoryboardProgress(cid))[who] ?? 0) > 0 && !(await getCharacterStoryboard(cid, who))) {
    res.status(409).json({ error: 'This storyboard is still being made' }); return;
  }
  const film = readFilm(req.body?.film, assetBase(cid, who), slideBase(cid, who));
  if (typeof film === 'string') { res.status(400).json({ error: film }); return; }
  const before = await read(cid, who);
  const generatedAt = before?.generatedAt ?? new Date().toISOString();
  // An old slideshow board keeps its slides beside the film: the film plays, and nothing that was there is lost.
  const slides = before?.slides ?? [];
  if (who === GAME) {
    const manifest: ScenarioStoryboard = { slides, film, generatedAt };
    await writeCampaignImage(cid, 'scenario-storyboard.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  } else {
    const manifest: CharacterStoryboard = { characterId: who, slides, film, generatedAt };
    await writeCharacterImage(cid, who, 'storyboard.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  }
  res.json({ ok: true });
});

/** A picture uploaded for the board: a PNG or JPEG, saved beside the drawn ones. Its URL back. */
boardRouter.post('/:id/boards/:who/pictures', async (req, res) => {
  const board = await boardFor(req, res);
  if (!board) return;
  const raw = req.body?.base64image;
  const data = typeof raw === 'string' ? Buffer.from(raw, 'base64') : Buffer.alloc(0);
  const ext = data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'png'
    : data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ? 'jpg' : null;
  if (!ext || data.length > MAX_PICTURE) { res.status(400).json({ error: 'Upload a PNG or JPEG picture of up to 8 MB' }); return; }
  const file = `storyboard-up-${randomUUID().slice(0, 8)}.${ext}`;
  if (board.who === GAME) await writeCampaignImage(board.cid, file, data);
  else await writeCharacterImage(board.cid, board.who, file, data);
  res.json({ url: assetBase(board.cid, board.who) + file });
});

// ── AI help: the director passes and the image chain, as generation runs them. Nothing here saves the board: the
// editor shows what came back, and Save keeps it. Each follows the game's switches (a co-GM game's Recaps and Images).

const MAX_BRIEF = 24_000;

/** A whole board written by the director passes — from a brief when given (as Admin → Storyboards), else from the
 * game's own material (the hero's backstory, the world's opening), as generation writes it. */
boardRouter.post('/:id/boards/:who/write', async (req, res) => {
  const board = await boardFor(req, res);
  if (!board) return;
  const { cid, who } = board;
  if (!aiAllowed(await getWorldMeta(cid), 'storyboardCaptions')) { res.status(400).json({ error: aiOffMessage('captions') }); return; }
  const { material, title } = (req.body ?? {}) as { material?: unknown; title?: unknown };
  if (material !== undefined && (typeof material !== 'string' || material.length > MAX_BRIEF)) { res.status(400).json({ error: `A brief is up to ${MAX_BRIEF} characters` }); return; }
  const hero = who === GAME ? null : await getCharacter(cid, who);
  const named = typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : hero?.name ?? (await getWorldMeta(cid))?.name ?? 'Opening';
  const pack = typeof material === 'string' && material.trim()
    ? briefPack(who === GAME ? 'campaign' : 'character', named, material.trim(), hero?.appearance)
    : who === GAME ? await campaignPackFor(cid) : await characterPackFor(cid, who);
  if (!pack) { res.status(400).json({ error: 'Nothing to write this storyboard from yet: give it a brief' }); return; }
  try {
    const config = await getConfig();
    const direction = await withUsageTags({ campaign: cid }, () => directStoryboard(getFeatureProvider(config, 'storyboardCaptions'), pack));
    res.json({ film: direction.film });
  } catch (err) {
    logError('storyboard/editRoutes:write', err);
    res.status(502).json({ error: 'The AI did not write a usable storyboard. Try again.' });
  }
});

/** Draws one of the board's pictures from its prompt (and its reference: the hero's portrait or another picture
 * already drawn), saved beside the others. The film back with that picture's URL. */
boardRouter.post('/:id/boards/:who/draw', async (req, res) => {
  const board = await boardFor(req, res);
  if (!board) return;
  const { cid, who } = board;
  if (!aiAllowed(await getWorldMeta(cid), 'storyboardImages')) { res.status(400).json({ error: aiOffMessage('storyboardArt') }); return; }
  const config = await getConfig();
  const generate = imageFeatureOn(config, 'storyboardImages') ? imageGenerator(config, 'storyboardImages') : null;
  if (!generate) { res.status(400).json({ error: 'No image model is set up for storyboards' }); return; }
  const base = assetBase(cid, who);
  const film = readFilm(req.body?.film, base, slideBase(cid, who));
  if (typeof film === 'string') { res.status(400).json({ error: film }); return; }
  const asset = film.assets.find(a => a.id === req.body?.asset);
  if (!asset) { res.status(400).json({ error: "That picture isn't in the storyboard" }); return; }

  const dir = who === GAME ? path.join(CAMPAIGNS_DIR, cid) : path.join(CAMPAIGNS_DIR, cid, 'party', who);
  const already = new Map<string, { buffer: Buffer; url: string }>();
  for (const a of film.assets) {
    if (a.id === asset.id || !a.url) continue;
    const buffer = await getMediaStore().get(path.join(dir, pictureFile(cid, who, a.url)));
    if (buffer) already.set(a.id, { buffer, url: a.url });
  }
  const hero = who === GAME ? null : await getCharacter(cid, who);
  const portrait = hero?.portraitPath ? await getMediaStore().get(path.join(CAMPAIGNS_DIR, cid, hero.portraitPath)) : null;
  const save = async (file: string, data: Buffer) => {
    if (who === GAME) await writeCampaignImage(cid, file, data); else await writeCharacterImage(cid, who, file, data);
    return base + file;
  };
  try {
    const drawn = await withUsageTags({ campaign: cid }, () => renderFilm(film, generate, { save, portrait, already, only: new Set([asset.id]) }));
    res.json({ film: drawn });
  } catch (err) {
    logError('storyboard/editRoutes:draw', err);
    res.status(502).json({ error: 'The picture could not be drawn. Try again.' });
  }
});
