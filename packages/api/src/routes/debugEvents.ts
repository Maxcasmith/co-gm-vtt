import { Router } from 'express';
import type { EventArea } from 'shared';
import { readArchive, readEvents } from '@/storyEvents/store.ts';
import { areaCells } from '@/storyEvents/engine.ts';

/** Dev Tools' World events panel (client DevEventsPanel): pending events with the town-grid cells of their areas (the
 * town-map tint), and the archive, newest first. DEBUG_MODE only — events are DM eyes only. */
export const debugEventsRouter = Router();

debugEventsRouter.get('/:campaignId', async (req, res) => {
  if (process.env.DEBUG_MODE !== 'true') { res.sendStatus(404); return; }
  const cid = req.params.campaignId;
  const [pending, archive] = await Promise.all([readEvents(cid), readArchive(cid)]);
  const withCells = await Promise.all(pending.map(async e => {
    const areas = e.triggers.flatMap(t => [t.entered_area, t.in_area].filter((a): a is EventArea => !!a));
    const cells = (await Promise.all(areas.map(a => areaCells(cid, a)))).filter(c => !!c);
    return { ...e, cells };
  }));
  res.json({ pending: withCells, archive: archive.slice(-50).reverse() });
});
