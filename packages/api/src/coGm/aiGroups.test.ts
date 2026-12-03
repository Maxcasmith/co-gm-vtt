import { describe, expect, it } from 'vitest';
import { AI_GROUPS, AI_GROUPS_OFF, AI_GROUP_OF, AUDIO_FEATURES, IMAGE_FEATURES, aiAllowed, type AiFeature, type WorldMeta } from 'shared';

const features = Object.keys(AI_GROUP_OF) as AiFeature[];
const coGm = (ai: Partial<Record<(typeof AI_GROUPS)[number], boolean>>, vdmTagged = false): Pick<WorldMeta, 'mode' | 'gm'> =>
  ({ mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...ai }, vdmTagged } });

describe('AI groups', () => {
  it('maps every feature to a real group', () => {
    for (const f of features) expect(AI_GROUPS).toContain(AI_GROUP_OF[f]);
  });
  it('gives every group at least one feature', () => {
    for (const g of AI_GROUPS) expect(features.some(f => AI_GROUP_OF[f] === g)).toBe(true);
  });
  it('covers every audio and image feature', () => {
    for (const f of AUDIO_FEATURES) expect(AI_GROUP_OF[f]).toBe('voices');
    for (const f of IMAGE_FEATURES) expect(AI_GROUP_OF[f]).toBe('images');
  });
  it('starts a new co-GM game with every switch off', () => {
    expect(Object.keys(AI_GROUPS_OFF).sort()).toEqual([...AI_GROUPS].sort());
    expect(Object.values(AI_GROUPS_OFF).every(v => v === false)).toBe(true);
  });
});

describe('aiAllowed', () => {
  it('allows everything in a full-AI game (no mode, or no meta)', () => {
    for (const f of features) {
      expect(aiAllowed({}, f)).toBe(true);
      expect(aiAllowed(null, f)).toBe(true);
      expect(aiAllowed(undefined, f)).toBe(true);
    }
  });
  it('allows nothing in a co-GM game with every switch off', () => {
    for (const f of features) expect(aiAllowed(coGm({}), f)).toBe(false);
  });
  it('fails closed for a co-GM game missing its settings', () => {
    expect(aiAllowed({ mode: 'co-gm' }, 'dmChatResponse')).toBe(false);
  });
  it.each(AI_GROUPS)('allows only the %s group when only it is on', group => {
    const meta = coGm({ [group]: true });
    for (const f of features) expect(aiAllowed(meta, f)).toBe(AI_GROUP_OF[f] === group);
  });
  it('allows everything while the VDM is tagged in, whatever the switches say', () => {
    for (const f of features) expect(aiAllowed(coGm({}, true), f)).toBe(true);
  });
  it('goes back to the switches once the VDM tags out', () => {
    const meta = coGm({ voices: true }, true);
    const out = { ...meta, gm: { ...meta.gm!, vdmTagged: false } };
    expect(aiAllowed(out, 'dmNarration')).toBe(true);
    expect(aiAllowed(out, 'dmChatResponse')).toBe(false);
  });
});
