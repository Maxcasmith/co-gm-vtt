import type { BodyPartSpec } from 'shared';
import { BODY_PART_KINDS, BODY_PLANS, anatomyOf } from 'shared';

/**
 * A creature's body as a model writes it — boss (dungeon/bossKit.ts) or any new template (creatureResolve.ts) alike: its
 * plan, and only the parts it has beyond that plan's. Its own module so both can use it without a cycle.
 */

const text = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** How a body is told — its plan's own parts, and only what it has beyond them. */
export const PARTS_RULE = `"bodyPlan", one of ${BODY_PLANS.map(p => `${p} (${anatomyOf(p).map(s => s.name).join(', ') || 'no parts, just a body'})`).join(' | ')}. "extraParts": ONLY parts its body has BEYOND that plan's — a beholder's eye stalks, a hydra's second head, a scorpion's stinger. Most creatures have none: a vampire or a goblin is just a biped, so []. Each {"name", "kind": ${BODY_PART_KINDS.join('|')}}.`;

/** Parts of a known kind, holding only abilities the creature really has (by name, any case). */
export function bossParts(raw: unknown, abilities: string[]): BodyPartSpec[] {
  const known = new Map(abilities.map(a => [a.toLowerCase(), a]));
  return (Array.isArray(raw) ? raw : []).flatMap((p: Partial<Record<keyof BodyPartSpec, unknown>> | null) => {
    const name = text(p?.name);
    const kind = BODY_PART_KINDS.find(k => k === p?.kind);
    if (!name || !kind) return [];
    const holds = (Array.isArray(p!.holds) ? p!.holds : []).flatMap(h => typeof h === 'string' && known.has(h.toLowerCase()) ? [known.get(h.toLowerCase())!] : []);
    return [{ name, kind, ...(holds.length ? { holds } : {}) }];
  }).slice(0, 6);
}

