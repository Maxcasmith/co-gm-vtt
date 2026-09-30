import type { CampaignGenre, CreatureSize, CreatureType, CreatureTypeMap, EnemyRole, EnemyStatBlock } from 'shared';
import { slugifyTheme } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logError } from '../logger.ts';
import { renderRoleTemplatesForPrompt } from '../combat/ai/roleTemplates.ts';
import { catalogueGenre, missingStatFields, readCreatureBucket, recordCreatureTemplates, slotOffer, slotTemplates, templateKey, templatePortraitUrl } from './creatureCatalogue.ts';

/**
 * Step two of enemy generation. The encounter/dungeon call conceives each creature (who it is, what
 * it looks like, its type, size and a target CR for this party) without writing any numbers; this
 * call is then shown the catalogue templates in each concept's type/size slot and either reuses one
 * — renamed and tweaked, sharing its portrait — or writes a new template. Its output is always a
 * complete stat block per concept (missingStatFields), whatever the model returns.
 */

export interface CreatureConcept {
  id: string;
  /** Display name for this instance — "Mechanic Zombie" keeps its name even on the zombie template. */
  name: string;
  creatureType: CreatureType;
  size: CreatureSize;
  targetCr: number;
  appearance: string;
  role?: EnemyRole;
  isBoss?: boolean;
  /** Brought in by an escape stage to be run from — its CR ignores party scaling (manifest.ts). */
  outmatched?: boolean;
}

/** Last-resort numbers for a concept whose slot is empty and whose model output never came back
 * complete — a real, playable CR 1/8 block rather than a creature missing its attacks. */
