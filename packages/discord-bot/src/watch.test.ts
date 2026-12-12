// The bot follows the game's own Start/End Session (docs/CO-GM.md "Discord bot"): it asks the game every few seconds.
import { describe, expect, it } from 'vitest';
import { sessionWatcher } from './watch.ts';

describe('following the session', () => {
  it('says when one starts and when it ends, once each', async () => {
    const answers = [{ active: false }, { active: true, sessionId: 's-1' }, { active: true, sessionId: 's-1' }, { active: false }];
    const seen: string[] = [];
    const tick = sessionWatcher({ session: async () => answers.shift()! }, { start: async id => { seen.push(`start ${id}`); }, end: async id => { seen.push(`end ${id}`); } });
    for (let i = 0; i < 4; i++) await tick();
    expect(seen).toEqual(['start s-1', 'end s-1']);
  });

  it('ends one session and starts the next when the id changes between asks', async () => {
    const answers = [{ active: true, sessionId: 's-1' }, { active: true, sessionId: 's-2' }];
    const seen: string[] = [];
    const tick = sessionWatcher({ session: async () => answers.shift()! }, { start: async id => { seen.push(`start ${id}`); }, end: async id => { seen.push(`end ${id}`); } });
    await tick(); await tick();
    expect(seen).toEqual(['start s-1', 'end s-1', 'start s-2']);
  });

  it('keeps going when the game is unreachable for a moment', async () => {
    const seen: string[] = [];
    let n = 0;
    const tick = sessionWatcher({ session: async () => { if (n++ === 0) throw new Error('ECONNREFUSED'); return { active: true, sessionId: 's-1' }; } },
      { start: async id => { seen.push(`start ${id}`); }, end: async () => {} });
    await tick(); await tick();
    expect(seen).toEqual(['start s-1']);
  });
});
