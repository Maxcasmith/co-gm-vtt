// Small readers the level-4 spell tests share.
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { SLUG } from '@/spells/fixture.ts';

/** The d20 mode of a skill check `id` would roll now. */
export const checkModeOf = async (id: string, skill: string) => (await rollSkillCheck(SLUG, id, skill, 10)).breakdown?.mode;
