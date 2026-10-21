import path from 'path';
import type { CampaignGenre, CreatureCatalogue, CreatureSize, CreatureSizeMap, CreatureTemplate, CreatureType, CreatureTypeMap, EnemyStatBlock } from 'shared';
import { CREATURE_SIZES, CREATURE_TYPES, DEFAULT_CAMPAIGN_GENRE, normalizeCreatureSize, slugifyTheme } from 'shared';
import { CREATURES_DIR, readCreatureCatalogue, writeCreatureCatalogue } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { logError } from '../logger.ts';

/**
 * The creature catalogue: setting -> tone -> type -> size -> template. A template is one canonical,
 * complete stat block plus one portrait. Encounters and dungeons reuse it under their own display
 * names with tweaked numbers ("Mechanic Zombie", "Waitress Husk" -> the `zombie` template), so a
 * campaign full of zombie flavours pays for one portrait instead of one per name — the pre-catalogue
 * pipeline keyed portraits by exact name and ended up with 19 zombies.
 *
 * Both filtering layers are facts, never judgement calls: the type is the D&D creature type (which
 * also drives combat rules, so it has to be right anyway) and the size is printed on the stat block.
 * Body-shape and rank axes were tried and rejected in SCOPING for being open to interpretation.
 */

/** Old campaigns predate WorldMeta.genre — they read and write the default bucket rather than none. */
export function catalogueGenre(genre: CampaignGenre | undefined): CampaignGenre {
  return genre ?? DEFAULT_CAMPAIGN_GENRE;
}

export function templateKey(type: CreatureType, size: CreatureSize, slug: string): string {
  return `${type}/${size}/${slug}`;
}

export function parseTemplateKey(key: unknown): { type: CreatureType; size: CreatureSize; slug: string } | undefined {
  if (typeof key !== 'string') return undefined;
  const [type, size, slug, ...rest] = key.split('/');
  if (rest.length || !slug || slug !== slugifyTheme(slug)) return undefined;
  if (!CREATURE_TYPES.includes(type as CreatureType) || !CREATURE_SIZES.includes(size as CreatureSize)) return undefined;
  return { type: type as CreatureType, size: size as CreatureSize, slug };
}

/** Path segments shared by the storage dir and the URL, so the write side and the route agree. */
function templateSegments(genre: CampaignGenre, key: string): string[] {
  const parsed = parseTemplateKey(key);
  if (!parsed) throw new Error(`Invalid creature template key: ${key}`);
  return [genre.setting, genre.tone, slugifyTheme(parsed.type), slugifyTheme(parsed.size), parsed.slug];
}

export function templateDir(genre: CampaignGenre, key: string): string {
  return path.join(CREATURES_DIR, ...templateSegments(genre, key));
}

export function templatePortraitUrl(genre: CampaignGenre, key: string): string {
  return `/api/creatures/${templateSegments(genre, key).join('/')}/portrait_01.jpg`;
}

export async function readCreatureBucket(genre: CampaignGenre | undefined): Promise<CreatureTypeMap> {
  const g = catalogueGenre(genre);
  return (await readCreatureCatalogue())[g.setting]?.[g.tone] ?? {};
}

export function slotTemplates(bucket: CreatureTypeMap, type: CreatureType, size: CreatureSize): Record<string, CreatureTemplate> {
  return bucket[type]?.[size] ?? {};
}

export const FULL_SHEET_COUNT = 5;

export interface SlotOffer {
  /** Every template in the slot, one cheap line each — so nothing in the slot is ever hidden. */
  index: { slug: string; name: string; cr: number }[];
  /** Full stat sheets for the FULL_SHEET_COUNT templates nearest the concept's target CR, as tweak reference. */
  sheets: { slug: string; statBlock: EnemyStatBlock }[];
}

/**
 * What the resolve call is shown for one concept. Pure — the reuse decision rides on it, and it must
 * be checkable without a model call (see creatureCatalogue.selfcheck.ts).
 *
 * Two tiers because a slot can grow: the full index keeps every template pickable however many there
 * are, while only the nearest-by-CR get the ~300-token full sheet. A zombie concept at CR 1/4 gets
 * the zombie's sheet, not the vampire's.
 */
