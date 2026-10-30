import type { CampaignGenre, EnemyAction, EnemyRole, EnemyStatBlock, RosterKit, RosterVariant } from 'shared';
import { CREATURE_TYPES, DUNGEON_MAX_SIZE, DUNGEON_SIZES, PICKABLE_ROLES, capSize, cleanTemperament, normalizeCreatureSize, normalizeCreatureType, slugifyTheme } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { ROLE_TEMPLATES } from '@/combat/ai/roleTemplates.ts';
import { resolveCreatures } from './creatureResolve.ts';
import { bossAttacks, crSpace, enemyAction } from './bossKit.ts';
import { stageContext, type Skeleton, type StageContext } from './manifestStages.ts';
import { TEMPERAMENT_FIELD } from './manifest.ts';
import { DEFAULT_ENEMY_SIDE, sideText } from '@/session-processor/imagePrompts.ts';

/**
 * D0 roster (Max, 2026-10-28) — the kinds of ordinary enemy a place fields, written once at generation: each one
 * creature, one catalogue template, the roles it may be bought as and its rank. Then, for each variant in each of its
 * roles, its kit: attacks, the actions the role is nothing without, and an ordered ladder of upgrade pieces. Numbers are
 * never written here: each fight buys them for the party at session start (dungeon/encounterBuild.ts), and the dice
 * written here only give each attack and piece its shape (fitDice).
 */

type Progress = (stage: string) => void;
export type RosterRole = RosterVariant['roles'][number];
/** The roles a variant may fill: any a fight is bought from — never the boss's, never a bystander. */
export const ROSTER_ROLES = PICKABLE_ROLES.filter((r): r is RosterRole => r !== 'Civilian');
/** A role whose kit is its actions (a healer's heal) — given free with the body; the rest fight with their attacks. */
export const castsIn = (role: EnemyRole) => ROLE_TEMPLATES[role].exampleActions.length > 0;
const RANKS = ['minion', 'regular', 'heavy'] as const;
/** The CR a rank's template is looked up near — only which template and portrait it gets; its numbers are bought. */
const RANK_CR: Record<RosterVariant['rank'], number> = { minion: 0.25, regular: 1, heavy: 4 };
/** Most upgrade pieces a kit's ladder holds — the most a fight can buy for one group. */
export const LADDER = 3;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;

// ── The roster ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A kind as the roster call writes it, before its template, weights and kits. */
export type RawVariant = Omit<RosterVariant, 'weights' | 'kits' | 'block'>;

function rosterPrompt(c: StageContext, s: Skeleton): string {
  const cast = s.creatures.map(x => `- ${x.name}${x.isBoss ? ' (the boss)' : ''}${sideText(x.side) ? `, fights for ${sideText(x.side)}` : ''}: ${x.appearance ?? ''}`).join('\n');
  return `${stageContext(c)}
The story's own creatures, already written:
${cast || '- none'}

YOUR JOB: the kinds of ordinary enemy this place fields — the guards, beasts and servants its fights are made from, besides the story's own creatures. Every fight here is put together from this list and nothing else, so make it what the place would really hold, and varied enough to make different fights.

Return ONLY JSON:
{
  "variants": [{
    "id": "kebab-slug, unique",
    "name": "what the party would call one of them — a kind, not a person",
    "appearance": "1-2 sentences, what one looks like (build, colouring, gear). Non-graphic — no blood, gore or wounds. Feeds an image generator.",
    "creatureType": "one of: ${CREATURE_TYPES.join('|')} — the D&D creature type as printed",
    "size": "one of: ${DUNGEON_SIZES.join('|')} — the D&D size as printed",
    "roles": ["1-2 of: ${ROSTER_ROLES.map(r => `${r} (${ROLE_TEMPLATES[r].description})`).join(' | ')}"],
    "rank": "minion|regular|heavy — minion: the weakest, met in numbers. regular: a trained fighter, the usual foe. heavy: rare and big, one can hold up a whole party for a while.",
    "side": "who it fights for — the EXACT side name of the story's creatures it serves, or a short new one for a kind that answers to none of them (vermin, a beast that preys on them all)",
    "temperament": ${TEMPERAMENT_FIELD}
  }]
}

3-5 variants. A variant is one kind of creature: its roles are only the ways that same creature could fight — one that swings a weapon or draws a bow is never also the one casting spells; a spellcaster is a variant of its own. Between them, at least three different roles, and at least one variant of each rank the place would hold. Never the boss or a story creature again.`;
}

