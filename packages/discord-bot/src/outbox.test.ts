// What the bot sends during a recording goes in order, END last; an unreachable game is tried again, a refusal is not.
import { describe, expect, it } from 'vitest';
import { outbox } from './outbox.ts';

const noWait = async () => {};

describe('the outbox', () => {
  it('sends jobs in the order queued, even when an early one is slow', async () => {
    const box = outbox({ wait: noWait });
    const order: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>(r => { release = r; });
    const first = box.send('part 1', async () => { await slow; order.push('part 1'); });
    const end = box.send('END', async () => { order.push('END'); });
    release();
    await Promise.all([first, end]);
    expect(order).toEqual(['part 1', 'END']);
  });

  it('tries again until the game answers', async () => {
    let n = 0;
    const box = outbox({ tries: 5, wait: noWait });
    await expect(box.send('part 1', async () => { if (++n < 3) throw new TypeError('fetch failed'); })).resolves.toBe('sent');
    expect(n).toBe(3);
  });

  it('gives up after the last try, and carries on with the next job', async () => {
    const box = outbox({ tries: 2, wait: noWait });
    const down = box.send('part 1', async () => { throw new TypeError('fetch failed'); });
    const next = box.send('part 2', async () => {});
    expect(await down).toBe('failed');
    expect(await next).toBe('sent');
  });

  it("doesn't retry what the game refused", async () => {
    let n = 0;
    const box = outbox({ tries: 5, wait: noWait });
    await expect(box.send('END', async () => { n++; throw new Error('Parts not in yet: 2'); })).resolves.toBe('refused');
    expect(n).toBe(1);
  });
});
