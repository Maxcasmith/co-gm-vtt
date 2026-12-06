import { blankWorldForm, type GmPlaceForm } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';

/**
 * Saves a settlement (api coGm/settlements.ts), its form as `change` makes it from the one stored now — read first, so
 * the details pane and the DM notes pane each save only their own fields and never undo the other's. A new one ('' slug)
 * starts from a blank form. Returns its slug.
 */
export async function saveSettlement(campaignId: string, platform: Platform, slug: string, change: (stored: GmPlaceForm) => GmPlaceForm, visible?: boolean): Promise<string> {
  const stored = slug ? (await gmFetch<{ form: GmPlaceForm }>(campaignId, `world/location/${slug}`, platform)).form : blankWorldForm('location') as GmPlaceForm;
  const res = await gmPost<{ slug: string }>(campaignId, 'settlements', { ...(slug ? { slug } : {}), form: change(stored), ...(visible === undefined ? {} : { visible }) }, platform);
  return res.slug;
}
