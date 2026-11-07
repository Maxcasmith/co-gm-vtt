import type { CommonChecklist } from 'shared';
import { COMMON_CHECKLIST, LANGUAGES, PEOPLE_LANGUAGES, knowsCommon } from 'shared';
import { getConfig, readEntity, readEntityMeta, updateEntityMeta } from './storage.ts';
import { getFeatureProvider, getFeatureProviderOr } from './providers/index.ts';
import { toSlug } from './combat/dice.ts';
import { logError } from './logger.ts';

/**
 * The languages a world NPC knows. Decided once — the first time they matter — by one small classifier call over what
 * the world says of them (profile and background): their own people's tongues from the SRD list, and the "knows Common"
 * checklist (shared rules/languages.ts) the engine turns into Common or not. Kept in the entity's meta.json, never asked
 * again. A call that fails leaves them Common-speaking, unsaved, so the next need tries again.
 */
const inFlight = new Map<string, Promise<string[]>>();

export function npcLanguages(cid: string, npcName: string): Promise<string[]> {
  const slug = toSlug(npcName);
  const key = `${cid}:${slug}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = decide(cid, slug, npcName).finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

async function decide(cid: string, slug: string, name: string): Promise<string[]> {
  const meta = await readEntityMeta(cid, 'npc', slug);
  // Someone whose file was made in play keeps the Common they were already heard in: a profile written later
  // (firstMeeting) never takes it away (Max, 2026-11-06: a creature answered in Common, then switched tongue once its
  // profile landed). NPCs generated before play keep the languages they were built with.
  const withCommon = (langs: string[]) => meta.speaksCommon && !langs.includes('Common') ? ['Common', ...langs] : langs;
  if (meta.languages) return withCommon(meta.languages);
  const known = (await readEntity(cid, 'npc', slug, ['profile', 'background'])) ?? `# ${name}`;
  try {
    const config = await getConfig();
    const provider = getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'));
    const raw = await provider.chat(LANGUAGE_RULES, [{ role: 'user', content: known.slice(0, 4000) }], { name: 'npc_languages', schema: LANGUAGE_SCHEMA });
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { people?: string; own?: string[] } & CommonChecklist;
    const own = [...(parsed.own ?? []), ...(PEOPLE_LANGUAGES[parsed.people ?? ''] ?? [])].filter(l => l !== 'Common' && LANGUAGES.includes(l));
    const checklist: CommonChecklist = Object.fromEntries(COMMON_CHECKLIST.map(q => [q.id, parsed[q.id] === true]));
    const languages = [...new Set([...(knowsCommon(checklist) ? ['Common'] : []), ...own])];
    await updateEntityMeta(cid, 'npc', slug, m => { m.languages = languages; m.commonChecklist = checklist; });
    return withCommon(languages);
  } catch (err) {
    logError('npcLanguages', err);
    return ['Common'];
  }
}

const LANGUAGE_RULES = `You read what a world knows about one person and say what languages they speak. Answer only from what is written; where it says nothing, take the most ordinary reading of who they are.
- people: the people they belong to, one of ${Object.keys(PEOPLE_LANGUAGES).join(', ')}, or "" when they're none of these or it isn't said.
- own: the languages they speak besides Common, only from this list: ${LANGUAGES.filter(l => l !== 'Common').join(', ')}. A people's own tongue counts.
${COMMON_CHECKLIST.map(q => `- ${q.id}: ${q.question}`).join('\n')}
Answer as JSON.`;

const LANGUAGE_SCHEMA = {
  type: 'object',
  properties: {
    people: { type: 'string' },
    own: { type: 'array', items: { type: 'string', enum: LANGUAGES.filter(l => l !== 'Common') } },
    ...Object.fromEntries(COMMON_CHECKLIST.map(q => [q.id, { type: 'boolean' }])),
  },
  required: ['people', 'own', ...COMMON_CHECKLIST.map(q => q.id)],
  additionalProperties: false,
};
