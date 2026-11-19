import type { CampaignGenre, CreatureConcept, CreatureTypeMap, EnemyStatBlock } from 'shared';
import { BODY_PLANS, PICKABLE_ROLES, slugifyTheme } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logError } from '../logger.ts';
import { renderRoleTemplatesForPrompt } from '../combat/ai/roleTemplates.ts';
import { PARTS_RULE, bossParts } from './parts.ts';
import { catalogueGenre, missingStatFields, readCreatureBucket, recordCreatureTemplates, slotOffer, slotTemplates, templateKey, templatePortraitUrl } from './creatureCatalogue.ts';

/**
 * Step two of enemy generation. The encounter/dungeon call conceives each creature (who it is, what
 * it looks like, its type, size and a target CR for this party) without writing any numbers; this
 * call is then shown the catalogue templates in each concept's type/size slot and either reuses one
 * — renamed and tweaked, sharing its portrait — or writes a new template. Its output is always a
 * complete stat block per concept (missingStatFields), whatever the model returns.
 */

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
  const { cr, hp, ac, speed, stats, actions, damageResistances, damageVulnerabilities, damageImmunities } = sb;
  // A range that isn't a positive number (the schema's hint echoed back) would read as always in reach — melee instead.
  const attacks = sb.attacks?.map(({ range, ...a }) => (typeof range === 'number' && range > 0 ? { ...a, range } : a));
  // Multiattack swings per action, whole and capped — junk = absent (1 swing).
  const multiattack = typeof sb.multiattack === 'number' && sb.multiattack >= 2 ? Math.min(4, Math.floor(sb.multiattack)) : undefined;
  // Light radius snapped to 5ft cells, capped at 60ft; 0 or junk = sheds none.
  const emission = typeof sb.emission === 'number' && Number.isFinite(sb.emission) ? Math.max(0, Math.min(60, Math.round(sb.emission / 5) * 5)) || undefined : undefined;
  const bodyPlan = BODY_PLANS.find(p => p === sb.bodyPlan);
  return Object.fromEntries(Object.entries({ cr, hp, ac, speed, stats, attacks, actions, multiattack, bodyPlan, damageResistances, damageVulnerabilities, damageImmunities, emission }).filter(([, v]) => v !== undefined));
}

// The instance keeps the concept's own flavour appearance ("a corpse in a garage uniform") — that's
// what narration and a nemesis portrait want. The template's generic appearance lives in the catalogue,
// which is where the shared portrait is drawn from (creaturePortraits.ts reads it there).
function instance(concept: CreatureConcept, block: Omit<EnemyStatBlock, 'id' | 'name' | 'size'>): EnemyStatBlock {
  // Boss is the engine's call (isBoss), never the model's; any other role passes only if it's real.
  const role = concept.isBoss ? 'Boss' : PICKABLE_ROLES.find(r => r === concept.role);
  // A boss always has its fighting kit, whatever the model forgot: at least two swings, and its big aoe/debuff on a
  // recharge. The rest of what makes it a boss (parts, set pieces, setbacks) is its own call — dungeon/bossKit.ts.
  const bossKit = concept.isBoss ? {
    multiattack: Math.max(2, block.multiattack ?? 0),
    actions: (block.actions ?? []).map(a => (a.kind === 'aoe' || a.kind === 'debuff') && !a.recharge ? { ...a, recharge: 5 } : a),
  } : {};
  return {
    ...block,
    ...bossKit,
    id: concept.id,
    name: concept.name,
    appearance: concept.appearance,
    creatureType: concept.creatureType,
    size: concept.size,
    ...(role ? { role } : {}),
    ...(concept.isBoss ? { isBoss: true } : {}),
    // A boss's CR is the engine's (dice.ts bossCr), whatever block it came out of — the repair fallback included.
    ...(concept.isBoss ? { cr: concept.targetCr } : {}),
  };
}

export interface Resolution {
  blocks: Map<string, EnemyStatBlock>;
  newTemplates: { key: string; statBlock: EnemyStatBlock }[];
  /** Concept ids whose output was unusable, with what was missing — fed to the repair retry. */
  failed: Map<string, string[]>;
}

/** "swarm-of-rats" read as "rat-swarm", so either wording names the same template. shortcut: English plurals by
 * ending only (-ies, -es after s/x/ch/sh, -s), fine for creature names; upgrade if an odd plural slips through. */
