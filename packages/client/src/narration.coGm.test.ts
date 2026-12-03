// A co-GM game's Voices switch (gm:state) silences the game's own narration on every player's screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiWorkflow } from 'shared';
import { hasVoice, initNarration, narrate, setGameVoices } from './narration.ts';

const browserVoice = [{ id: 'a', name: 'a', type: 'audio', enabled: true, voices: [{ provider: 'browser' }], features: ['dmNarration'] }] as unknown as AiWorkflow[];

afterEach(() => { setGameVoices(true); vi.unstubAllGlobals(); });

describe('game voices', () => {
  it('speaks when the app has a voice and the game allows it', () => {
    initNarration(browserVoice, []);
    expect(hasVoice('dmNarration')).toBe(true);
  });

  it('is silent while the game has Voices off, and nothing is queued', async () => {
    const speak = vi.fn();
    vi.stubGlobal('speechSynthesis', { speak, cancel: vi.fn(), getVoices: () => [] });
    initNarration(browserVoice, []);
    setGameVoices(false);
    expect(hasVoice('dmNarration')).toBe(false);
    await narrate('The door creaks open.', 'dmNarration');
    expect(speak).not.toHaveBeenCalled();
  });

  it('speaks again once the game turns Voices back on', () => {
    initNarration(browserVoice, []);
    setGameVoices(false);
    setGameVoices(true);
    expect(hasVoice('dmNarration')).toBe(true);
  });
});