export function slotOffer(slot: Record<string, CreatureTemplate>, targetCr: number): SlotOffer {
  const entries = Object.entries(slot).sort(([a], [b]) => a.localeCompare(b));
  const index = entries.map(([slug, t]) => ({ slug, name: t.statBlock.name, cr: t.statBlock.cr }));
  const sheets = [...entries]
    .sort(([a, x], [b, y]) => Math.abs(x.statBlock.cr - targetCr) - Math.abs(y.statBlock.cr - targetCr) || a.localeCompare(b))
    .slice(0, FULL_SHEET_COUNT)
    .map(([slug, t]) => ({ slug, statBlock: t.statBlock }));
  return { index, sheets };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * Names every field a stat block is missing or has malformed; empty means complete. A template is
 * reused by every future encounter in its bucket, so an incomplete one would spread — nothing that
 * fails this is ever recorded (and the resolve call repairs or falls back rather than using it).
 */
export function missingStatFields(sb: Partial<EnemyStatBlock> | undefined): string[] {
  if (!sb) return ['statBlock'];
  const missing: string[] = [];
  if (!isText(sb.name)) missing.push('name');
  if (!isNum(sb.cr) || sb.cr < 0) missing.push('cr');
  if (!isNum(sb.hp) || sb.hp <= 0) missing.push('hp');
  if (!isNum(sb.ac) || sb.ac <= 0) missing.push('ac');
  if (!isNum(sb.speed) || sb.speed < 0) missing.push('speed');
  for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
    if (!isNum(sb.stats?.[k])) missing.push(`stats.${k}`);
  }
  if (!Array.isArray(sb.attacks) || !sb.attacks.length) missing.push('attacks');
  else sb.attacks.forEach((a, i) => {
    if (!isText(a?.name) || !isNum(a?.bonus) || !isText(a?.damage)) missing.push(`attacks[${i}]`);
  });
  if (!CREATURE_TYPES.includes(sb.creatureType as CreatureType)) missing.push('creatureType');
  if (!CREATURE_SIZES.includes(sb.size as CreatureSize)) missing.push('size');
  if (!isText(sb.appearance)) missing.push('appearance');
  return missing;
}

/** Only the printed stat block — per-encounter state (ownerId, conditions, role, isBoss, portraitSrc)
 * never belongs to the template every future instance is built from. `actions` are left out too:
 * they're the role's kit (a Healer's heal, a Conjurer's summon), and role is chosen per instance. */
export function templateStatBlock(slug: string, sb: EnemyStatBlock): EnemyStatBlock {
  const { name, cr, creatureType, size, hp, ac, speed, stats, attacks, appearance, damageResistances, damageVulnerabilities, damageImmunities, emission, bodyPlan } = sb;
  return {
    id: slug, name, cr, hp, ac, speed, stats, attacks,
    ...(creatureType ? { creatureType } : {}),
    size: normalizeCreatureSize(size),
    ...(appearance ? { appearance } : {}),
    ...(damageResistances?.length ? { damageResistances } : {}),
    ...(damageVulnerabilities?.length ? { damageVulnerabilities } : {}),
    ...(damageImmunities?.length ? { damageImmunities } : {}),
    ...(emission ? { emission } : {}),
    ...(bodyPlan ? { bodyPlan } : {}),
  };
}

/**
 * Adds new templates to one genre bucket. Pure; first-seen wins (an existing template is never
 * overwritten by a later, possibly tweaked, copy) and incomplete blocks are skipped.
 */
