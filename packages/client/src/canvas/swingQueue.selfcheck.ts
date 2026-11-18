import assert from 'node:assert';
import { GRAPPLE_DUR, SWING_DUR } from './constants.ts';
import { grappleBusyUntil, grapplePose, lungeCells, swingBusyUntil } from './drawSwing.ts';
import type { SwingEffect } from './types.ts';

// A token in no swing is free now; one in a swing, as attacker or target, is busy until it ends.
const swing = (fromKey: string, toKey: string, startTime: number): SwingEffect => ({ kind: 'slashing', fromKey, toKey, startTime, melee: true });
const swings = [swing('goblin', 'Ava', 1000), swing('goblin', 'Ava', 1000 + SWING_DUR)];
assert.strictEqual(swingBusyUntil(swings, 'orc'), 0, 'uninvolved token is free');
assert.strictEqual(swingBusyUntil(swings, 'Ava'), 1000 + 2 * SWING_DUR, 'target busy until the last queued swing on it ends');
assert.strictEqual(swingBusyUntil(swings, 'goblin'), 1000 + 2 * SWING_DUR, 'attacker busy the same');

// A queued swing (start still ahead) leaves the token in place, never pulled backwards.
assert.strictEqual(lungeCells(Date.now() + 500), 0, 'queued lunge is 0');
assert.ok(Math.abs(lungeCells(Date.now() - SWING_DUR / 2) - 0.3) < 0.05, 'mid-swing lunge near its 0.3-cell peak');

// A grapple: reaches 0.6 in, then settles at grappler 0.3 / held 0.3 and holds there.
const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
const half = grapplePose(Date.now() - GRAPPLE_DUR / 2);
assert.ok(near(half.grappler, 0.6) && near(half.held, 0), 'mid-grab: grappler fully in, held not yet pulled');
const held = grapplePose(Date.now() - 10 * GRAPPLE_DUR);
assert.ok(near(held.grappler, 0.3) && near(held.held, 0.3), 'pose holds at 0.3 / 0.3');
assert.deepStrictEqual(grapplePose(Date.now() + 500), { grappler: 0, held: 0 }, 'queued grab has not moved yet');
// Released: eases back from the held pose, partway at half time, home once GRAPPLE_DUR has passed.
const easing = grapplePose(Date.now() - 10 * GRAPPLE_DUR, Date.now() - GRAPPLE_DUR / 2);
assert.ok(easing.held > 0.05 && easing.held < 0.3 && near(easing.grappler, easing.held), 'mid-release: both partway home');
const home = grapplePose(Date.now() - 10 * GRAPPLE_DUR, Date.now() - GRAPPLE_DUR);
assert.ok(near(home.grappler, 0) && near(home.held, 0), 'released pose is back in its cells');
const grapples = [{ grapplerKey: 'Ava', heldKey: 'goblin', startTime: 5000 }];
assert.strictEqual(grappleBusyUntil(grapples, 'goblin'), 5000 + GRAPPLE_DUR, 'held token busy until the grab ends');
assert.strictEqual(grappleBusyUntil(grapples, 'orc'), 0, 'uninvolved token is free');

console.log('swingQueue selfcheck ok');