export const FALLBACK_STATS: Pick<EnemyStatBlock, 'cr' | 'hp' | 'ac' | 'speed' | 'stats' | 'attacks'> = {
  cr: 0.125, hp: 11, ac: 12, speed: 30,
  stats: { str: 11, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
  attacks: [{ name: 'Scimitar', bonus: 3, damage: '1d6+1' }],
};

export interface ResolvedCreature {
  id: string;
  /** Slug of a template in this concept's slot, or null for a new one. */
  template: string | null;
  statBlock?: Partial<EnemyStatBlock>;
  /** New templates only — the GENERIC name/appearance the shared portrait is drawn from ("Zombie",
   * not "Mechanic Zombie"), so the next zombie-ish concept can reuse it. */
  newTemplate?: { name?: string; appearance?: string };
}

/** The printed numbers the model may tweak — everything else is forced from the concept/template. */
function numbers(sb: Partial<EnemyStatBlock> | undefined): Partial<EnemyStatBlock> {
  if (!sb) return {};
  const { cr, hp, ac, speed, stats, attacks, actions, damageResistances, damageVulnerabilities, damageImmunities } = sb;
  return Object.fromEntries(Object.entries({ cr, hp, ac, speed, stats, attacks, actions, damageResistances, damageVulnerabilities, damageImmunities }).filter(([, v]) => v !== undefined));
}

// The instance keeps the concept's own flavour appearance ("a corpse in a garage uniform") — that's
// what narration and a nemesis portrait want. The template's generic appearance lives in the catalogue,
// which is where the shared portrait is drawn from (creaturePortraits.ts reads it there).
function instance(concept: CreatureConcept, block: Omit<EnemyStatBlock, 'id' | 'name'>): EnemyStatBlock {
  return {
    ...block,
    id: concept.id,
    name: concept.name,
    appearance: concept.appearance,
    creatureType: concept.creatureType,
    size: concept.size,
    ...(concept.role ? { role: concept.role } : {}),
    ...(concept.isBoss ? { isBoss: true } : {}),
  };
}

export interface Resolution {
  blocks: Map<string, EnemyStatBlock>;
  newTemplates: { key: string; statBlock: EnemyStatBlock }[];
  /** Concept ids whose output was unusable, with what was missing — fed to the repair retry. */
  failed: Map<string, string[]>;
}

/**
 * Pure: turns the model's answer into instance blocks. Exported for creatureCatalogue.selfcheck.ts —
 * this is where a reuse silently becomes a duplicate portrait (or an incomplete block leaks into
 * combat) when it's wrong.
 */
export function applyResolution(concepts: CreatureConcept[], bucket: CreatureTypeMap, genre: CampaignGenre, answers: ResolvedCreature[]): Resolution {
  const byId = new Map(answers.filter(a => a && typeof a.id === 'string').map(a => [a.id, a]));
  const blocks = new Map<string, EnemyStatBlock>();
  const newTemplates: Resolution['newTemplates'] = [];
  const failed = new Map<string, string[]>();
  // New templates claimed earlier in this same batch — a second "Zombie" concept reuses the first.
  const claimed = new Map<string, EnemyStatBlock>();

  for (const concept of concepts) {
    const answer = byId.get(concept.id);
    if (!answer) { failed.set(concept.id, ['no answer for this id']); continue; }
    const slot = slotTemplates(bucket, concept.creatureType, concept.size);
    const pickedSlug = typeof answer.template === 'string' ? answer.template : undefined;
    const picked = pickedSlug !== undefined ? slot[pickedSlug] : undefined;

    if (picked && pickedSlug !== undefined) {
      const key = templateKey(concept.creatureType, concept.size, pickedSlug);
      const tweaked = instance(concept, { ...picked.statBlock, ...numbers(answer.statBlock) });
      // A tweak that broke the block (dropped attacks, a stat gone) falls back to the template as printed.
      const base = missingStatFields(tweaked).length ? instance(concept, picked.statBlock) : tweaked;
      blocks.set(concept.id, { ...base, templateKey: key, portraitSrc: templatePortraitUrl(genre, key) });
      continue;
    }

    const templateName = answer.newTemplate?.name?.trim() || concept.name;
    const slug = slugifyTheme(templateName);
    const key = templateKey(concept.creatureType, concept.size, slug);
    const templateAppearance = answer.newTemplate?.appearance?.trim() || concept.appearance;
    const block = instance(concept, numbers(answer.statBlock) as Omit<EnemyStatBlock, 'id' | 'name'>);
    const missing = missingStatFields(block);
    if (missing.length || !slug) { failed.set(concept.id, missing.length ? missing : ['newTemplate.name']); continue; }

    // The model called it new, but the slot (or this batch) already has that exact template — reuse it.
    const existing = slot[slug]?.statBlock ?? claimed.get(key);
    if (!existing) {
      const template = { ...block, name: templateName, appearance: templateAppearance };
      claimed.set(key, template);
      newTemplates.push({ key, statBlock: template });
    }
    blocks.set(concept.id, { ...block, templateKey: key, portraitSrc: templatePortraitUrl(genre, key) });
  }
  return { blocks, newTemplates, failed };
}

/** For a concept the model never got right: the nearest template untweaked, else FALLBACK_STATS. */
export function fallbackBlock(concept: CreatureConcept, bucket: CreatureTypeMap, genre: CampaignGenre): EnemyStatBlock {
  const nearest = slotOffer(slotTemplates(bucket, concept.creatureType, concept.size), concept.targetCr).sheets[0];
  if (nearest) {
    const key = templateKey(concept.creatureType, concept.size, nearest.slug);
    return { ...instance(concept, nearest.statBlock), templateKey: key, portraitSrc: templatePortraitUrl(genre, key) };
  }
  // No template and no complete answer: playable numbers, no portrait (nothing trustworthy to draw).
  return instance(concept, FALLBACK_STATS);
}

function describeSlot(concept: CreatureConcept, bucket: CreatureTypeMap): string {
  const { index, sheets } = slotOffer(slotTemplates(bucket, concept.creatureType, concept.size), concept.targetCr);
  if (!index.length) return '  Existing templates in this slot: none — write a new template.';
  const lines = index.map(t => `  - ${t.slug}: ${t.name} (CR ${t.cr})`).join('\n');
  const full = sheets.map(s => `  ${s.slug}: ${JSON.stringify(s.statBlock)}`).join('\n');
  return `  Existing templates in this slot:\n${lines}\n  Full stat sheets for the ones nearest the target CR:\n${full}`;
}

function buildPrompt(concepts: CreatureConcept[], bucket: CreatureTypeMap, partyContext: string): string {
  const conceptBlocks = concepts.map(c =>
    `Creature id "${c.id}": ${c.name} — ${c.creatureType}, ${c.size}, target CR ${c.targetCr}${c.isBoss ? ', BOSS' : ''}${c.outmatched ? ', OUTMATCHED — the party is meant to flee it, not fight it: hit the target CR exactly, never scale it down to suit the party' : ''}${c.role ? `, role ${c.role}` : ''}.\n  Looks like: ${c.appearance}\n${describeSlot(c, bucket)}`,
  ).join('\n\n');

  return `You are writing D&D 2024 (5.5e) stat blocks for creatures that have already been conceived. Each creature below comes with the reusable templates that already exist for its creature type and size — each template is a stat block with a portrait already drawn.

REUSE a template whenever it can reasonably stand in for the creature: the same kind of creature, whose portrait would pass for this one. The creature keeps its own name either way — a "Mechanic Zombie" or a "Waitress Husk" is simply the zombie template. Reusing saves an image generation, so prefer it — but never force a bad fit: a Large undead troll is not a zombie.
TWEAK the numbers freely (cr, hp, ac, speed, stats, attacks) to hit the target CR and suit the party — a stronger zombie for a stronger party is still the zombie template.
Give each creature the "actions" its role's kit needs (role reference below) — templates never carry actions, so write them even when reusing.
Only when no listed template can reasonably stand in, write a NEW template: a complete stat block, plus a GENERIC template name and appearance with no instance-specific flavour ("Zombie" and "a rotting shambling corpse in torn clothes", never "Mechanic Zombie" or "a corpse in a garage uniform"), so future zombie-like creatures can reuse its portrait. That appearance is what the portrait is drawn from, so keep it non-graphic: no blood, gore, open wounds, exposed organs/bone/muscle or severed parts — undead and monsters read as pale, withered, discoloured or ragged instead.

Party: ${partyContext}

Role reference:
${renderRoleTemplatesForPrompt()}

${conceptBlocks}

Return ONLY valid JSON:
{
  "creatures": [
    {
      "id": "the creature id above",
      "template": "the slug of the template you are reusing, or null for a new template",
      "statBlock": {
        "cr": 0.25, "hp": 22, "ac": 8, "speed": 20,
        "stats": { "str": 16, "dex": 6, "con": 16, "int": 3, "wis": 6, "cha": 5 },
        "attacks": [{ "name": "Slam", "bonus": 3, "damage": "1d6+1", "damageType": "Bludgeoning" }],
        "actions": "optional — only for roles whose kit needs more than attacks[], see role reference",
        "damageResistances": ["optional"], "damageImmunities": ["optional"], "damageVulnerabilities": ["optional"]
      },
      "newTemplate": { "name": "new templates only — generic name", "appearance": "new templates only — generic 1-2 sentence physical description for the portrait" }
    }
  ]
}
Every creature id above must appear exactly once. statBlock must always be complete: cr, hp, ac, speed, all six stats, and at least one attack with name, bonus and damage dice.`;
}

async function ask(prompt: string, adapter: StoryProviderAdapter): Promise<ResolvedCreature[]> {
  try {
    const parsed = parseLlmJson<{ creatures?: ResolvedCreature[] }>(await adapter.complete(prompt));
    return Array.isArray(parsed.creatures) ? parsed.creatures : [];
  } catch (err) {
    logError('dungeon/creatureResolve:ask', err);
    return [];
  }
}

/**
 * One batched call for every concept in a dungeon or encounter, one repair retry for whatever came
 * back incomplete, then fallbackBlock for anything still broken. Records new templates (best-effort)
 * before returning. Output order matches `concepts`.
 */
export async function resolveCreatures(
  concepts: CreatureConcept[],
  genre: CampaignGenre | undefined,
  partyContext: string,
  adapter: StoryProviderAdapter,
): Promise<EnemyStatBlock[]> {
  if (!concepts.length) return [];
  const g = catalogueGenre(genre);
  const bucket = await readCreatureBucket(g);

  const first = applyResolution(concepts, bucket, g, await ask(buildPrompt(concepts, bucket, partyContext), adapter));
  const blocks = new Map(first.blocks);
  const newTemplates = [...first.newTemplates];

  if (first.failed.size) {
    const retryConcepts = concepts.filter(c => first.failed.has(c.id));
    const notes = retryConcepts.map(c => `- "${c.id}" was missing or malformed: ${first.failed.get(c.id)!.join(', ') /* filtered on failed.has above */}`).join('\n');
    const retry = applyResolution(retryConcepts, bucket, g, await ask(`${buildPrompt(retryConcepts, bucket, partyContext)}\n\nYour previous answer for these creatures was unusable:\n${notes}\nFix those fields.`, adapter));
    for (const [id, block] of retry.blocks) blocks.set(id, block);
    const seen = new Set(newTemplates.map(t => t.key));
    newTemplates.push(...retry.newTemplates.filter(t => !seen.has(t.key)));
  }

  await recordCreatureTemplates(g, newTemplates);
  return concepts.map(c => blocks.get(c.id) ?? fallbackBlock(c, bucket, g));
}
