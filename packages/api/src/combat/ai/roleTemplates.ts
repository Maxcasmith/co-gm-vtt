import { readFileSync } from 'fs';
import type { Setback, EnemyAction, EnemyRole, Manoeuvre } from 'shared';
import { ENEMY_ROLES } from 'shared';

/**
 * Per-role template — roleTemplates.json is the source of truth. `tactics` is the Manoeuvre tree
 * (same shape party allies author in the AI tab) a creature of that role starts with; `description`
 * and `generationPrompt` + `exampleActions` feed the LLM encounter generator
 * (session-processor/imagePrompts.ts) so generated stat blocks carry the actions[] the tactics use.
 */
export interface RoleTemplate {
  role: EnemyRole;
  description: string;
  generationPrompt: string;
  exampleActions: EnemyAction[];
  tactics: Manoeuvre[];
  /** What kind of turn a boss of this kind takes when badly hurt — a hint its setbacks are composed from (dungeon/bossKit.ts),
   * never a menu. Absent on roles a boss isn't built from (Commander, Civilian, Boss). */
  setbackArchetype?: string;
  /** The setback it falls back to when composing one fails: "{name}" is the boss's name, a "$own" damage type its own. */
  setbackFallback?: Setback;
}

// ponytail: read at runtime beside this file — tsc doesn't copy .json into dist, so a built deploy must copy it.
export const ROLE_TEMPLATES = JSON.parse(
  readFileSync(new URL('./roleTemplates.json', import.meta.url), 'utf-8'),
) as Record<EnemyRole, RoleTemplate>;

/** A creature's starting tactics: its role's template (an unassigned role plays as Infantry), deep-copied so per-creature edits never touch the template. */
export function tacticsForRole(role: EnemyRole | undefined): Manoeuvre[] {
  return structuredClone(ROLE_TEMPLATES[role ?? 'Infantry'].tactics);
}

/** Formats every role template into an LLM-prompt-ready block — see generateEncounterEnemies. */
export function renderRoleTemplatesForPrompt(): string {
  return ENEMY_ROLES.map(role => {
    const t = ROLE_TEMPLATES[role];
    const examples = t.exampleActions.length ? `\n  Example actions[]: ${JSON.stringify(t.exampleActions)}` : '';
    return `- ${role}: ${t.description}\n  ${t.generationPrompt}${examples}`;
  }).join('\n');
}
