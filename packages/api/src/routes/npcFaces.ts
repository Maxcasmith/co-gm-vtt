import { Router, type Response } from 'express';
import { faceLineages, ALL_SOURCES } from 'shared';
import { getConfig } from '@/storage.ts';
import { requireAdmin } from '@/routes/admin.ts';
import { logError } from '@/logger.ts';
import { imageGenerator } from '@/providers/imageChain.ts';
import { deleteFaces, generateFaceSet, isFaceGender, isFaceLineage, isFaceSpecies, readFace, readFaceMap, readStyleRef, writeStyleRef, deleteStyleRef } from '@/npcFaces.ts';

// NPC face sets (npcFaces.ts): the admin Faces page's reads and writes, plus the public face images that tokens load.
export const npcFacesRouter = Router();

npcFacesRouter.get('/', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json({ map: await readFaceMap(), hasStyleRef: !!(await readStyleRef()) });
});

// One image call (plus up to two retries on a mis-drawn grid) — a minute or more; the page waits on it.
npcFacesRouter.post('/generate', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { species, gender, subspecies } = req.body as { species?: unknown; gender?: unknown; subspecies?: unknown };
  if (!isFaceSpecies(species) || !isFaceGender(gender)) { res.status(400).json({ error: 'A playable species and Male or Female are required' }); return; }
  if (!isFaceLineage(species, subspecies ?? undefined)) { res.status(400).json({ error: faceLineages(species, ALL_SOURCES).length ? `Pick one of the ${species} lineages` : `${species} has no lineages` }); return; }
  const generate = imageGenerator(await getConfig(), 'npcFaces');
  if (!generate) { res.status(400).json({ error: 'No image model available — add an OpenAI key or a custom image provider' }); return; }
  try {
    const id = await generateFaceSet(species, gender, (subspecies ?? undefined) as string | undefined, generate);
    if (!id) { res.status(502).json({ error: 'The image model kept drawing the wrong grid or painting the background — nothing saved, try again (see the API log)' }); return; }
    res.json({ id, map: await readFaceMap() });
  } catch (err) {
    logError('routes/npcFaces:generate', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Generation failed' });
  }
});

// Public like the faces themselves — the admin page shows it in an <img>, which can't send the password header.
npcFacesRouter.get('/style-ref', async (_req, res) => {
  const ref = await readStyleRef();
  if (!ref) { res.status(404).json({ error: 'No style reference' }); return; }
  res.type('jpg').send(ref);
});

npcFacesRouter.post('/style-ref', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { base64image } = req.body as { base64image?: string };
  if (!base64image) { res.status(400).json({ error: 'base64image required' }); return; }
  try {
    await writeStyleRef(Buffer.from(base64image, 'base64'));
    res.json({ ok: true });
  } catch (err) {
    logError('routes/npcFaces:style-ref', err);
    res.status(400).json({ error: 'Not a readable image' });
  }
});

npcFacesRouter.delete('/style-ref', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  await deleteStyleRef();
  res.json({ ok: true });
});

/** Erase a whole set, or one face of it. */
async function erase(params: Record<string, string | undefined>, res: Response): Promise<void> {
  const { species, gender, setId, face } = params;
  if (!isFaceSpecies(species) || !isFaceGender(gender) || !setId) { res.status(404).json({ error: 'Face set not found' }); return; }
  await deleteFaces(species, gender, setId, face);
  res.json({ map: await readFaceMap() });
}
npcFacesRouter.delete('/:species/:gender/:setId', async (req, res) => {
  if (await requireAdmin(req, res)) await erase(req.params, res);
});
npcFacesRouter.delete('/:species/:gender/:setId/:face', async (req, res) => {
  if (await requireAdmin(req, res)) await erase(req.params, res);
});

// Public: an NPC token's portraitSrc points here (npcFaces.ts faceUrl). Species is checked against the list and
// setId/face against their own shapes in readFace, so no segment can traverse.
npcFacesRouter.get('/:species/:gender/:setId/:face', async (req, res) => {
  const { species, gender, setId, face } = req.params;
  const data = isFaceSpecies(species) && isFaceGender(gender) ? await readFace(species, gender, setId, face) : null;
  if (!data) { res.status(404).json({ error: 'Face not found' }); return; }
  res.type(face.endsWith('.png') ? 'png' : 'jpg').send(data);
});
