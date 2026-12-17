import { AI_AREA_NAMES, AI_AREA_OF, aiAllowed, type AiArea, type AiFeature } from 'shared';
import { CAMPAIGNS_DIR, getWorldMeta } from '../storage.ts';
import { getTextStore } from '../storage/index.ts';
import { usageTags } from '../usage.ts';
import { cachedMeta, rememberMeta } from './gateCache.ts';

export { clearGate } from './gateCache.ts';

/** What a GM or player is told when an area's AI is off. */
export const aiOffMessage = (area: AiArea) => `AI is off for ${AI_AREA_NAMES[area]} in this game`;

/** A co-GM game's GM has this area, or its section, switched off (docs/CO-GM.md). Thrown before the model is called. */
export class AiOffError extends Error {
  constructor(feature: AiFeature, area: AiArea = AI_AREA_OF[feature]) {
    super(aiOffMessage(area));
    this.name = 'AiOffError'; // logger.ts reads the name: it can't import this file
  }
}

/** Whether `feature` may run for the game this call belongs to (its usage tags). No game: ours (admin, compendium).
 * `area` here and below: the switch it runs under when that isn't the feature's own (shared AI_AREA_OF). */
export function aiAllowedHere(feature: AiFeature, area?: AiArea): boolean {
  const cid = usageTags()?.campaign;
  return !cid || aiAllowed(cachedMeta(cid), feature, area);
}

/** The same check for a named game, outside its usage tags (sync paths that start DM turns). */
export const aiOnFor = (cid: string, feature: AiFeature, area?: AiArea): boolean => aiAllowed(cachedMeta(cid), feature, area);

/** The same check from the game's own world.json, at the moment of the call — a provider taken before the GM
 * switched the area off, or a game the cache missed, still can't reach the model. */
export async function assertAiAllowed(feature: AiFeature, area?: AiArea): Promise<void> {
  const cid = usageTags()?.campaign;
  if (!cid) return;
  const meta = await getWorldMeta(cid);
  rememberMeta(cid, meta);
  if (!aiAllowed(meta, feature, area)) throw new AiOffError(feature, area);
}

/** At boot: learn every co-GM game, so the sync checks know them before their first call. */
export async function primeGate(): Promise<void> {
  const names = await getTextStore().list(CAMPAIGNS_DIR);
  await Promise.all(names.map(async n => rememberMeta(n, await getWorldMeta(n))));
}