function checkRoster(raw: unknown): RawVariant[] | string {
  const got = list<Record<string, unknown>>(obj(raw).variants);
  const seen = new Set<string>();
  const variants = got.flatMap(v => {
    const name = str(v.name);
    const roles = [...new Set(list<unknown>(v.roles).flatMap(r => ROSTER_ROLES.filter(x => x === r)))].slice(0, 2);
    const rank = RANKS.find(r => r === v.rank);
    if (!name || !roles.length || !rank) return [];
    let id = slugifyTheme(str(v.id) || name);
    while (seen.has(id)) id = `${id}-2`;
    seen.add(id);
    const temperament = cleanTemperament(v.temperament);
    return [{ id, name, appearance: str(v.appearance) || name, creatureType: normalizeCreatureType(v.creatureType), size: capSize(normalizeCreatureSize(v.size), DUNGEON_MAX_SIZE), roles, rank, side: sideText(v.side) ?? DEFAULT_ENEMY_SIDE.name, ...(temperament ? { temperament } : {}) }];
  });
  const found: string[] = [];
  if (variants.length < 2) found.push(`${variants.length} usable variants — write 3-5, each with a name, 1-2 real roles and a rank.`);
  if (new Set(variants.flatMap(v => v.roles)).size < 2) found.push('Between them the variants need at least two different roles — three is better.');
  return found.length ? found.join(' ') : variants.slice(0, 5);
}

/** A variant's template, by its first role at its rank's CR (the catalogue's batched call), and its weights from it. */
async function templatesFor(variants: RawVariant[], genre: CampaignGenre | undefined, adapter: StoryProviderAdapter) {
  const blocks = await resolveCreatures(variants.map(v => ({ id: v.id, name: v.name, creatureType: v.creatureType, size: v.size, targetCr: RANK_CR[v.rank], appearance: v.appearance, role: v.roles[0]! })), genre, 'any party — its numbers are set later', adapter);
  return new Map(blocks.map(b => [b.id, b]));
}

/**
 * A template's stats against what its CR expects (crSpace), each on its own — tough but easy to hit is HP high and AC
 * low, its attack whatever its attack is. Shifted the way groupNumbers reads them (AC and to-hit: 6 a whole weight).
 */
export function weightsOf(b: Pick<EnemyStatBlock, 'cr' | 'hp' | 'ac' | 'attacks' | 'multiattack'>): RosterVariant['weights'] {
  const s = crSpace(b.cr);
  const clamp = (x: number) => Math.round(Math.max(0.5, Math.min(1.5, Number.isFinite(x) ? x : 1)) * 100) / 100;
  const best = b.attacks.reduce((t, a) => Math.max(t, avg(a.damage)), 0);
  const bonus = b.attacks.reduce((t, a) => Math.max(t, a.bonus), -Infinity);
  return {
    hp: clamp(b.hp / s.hp),
    ac: clamp(1 + (b.ac - s.ac) / 6),
    hit: clamp(Number.isFinite(bonus) ? 1 + (bonus - s.bonus) / 6 : 1),
    dmg: clamp(best ? (best * (b.multiattack ?? 1)) / Math.max(1, s.dpr) : 1),
  };
}
const avg = (f: string) => [...f.matchAll(/(\d*)d(\d+)|([+-]?\d+)/g)].reduce((t, m) => t + (m[2] ? (Number(m[1] || 1) * (Number(m[2]) + 1)) / 2 : Number(m[3] ?? 0)), 0);

// ── Kits ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const ACTION_SHAPE = '{"name", "kind": aoe|debuff|buff|heal|summon (summon: a Conjurer only), "range": feet, and for aoe "radius", "damage": dice, "damageType", "saveAbility"; for debuff "durationRounds", "saveAbility", and "rollPenaltyDie" (4-8) or "acPenalty" (1-4); for buff "durationRounds", and "rollBonusDie" (4-8) or "acBonus" (1-4); for heal "healFormula": dice; for summon "templateRole": a role from above, "count" 1-2, "triggerRoundsUnchallenged" 1-3}';

function kitPrompt(v: RawVariant, role: RosterRole, template: EnemyStatBlock | undefined): string {
  const t = ROLE_TEMPLATES[role];
  const has = template?.attacks.length ? `\nIts catalogue stat block attacks with: ${template.attacks.map(a => `${a.name} (${a.damage}${a.range ? `, ${a.range} ft` : ''})`).join(', ')}.` : '';
  return `A D&D 2024 creature: ${v.name} — ${v.creatureType}, ${v.size}, a ${v.rank}. Looks like: ${v.appearance}${has}
It fights as ${role}: ${t.description}
${t.generationPrompt}

YOUR JOB: how ${v.name} fights as ${role} — its own moves, made from what it is, never generic ("Strike", "Slam" alone).
- "attacks": 1-2 attacks that suit ${role}, each {"name", "damage": dice, "damageType", "range": feet, only for a ranged attack}.
- "actions": ${castsIn(role) ? `the 1-2 actions ${role} is nothing without, as the guidance above says` : 'none — answer []'}.
- "upgrades": up to ${LADDER} more actions it could learn as it grows stronger, in order — the first is the one it gains first. Each new, never one of the above again.
The game sets every number (to-hit, damage, DC) for the party it meets: write dice for their shape only.
Each action is ${ACTION_SHAPE}.
Return ONLY JSON: {"attacks": [...], "actions": [...], "upgrades": [...]}`;
}

