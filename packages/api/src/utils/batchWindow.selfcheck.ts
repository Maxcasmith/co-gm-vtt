// Run with `tsx src/utils/batchWindow.selfcheck.ts` from packages/api.
import assert from 'node:assert/strict';
import { batchWindow, type PendingBatch } from './batchWindow.ts';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const concat = (a: string[], b: string[]) => [...a, ...b];

// Two calls inside the window → one fire with both values.
{
  const pending = new Map<string, PendingBatch<string[]>>();
  const fired: string[][] = [];
  batchWindow(pending, 'k', 40, 120, ['Gabriel'], concat, v => fired.push(v));
  await sleep(15);
  batchWindow(pending, 'k', 40, 120, ['Bjorn'], concat, v => fired.push(v));
  await sleep(80);
  assert.deepEqual(fired, [['Gabriel', 'Bjorn']]);
  assert.equal(pending.size, 0);
}

// A steady stream (each call inside the window) still fires by the cap.
{
  const pending = new Map<string, PendingBatch<string[]>>();
  const fired: string[][] = [];
  const start = Date.now();
  let firedAt = 0;
  for (let i = 0; i < 8; i++) {
    batchWindow(pending, 'k', 40, 100, [String(i)], concat, v => { fired.push(v); firedAt = Date.now() - start; });
    await sleep(20);
  }
  await sleep(60);
  assert.ok(fired.length >= 2, `expected the cap to force an early fire, got ${fired.length} fire(s)`);
  assert.ok(firedAt > 0 && fired[0]!.length < 8, 'first batch should have fired before the stream ended');
}

// Different keys fire independently.
{
  const pending = new Map<string, PendingBatch<string[]>>();
  const fired: string[][] = [];
  batchWindow(pending, 'red', 30, 90, ['Aria'], concat, v => fired.push(v));
  batchWindow(pending, 'blue', 30, 90, ['Bjorn'], concat, v => fired.push(v));
  await sleep(60);
  assert.equal(fired.length, 2);
}

// windowMs 0 → immediate, nothing pending.
{
  const pending = new Map<string, PendingBatch<string[]>>();
  const fired: string[][] = [];
  batchWindow(pending, 'k', 0, 0, ['now'], concat, v => fired.push(v));
  assert.deepEqual(fired, [['now']]);
  assert.equal(pending.size, 0);
}

console.log('batchWindow selfcheck OK');
