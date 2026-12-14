// The bot talks to the game's API with its key alone (api discord/routes.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gameApi } from './api.ts';

const calls: { url: string; method: string; key: string | null; body?: unknown }[] = [];
const respond = vi.fn((_url: string): Response => new Response(JSON.stringify({ ok: true })));
vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
  calls.push({ url, method: init.method ?? 'GET', key: new Headers(init.headers).get('x-bot-key'), ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
  return respond(url);
}));
afterEach(() => { calls.length = 0; respond.mockClear(); });

const api = gameApi({ api: 'http://h:3001', gameId: 'my game', botKey: 'k1' });

describe('the game API', () => {
  it('sends the key to the game\'s own routes', async () => {
    await api.roster();
    expect(calls[0]).toEqual({ url: 'http://h:3001/api/campaigns/my%20game/discord/roster', method: 'GET', key: 'k1' });
  });

  it('saves the mapping, then starts a recording, sends a part and END', async () => {
    await api.saveMapping({ speakers: { u1: 'gm' } });
    await api.startVoice('s-1');
    await api.sendPart('s-1', 2, [{ who: 'Aria', text: 'hi', at: 1 }]);
    await api.endVoice('s-1', 2);
    expect(calls.map(c => [c.method, c.url.split('/discord/')[1], c.body])).toEqual([
      ['PUT', 'mapping', { speakers: { u1: 'gm' } }],
      ['POST', 'voice/s-1/start', {}],
      ['POST', 'voice/s-1/part/2', { lines: [{ who: 'Aria', text: 'hi', at: 1 }] }],
      ['POST', 'voice/s-1/end', { parts: 2 }],
    ]);
  });

  it('throws what the API said on a refusal', async () => {
    respond.mockReturnValueOnce(new Response(JSON.stringify({ error: 'Unknown bot key' }), { status: 401 }));
    await expect(api.session()).rejects.toThrow('Unknown bot key');
  });
});
