import { describe, expect, it } from 'vitest';
import { AI_AREAS, AI_AREA_NAMES, AI_AREA_OF, AI_GROUPS, AI_GROUPS_OFF, AUDIO_FEATURES, IMAGE_FEATURES, aiAllowed, isAiArea, type AiArea, type AiFeature, type AiGroup, type WorldMeta } from 'shared';

const features = Object.keys(AI_AREA_OF) as AiFeature[];
const areas = AI_GROUPS.flatMap((g): readonly AiArea[] => AI_AREAS[g]);
const groupOf = (f: AiFeature): AiGroup => AI_GROUPS.find(g => (AI_AREAS[g] as readonly AiArea[]).includes(AI_AREA_OF[f]))!;
const coGm = (ai: Partial<Record<(typeof AI_GROUPS)[number], boolean>>, vdmTagged = false): Pick<WorldMeta, 'mode' | 'gm'> =>
  ({ mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...ai }, vdmTagged } });

describe('AI groups', () => {
  it('maps every feature to a real group', () => {
    for (const f of features) expect(AI_GROUPS).toContain(groupOf(f));
  });
  it('gives every group at least one feature', () => {
    for (const g of AI_GROUPS) expect(features.some(f => groupOf(f) === g)).toBe(true);
  });
  it('covers every audio and image feature', () => {
    for (const f of AUDIO_FEATURES) expect(groupOf(f)).toBe('voices');
    for (const f of IMAGE_FEATURES) expect(groupOf(f)).toBe('images');
  });
  it('starts a new co-GM game with every switch off', () => {
    expect(Object.keys(AI_GROUPS_OFF).sort()).toEqual([...AI_GROUPS].sort());
    expect(Object.values(AI_GROUPS_OFF).every(v => v === false)).toBe(true);
  });
});

describe('AI areas', () => {
  it('puts each area in one section, with a name of its own', () => {
    expect(new Set(areas).size).toBe(areas.length);
    expect(Object.keys(AI_AREA_NAMES).sort()).toEqual([...areas].sort());
    expect(new Set(Object.values(AI_AREA_NAMES)).size).toBe(areas.length);
  });
  it('knows an area from anything else', () => {
    expect(isAiArea('npcs')).toBe(true);
    for (const no of ['narration', 'toString', '', undefined, 3]) expect(isAiArea(no)).toBe(false);
  });
});

describe('aiAllowed, area by area', () => {
  const on = Object.fromEntries(AI_GROUPS.map(g => [g, true]));
  const without = (off: AiArea, vdmTagged = false): Pick<WorldMeta, 'mode' | 'gm'> => ({ mode: 'co-gm', gm: { ...coGm(on, vdmTagged).gm!, aiOff: [off] } });
  it.each(areas)('%s off stops only its own', area => {
    for (const other of areas) expect(aiAllowed(without(area), 'worldGeneration', other)).toBe(other !== area);
    for (const f of features) expect(aiAllowed(without(area), f)).toBe(AI_AREA_OF[f] !== area);
  });
  it('an area left on does nothing while its section is off', () => {
    expect(aiAllowed(coGm({}), 'worldGeneration', 'npcs')).toBe(false);
  });
  it('a game from before areas has every one on', () => {
    for (const area of areas) expect(aiAllowed(coGm(on), 'worldGeneration', area)).toBe(true);
  });
  it('the VDM tagged in runs the areas switched off too', () => {
    for (const area of areas) expect(aiAllowed(without(area, true), 'worldGeneration', area)).toBe(true);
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
    for (const f of features) expect(aiAllowed(meta, f)).toBe(groupOf(f) === group);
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
