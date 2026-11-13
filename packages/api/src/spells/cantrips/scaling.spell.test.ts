// Cantrip scaling (2024 PHB): a damage cantrip gains one die at character levels 5, 11 and 17 — total character level,
// not a class's (the cast paths pass char.level as casterLevel). Every damage cantrip in the compendium, read off its
// combat data: direct damage (onHit / onSave / Toll the Dead's hurt-target branch), a hook's damage (Booming Blade's
// move), a conjured weapon (Produce Flame). Eldritch Blast gains beams instead; Shillelagh swaps its die. Pure data, no
// fixture server.
//   LLM_STUB=1 npx vitest run src/spells/cantrips/scaling.spell.test.ts   (from packages/api)
import { describe, test } from 'vitest';
import assert from 'node:assert';
import type { Scaling, Spell } from 'shared';
import { resolveSpellDamageDice, spellTargetCount } from 'shared';
import { ALL_SPELLS } from '@/routes/spells.ts';

const TIERS = [1, 5, 11, 17];
const cantrips = ALL_SPELLS.filter(s => s.level === 0);
const byName = (name: string) => cantrips.find(s => s.name === name)!;

/** Every damage scaling a cantrip carries, labelled by where it sits. */
function damageScalings(spell: Spell): [string, Scaling][] {
  const c = spell.combat;
  if (!c) return [];
  const effects = ([['onHit', c.onHit], ['onSave', c.onSave], ['onHitIfTargetMissingHp', c.onHitIfTargetMissingHp]] as const)
    .flatMap(([where, list]) => (list ?? []).filter(e => e.type === 'damage' && e.scaling).map((e): [string, Scaling] => [where, e.scaling!]));
  const hooks = (c.hooks ?? []).filter(h => h.scaling && h.type !== 'weaponAttackOverride').map((h): [string, Scaling] => [`hook ${h.type}`, h.scaling!]);
  const weapon = c.grantsWeapon?.damageScaling ? [['grantsWeapon', c.grantsWeapon.damageScaling] as [string, Scaling]] : [];
  return [...effects, ...hooks, ...weapon];
}

/** "2d8" → [2, 8]; no dice (a blade cantrip's rider at level 1) → [0, undefined]. */
const parse = (dice: string | undefined): [number, number | undefined] => {
  const m = dice?.match(/^(\d+)d(\d+)$/);
  return m ? [Number(m[1]), Number(m[2])] : [0, undefined];
};

describe('Cantrip scaling', () => {
  test('every damage cantrip gains exactly one die of the same size at 5, 11 and 17', () => {
    const scaled = cantrips.filter(s => s.name !== 'Eldritch Blast' && damageScalings(s).length);
    assert.ok(scaled.length >= 20, `found ${scaled.length}`);
    for (const spell of scaled) {
      for (const [where, scaling] of damageScalings(spell)) {
        const dice = TIERS.map(l => parse(resolveSpellDamageDice(scaling, l, 0)));
        const label = `${spell.name} (${where}): ${TIERS.map(l => resolveSpellDamageDice(scaling, l, 0) ?? '—').join(' ')}`;
        for (let i = 1; i < dice.length; i++) assert.strictEqual(dice[i]![0], dice[i - 1]![0] + 1, label);
        const sizes = new Set(dice.map(d => d[1]).filter(Boolean));
        assert.strictEqual(sizes.size, 1, `${label}: one die size`);
      }
    }
  });

  test('the in-between levels hold: 4 is level 1\'s dice, 10 is 5\'s, 16 is 11\'s', () => {
    const fireBolt = damageScalings(byName('Fire Bolt'))[0]![1];
    assert.deepStrictEqual([1, 4, 5, 10, 11, 16, 17, 20].map(l => resolveSpellDamageDice(fireBolt, l, 0)), ['1d10', '1d10', '2d10', '2d10', '3d10', '3d10', '4d10', '4d10']);
  });

  test('the ones with a twist: Toll the Dead\'s d12 branch, Booming Blade\'s rider and move, Produce Flame\'s conjured flame', () => {
    const at = (name: string, where: string) => {
      const s = damageScalings(byName(name)).find(([w]) => w === where)![1];
      return TIERS.map(l => resolveSpellDamageDice(s, l, 0) || '—');
    };
    assert.deepStrictEqual(at('Toll the Dead', 'onHit'), ['1d8', '2d8', '3d8', '4d8']);
    assert.deepStrictEqual(at('Toll the Dead', 'onHitIfTargetMissingHp'), ['1d12', '2d12', '3d12', '4d12']);
    assert.deepStrictEqual(at('Booming Blade', 'onHit'), ['—', '1d8', '2d8', '3d8'], 'no extra thunder on the hit until 5');
    assert.deepStrictEqual(at('Booming Blade', 'hook movementDamage'), ['1d8', '2d8', '3d8', '4d8']);
    assert.deepStrictEqual(at('Produce Flame', 'grantsWeapon'), ['1d8', '2d8', '3d8', '4d8']);
  });

  test('Eldritch Blast: one more beam at 5, 11 and 17 (each still 1d10)', () => {
    const eb = byName('Eldritch Blast');
    assert.deepStrictEqual(TIERS.map(l => spellTargetCount(eb, 0, l).max), [1, 2, 3, 4]);
    assert.deepStrictEqual(TIERS.map(l => resolveSpellDamageDice(damageScalings(eb)[0]![1], l, 0)), ['1d10', '1d10', '1d10', '1d10']);
  });

  test('Shillelagh: the weapon\'s die becomes d8, d10 at 5, d12 at 11, 2d6 at 17', () => {
    const hook = byName('Shillelagh').combat!.hooks!.find(h => h.type === 'weaponAttackOverride')!;
    assert.deepStrictEqual(TIERS.map(l => resolveSpellDamageDice(hook.scaling, l, 0)), ['1d8', '1d10', '1d12', '2d6']);
  });

  test('no damage cantrip is missed: every cantrip whose text deals dice of damage has a scaling the tests above read', () => {
    const dealsDice = (s: Spell) => /\b\d+d\d+\b[^.]*damage/i.test(s.text);
    const missed = cantrips.filter(s => dealsDice(s) && !damageScalings(s).length && s.name !== 'Shillelagh').map(s => s.name);
    assert.deepStrictEqual(missed, []);
  });
});
