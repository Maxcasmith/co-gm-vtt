// A creature attack of several damage types (EnemyStatBlock attacks' `extra`) is one hit: each type meets its own
// resistances, and everything that answers the hit (a Reaction, concentration, a death ward) happens once, on all of it.
import { describe, expect, it } from 'vitest';
import type { DamageContext } from 'shared';
import { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import { DamageResistanceHook } from '@/combat/stateEngine/hooks/DamageResistanceHook.ts';
import { hitDamage, rollExtra } from '@/combat/stateEngine/damageLines.ts';

const hit = (): DamageContext => ({ sourceId: 'z', targetId: 'a', targetName: 'Aria', damageType: 'Slashing', sourceName: 'Blade', isMelee: true, ...hitDamage(10, 'Slashing', [{ damageType: 'Fire', roll: 9 }]) });
const resist = (damageType: string, mode: 'resistance' | 'immunity' | 'vulnerability' = 'resistance') => new DamageResistanceHook({ ownerId: 'a', source: 'innate:a', damageType, mode });
/** A whole-hit hook (a Reaction, a flat cut): how often it ran, and the amount it saw. */
class Whole extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  seen: number[] = [];
  readonly change: (n: number) => number;
  constructor(change: (n: number) => number, priority: number) { super({ ownerId: 'a', source: 'Whole', priority }); this.change = change; }
  matches() { return true; }
  apply(ctx: DamageContext) { this.seen.push(ctx.amount); ctx.amount = this.change(ctx.amount); }
}
const run = async (...hooks: Hook[]) => { const e = new StateEngine('t'); hooks.forEach(h => e.register(h)); return e.trigger('beforeDamage', hit()); };
const amounts = (ctx: DamageContext) => ctx.lines!.map(l => l.amount);

describe('a hit of several damage types', () => {
  it('is the sum of them, its own type first', async () => {
    const ctx = await run();
    expect(ctx).toMatchObject({ amount: 19, damageType: 'Slashing' });
    expect(amounts(ctx)).toEqual([10, 9]);
  });

  it('resists each type on its own', async () => {
    const ctx = await run(resist('Fire'));
    expect([ctx.amount, ...amounts(ctx)]).toEqual([14, 10, 4]);
    expect(ctx.damageType).toBe('Slashing');
    expect(ctx.resistances).toEqual([{ label: 'Innate (Fire resistance)', before: 9, after: 4 }]);
    expect((await run(resist('Slashing', 'immunity'))).amount).toBe(9);
    expect((await run(resist('Fire', 'vulnerability'))).amount).toBe(28);
    expect((await run(resist('All'))).amount).toBe(5 + 4);
    expect((await run(resist('Cold'))).amount).toBe(19);
  });

  it('meets a whole-hit hook once, on the total, its change shared between the types', async () => {
    const halve = new Whole(n => Math.floor(n / 2), 3);
    const ctx = await run(halve, resist('Fire'));
    expect(halve.seen).toEqual([19]);
    expect(ctx.amount).toBe(5 + 2); // 19 halved to 9 (5 slashing, 4 fire), then the fire resisted
    const gone = await run(new Whole(() => 0, 3));
    expect([gone.amount, ...amounts(gone)]).toEqual([0, 0, 0]);
    expect(amounts(await run(new Whole(n => n + 3, 10)))).toEqual([13, 9]);
  });

  it('one type has no lines, and a Critical Hit rolls every type twice', () => {
    expect(hitDamage(7, 'Fire', [])).toEqual({ amount: 7 });
    expect(rollExtra(undefined, true, false)).toEqual([]);
    const [fire] = rollExtra([{ damage: '2d1+3', damageType: 'Fire' }], true, false);
    expect(fire).toMatchObject({ damageType: 'Fire', formula: '2d1+3', roll: 7, critRolls: [2, 2] });
  });
});