export function mergeCreatureTemplates(
  catalogue: CreatureCatalogue,
  genre: CampaignGenre,
  templates: { key: string; statBlock: EnemyStatBlock }[],
): { catalogue: CreatureCatalogue; added: string[] } {
  const bucket: CreatureTypeMap = { ...(catalogue[genre.setting]?.[genre.tone] ?? {}) };
  const added: string[] = [];
  for (const { key, statBlock } of templates) {
    const parsed = parseTemplateKey(key);
    if (!parsed || missingStatFields(statBlock).length) continue;
    const sizes: CreatureSizeMap = { ...(bucket[parsed.type] ?? {}) };
    const slot = { ...(sizes[parsed.size] ?? {}) };
    if (slot[parsed.slug]) continue;
    slot[parsed.slug] = { statBlock: templateStatBlock(parsed.slug, statBlock), path: templateDir(genre, key) };
    sizes[parsed.size] = slot;
    bucket[parsed.type] = sizes;
    added.push(key);
  }
  if (!added.length) return { catalogue, added };
  return {
    catalogue: { ...catalogue, [genre.setting]: { ...(catalogue[genre.setting] ?? {}), [genre.tone]: bucket } },
    added,
  };
}

/**
 * Runs async read-modify-write jobs one at a time, in call order. Two encounters starting together
 * would otherwise both read the same catalogue and the second write would silently drop the first's
 * new templates — the same lost-update shape that corrupted the old per-creature stats.json files.
 *
 * ponytail: in-process only — two API instances sharing one store can still race. See the Laterbase.
 */
export function serialized(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return job => {
    const run = tail.then(job);
    tail = run.catch(() => undefined);
    return run;
  };
}

const catalogueWrites = serialized();

/** Best-effort, same contract as recordPropSprites: logs and swallows, never fails the caller. */
export async function recordCreatureTemplates(genre: CampaignGenre | undefined, templates: { key: string; statBlock: EnemyStatBlock }[]): Promise<void> {
  if (!templates.length) return;
  const g = catalogueGenre(genre);
  try {
    await catalogueWrites(async () => {
      const { catalogue, added } = mergeCreatureTemplates(await readCreatureCatalogue(), g, templates);
      if (added.length) await writeCreatureCatalogue(catalogue);
    });
  } catch (err) {
    logError('dungeon/creatureCatalogue:recordCreatureTemplates', err);
  }
}

/**
 * The storage key a creature entity's portrait lives under, taken from its portraitSrc — same trick
 * resourceUsage.ts's propStorageKey uses: the URL already encodes the full path, so nothing has to be
 * reconstructed from a genre the dungeon doesn't carry. e.g. "modern/horror/undead/medium/zombie".
 */
export function creatureStorageKey(portraitSrc: string): string {
  return portraitSrc.replace(/^\/api\/creatures\//, '').replace(/\/[^/]*$/, '');
}

/** Inverse of templateSegments — the catalogue coordinates behind a template's storage key. */
export function parseStorageKey(key: string): { genre: CampaignGenre; type: CreatureType; size: CreatureSize; slug: string } | undefined {
  const [setting, tone, typeSeg, sizeSeg, slug, ...rest] = key.split('/');
  if (rest.length || !setting || !tone || !slug) return undefined;
  const type = CREATURE_TYPES.find(t => slugifyTheme(t) === typeSeg);
  const size = CREATURE_SIZES.find(s => slugifyTheme(s) === sizeSeg);
  if (!type || !size) return undefined;
  return { genre: { setting, tone } as CampaignGenre, type, size, slug };
}

/**
 * Removes a catalogue template by storage key: its catalogue entry AND its portrait (a template with
 * its portrait gone would just be redrawn, which isn't what a delete means). Callers check usage first.
 * Nemesis portraits live in their campaign and go with it (see creaturePortraits.ts).
 */
export async function deleteCreatureResource(key: string): Promise<void> {
  const parsed = parseStorageKey(key);
  if (parsed) {
    await catalogueWrites(async () => {
      const catalogue = await readCreatureCatalogue();
      const slot = catalogue[parsed.genre.setting]?.[parsed.genre.tone]?.[parsed.type]?.[parsed.size];
      if (!slot?.[parsed.slug]) return;
      delete slot[parsed.slug];
      await writeCreatureCatalogue(catalogue);
    });
  }
  await getMediaStore().deletePrefix(path.join(CREATURES_DIR, key));
}