/** One action as the engine runs it — the boss's sanitizer for area, debuff and buff, and the heal and summon it lacks. */
function kitAction(raw: unknown, i: number): EnemyAction | undefined {
  const a = obj(raw);
  const name = str(a.name);
  if (!name) return undefined;
  const id = `kit-${i}`;
  const range = Math.max(5, Math.min(120, Math.round((typeof a.range === 'number' ? a.range : 30) / 5) * 5));
  if (a.kind === 'heal') {
    const heal = str(a.healFormula).replace(/\s/g, '').match(/^\d+d\d+([+-]\d+)?/)?.[0];
    return heal ? { id, kind: 'heal', name, range, healFormula: heal } : undefined;
  }
  if (a.kind === 'summon') {
    const templateRole = ROSTER_ROLES.find(r => r === a.templateRole) ?? 'Infantry';
    const n = (v: unknown, lo: number, hi: number, d: number) => Math.max(lo, Math.min(hi, Math.round(typeof v === 'number' ? v : d)));
    return { id, kind: 'summon', name, templateRole, count: n(a.count, 1, 2, 1), triggerRoundsUnchallenged: n(a.triggerRoundsUnchallenged, 1, 3, 2) };
  }
  return enemyAction(raw, i, 0);
}

/** Its actions as the engine runs them. A summon only for a Conjurer: anyone's adds bodies the fight's buy never priced
 * (a local model put one on nearly every ladder, 2026-10-28). */
const actionsOf = (raw: unknown, from: number, role: RosterRole) => list<unknown>(raw).map((a, i) => kitAction(a, from + i)).filter((a): a is EnemyAction => !!a && (a.kind !== 'summon' || role === 'Conjurer'));

function checkKit(role: RosterRole) {
  return (raw: unknown): RosterKit | string => {
    const r = obj(raw);
    const attacks = bossAttacks(list<object>(r.attacks).map(a => ({ bonus: 0, ...a }))).slice(0, 2);
    const actions = castsIn(role) ? actionsOf(r.actions, 0, role).slice(0, 2) : [];
    const ladder = actionsOf(r.upgrades, actions.length, role).slice(0, LADDER);
    const found: string[] = [];
    if (!attacks.length) found.push('it needs 1-2 attacks, each with a name and "damage" dice.');
    if (castsIn(role) && !actions.length) found.push(`as ${role} it needs its 1-2 actions, each a full ${ACTION_SHAPE}.`);
    return found.length ? found.join(' ') : { attacks, actions, ladder };
  };
}

/** What a kit falls back to when its call fails: its template's attacks (or a plain one) and its role's own actions. */
function fallbackKit(role: RosterRole, template: EnemyStatBlock | undefined): RosterKit {
  const attacks = template?.attacks.length ? template.attacks.slice(0, 2) : [{ name: role === 'Ranged' || role === 'Artillery' ? 'Shot' : 'Strike', bonus: 0, damage: '1d6', ...(role === 'Ranged' ? { range: 80 } : {}) }];
  return { attacks, actions: castsIn(role) ? structuredClone(ROLE_TEMPLATES[role].exampleActions) : [], ladder: [] };
}

// ── The stage ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The roster, whole: its variants, their templates and weights, and a kit for each of their roles — every kit its own
 * call, all at once. No roster at all (its call failed): undefined, and the place's fights are left to its story. */
export async function writeRoster(c: StageContext, s: Skeleton, genre: CampaignGenre | undefined, a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress): Promise<RosterVariant[] | undefined> {
  progress('Choosing who guards the place…');
  const raw = await focused('manifest roster', a, onToken, rosterPrompt(c, s), checkRoster);
  if (!raw?.length) return undefined;
  const templates = await templatesFor(raw, genre, a);
  progress('Arming the guards…');
  return armRoster(raw, templates, a, onToken);
}

/** Each kind's template made its block and weights, and a kit for each of its roles — every kit its own call, all at
 * once. `templates` by kind id; resolveCreatures answers every concept (its fallback block if nothing else). */
export async function armRoster(raw: RawVariant[], templates: Map<string, EnemyStatBlock>, a: StoryProviderAdapter, onToken: (t: string) => void): Promise<RosterVariant[]> {
  return Promise.all(raw.map(async v => {
    const template = templates.get(v.id)!;
    const kits = Object.fromEntries(await Promise.all(v.roles.map(async role => [role, await focused(`roster kit ${v.id} ${role}`, a, onToken, kitPrompt(v, role, template), checkKit(role)) ?? fallbackKit(role, template)] as const)));
    // Each piece's id its own across the kit: the actions it starts with, then its ladder.
    for (const [role, kit] of Object.entries(kits)) [...kit.actions, ...kit.ladder].forEach((x, i) => { x.id = `${v.id}-${role}-${i}`; });
    return { ...v, block: template, weights: weightsOf(template), kits };
  }));
}
