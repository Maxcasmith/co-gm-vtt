import type { BodyPartSpec } from 'shared';
import { BODY_PART_KINDS, BODY_PLANS, anatomyOf } from 'shared';

/**
 * A creature's body as a model writes it — boss (dungeon/bossKit.ts) or any new template (creatureResolve.ts) alike: its
 * plan, and only the parts it has beyond that plan's. Its own module so both can use it without a cycle.
 */

const text = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** How a body is told — its plan's own parts, and only what it has beyond them. */
export const PARTS_RULE = `"bodyPlan", one of ${BODY_PLANS.map(p => `${p} (${anatomyOf(p).map(s => s.name).join(', ') || 'no parts, just a body'})`).join(' | ')}. "extraParts": ONLY parts its body has BEYOND that plan's — a beholder's eye stalks, a hydra's second head, a scorpion's stinger. Most creatures have none: a vampire or a goblin is just a biped, so []. Each {"name", "kind": ${BODY_PART_KINDS.join('|')}}.`;

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
/** "head5" or "head 5" as the prose says it, "fifth head" — a numbered name read out in the fight as a label. */
export function partName(name: string): string {
  const m = name.match(/^([a-z][a-z -]*?)[\s_-]*(\d+)$/i);
  const nth = m ? ORDINALS[Number(m[2]) - 1] : undefined;
  return m && nth ? `${nth} ${m[1]!.trim()}` : name;
}

/** Parts of a known kind, holding only abilities the creature really has (by name, any case). */
export function bossParts(raw: unknown, abilities: string[], planParts: string[] = []): BodyPartSpec[] {
  const known = new Map(abilities.map(a => [a.toLowerCase(), a]));
  return (Array.isArray(raw) ? raw : []).flatMap((p: Partial<Record<keyof BodyPartSpec, unknown>> | null) => {
    const raw = text(p?.name);
    const name = raw && partName(raw);
    const kind = BODY_PART_KINDS.find(k => k === p?.kind);
    if (!name || !kind) return [];
    const holds = (Array.isArray(p!.holds) ? p!.holds : []).flatMap(h => typeof h === 'string' && known.has(h.toLowerCase()) ? [known.get(h.toLowerCase())!] : []);
    return [{ name, kind, ...(holds.length ? { holds } : {}) }];
  }).slice(0, 6).map((p, i, all) => {
    // Five parts all called "tendril" can't be aimed at apart — nor an extra "head" beside its plan's: the second one on is
    // "second tendril", and so on.
    const nth = [...planParts, ...all.slice(0, i).map(q => q.name)].filter(q => q.toLowerCase() === p.name.toLowerCase()).length;
    return nth && ORDINALS[nth] ? { ...p, name: `${ORDINALS[nth]} ${p.name}` } : p;
  });
}