function swarmOrder(slug: string): string {
  const m = /^(.*-)?swarm-of-(.+)$/.exec(slug);
  if (!m) return slug;
  const one = m[2]!.replace(/ies$/, 'y').replace(/(s|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
  return `${m[1] ?? ''}${one}-swarm`;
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
    // A boss is one of a kind: it never stands in for a template, nor becomes one the next dungeon reuses.
    const slot = concept.isBoss ? {} : slotTemplates(bucket, concept.creatureType, concept.size);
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
    const named = slugifyTheme(templateName), canon = swarmOrder(named);
    // A flavoured copy of a template already in the slot ("Brown X" when x is there, "Swarm of Xs" for x-swarm) is that
    // template, not a new one.
    const slug = slot[named] ? named : Object.keys(slot).filter(s => canon === swarmOrder(s) || canon.endsWith(`-${swarmOrder(s)}`)).sort((a, b) => b.length - a.length)[0] ?? named;
    const key = templateKey(concept.creatureType, concept.size, slug);
    const templateAppearance = answer.newTemplate?.appearance?.trim() || concept.appearance;
    const block = instance(concept, numbers(answer.statBlock) as Omit<EnemyStatBlock, 'id' | 'name'>);
    const missing = missingStatFields(block);
    if (missing.length || !slug) { failed.set(concept.id, missing.length ? missing : ['newTemplate.name']); continue; }

    // The model called it new, but the slot (or this batch) already has that exact template — reuse it.
    const existing = slot[slug]?.statBlock ?? claimed.get(key);
    if (!existing && !concept.isBoss) {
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
  if (concept.isBoss) return '  A boss is one of a kind: write it a new template, never reuse one.';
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
        "cr": "number — its target CR above", "hp": "number", "ac": "number", "speed": "number — feet",
        "stats": { "str": "number", "dex": "number", "con": "number", "int": "number", "wis": "number", "cha": "number" },
        "attacks": [{ "name": "string — what it strikes with", "bonus": "number — to hit", "damage": "dice, e.g. 1d8+2", "damageType": "string", "range": "optional — feet, ranged attacks only (shortbow 80, longbow 150, javelin 30); omit for melee" }],
        "actions": "optional — only for roles whose kit needs more than attacks[], see role reference",
        "multiattack": "optional — Boss only: swings per Attack action, see role reference",
        "bodyPlan": "${BODY_PLANS.join('|')} — its body's shape: a skeleton or ogre biped, a wolf quadruped, a wyvern or giant bat winged, a snake or naga serpent, an ooze, swarm or beholder amorphous",
        "damageResistances": ["optional"], "damageImmunities": ["optional"], "damageVulnerabilities": ["optional"],
        "emission": "optional — feet of light it sheds from its own body, as printed (a fire elemental 30, a will-o'-wisp 20, a flameskull 15). Omit for anything that gives off no light."
      },
      "newTemplate": { "name": "new templates only — generic name", "appearance": "new templates only — generic 1-2 sentence physical description for the portrait" }
    }
  ]
}
Every creature id above must appear exactly once. statBlock must always be complete: cr, hp, ac, speed, all six stats, and at least one attack with name, bonus and damage dice.`;
}

async function ask(prompt: string, adapter: StoryProviderAdapter): Promise<ResolvedCreature[]> {
  try {
    const parsed = parseLlmJson<{ creatures?: ResolvedCreature[] }>(await adapter.stream(prompt, () => {}));
    return Array.isArray(parsed.creatures) ? parsed.creatures : [];
  } catch (err) {
    logError('dungeon/creatureResolve:ask', err);
    return [];
  }
}

/**
 * Each new template's body, in one call for the batch: its plan, and only the parts it has beyond it (a beholder's eye
 * stalks) — what partsFor lays over the plan for every creature built on it. Kept on the template, so a reuse never asks
 * again. A failed call leaves them their plan alone.
 */
export async function bodiesFor(templates: { key: string; statBlock: EnemyStatBlock }[], adapter: StoryProviderAdapter): Promise<Map<string, Pick<EnemyStatBlock, 'bodyPlan' | 'parts'>>> {
  if (!templates.length) return new Map();
  const list = templates.map(t => `- "${t.key}": ${t.statBlock.name} (${t.statBlock.creatureType}, ${t.statBlock.size}) — ${t.statBlock.appearance}`).join('\n');
  try {
    const raw = parseLlmJson<{ creatures?: { key?: unknown; bodyPlan?: unknown; extraParts?: unknown }[] }>(await adapter.stream(`For each D&D creature below, its body: ${PARTS_RULE}

${list}

Return ONLY JSON: {"creatures": [{"key": "the key above", "bodyPlan": "...", "extraParts": [...]}]}`, () => {}));
    return new Map((raw.creatures ?? []).flatMap(c => {
      const t = templates.find(x => x.key === c.key);
      const bodyPlan = BODY_PLANS.find(p => p === c.bodyPlan) ?? t?.statBlock.bodyPlan;
      const parts = bossParts(c.extraParts, []);
      return t ? [[t.key, { ...(bodyPlan ? { bodyPlan } : {}), ...(parts.length ? { parts } : {}) }]] : [];
    }));
  } catch (err) {
    logError('dungeon/creatureResolve:bodiesFor', err);
    return new Map();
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

  const bodies = await bodiesFor(newTemplates, adapter);
  const bodyOf = (key: string | undefined) => (key ? bodies.get(key) : undefined) ?? {};
  await recordCreatureTemplates(g, newTemplates.map(t => ({ ...t, statBlock: { ...t.statBlock, ...bodyOf(t.key) } })));
  return concepts.map(c => { const b = blocks.get(c.id); return b ? { ...b, ...bodyOf(b.templateKey) } : fallbackBlock(c, bucket, g); });
}
