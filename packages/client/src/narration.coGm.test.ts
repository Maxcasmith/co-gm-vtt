// A co-GM game's Voices section and its areas (gm:state) silence the game's own narration on every player's screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_GROUPS_OFF, type AiArea, type AiWorkflow, type GmState } from 'shared';
import { hasVoice, initNarration, narrate, setGameVoices } from './narration.ts';

const browserVoice = [{ id: 'a', name: 'a', type: 'audio', enabled: true, voices: [{ provider: 'browser' }], features: ['dmNarration', 'combatVoice'] }] as unknown as AiWorkflow[];

const gm = (voices: boolean, aiOff: AiArea[] = [], vdmTagged = false): GmState => ({ ai: { ...AI_GROUPS_OFF, voices }, aiOff, vdmTagged });

afterEach(() => { setGameVoices(null); vi.unstubAllGlobals(); });

describe('game voices', () => {
  it('speaks when the app has a voice and the game allows it', () => {
    initNarration(browserVoice, []);
    expect(hasVoice('dmNarration')).toBe(true);
  });

  it('is silent while the game has Voices off, and nothing is queued', async () => {
    const speak = vi.fn();
    vi.stubGlobal('speechSynthesis', { speak, cancel: vi.fn(), getVoices: () => [] });
    initNarration(browserVoice, []);
    setGameVoices(gm(false));
    expect(hasVoice('dmNarration')).toBe(false);
    await narrate('The door creaks open.', 'dmNarration');
    expect(speak).not.toHaveBeenCalled();
  });

  it('speaks again once the game turns Voices back on', () => {
    initNarration(browserVoice, []);
    setGameVoices(gm(false));
    setGameVoices(gm(true));
    expect(hasVoice('dmNarration')).toBe(true);
  });

  it('silences one voice and leaves its neighbour, until the VDM is tagged in', () => {
    initNarration(browserVoice, []);
    setGameVoices(gm(true, ['combatVoices']));
    expect([hasVoice('dmNarration'), hasVoice('combatVoice')]).toEqual([true, false]);
    setGameVoices(gm(false, ['combatVoices'], true));
    expect([hasVoice('dmNarration'), hasVoice('combatVoice')]).toEqual([true, true]);
  });
});
