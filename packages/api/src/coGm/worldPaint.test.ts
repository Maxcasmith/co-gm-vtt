// The GM's world map (docs/CO-GM.md, chunk 4a): painted hexes beat the land, a blank map is sea wherever it isn't
// painted, and the temperature range sets how warm the land is — with no range, exactly today's numbers.
import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIMATE, randomCalendarStart, createTerrain, heatAt, landmassOf, skyAt, hexKey, SNOW_HEAT, type Hex } from 'shared';

const SEED = 'paint-check';
const hex = (q: number, r: number): Hex => ({ q, r });

describe('painted hexes', () => {
  it('beat the seeded land, and a road still runs over them', () => {
    const plain = createTerrain({ seed: SEED, anchors: [], roads: [] });
    const h = hex(3, 4);
    const other = plain(h) === 'bog' ? 'desert' : 'bog';
    const painted = createTerrain({ seed: SEED, anchors: [], roads: [hexKey(hex(5, 5))], painted: { [hexKey(h)]: other, [hexKey(hex(5, 5))]: 'forest' } });
    expect(painted(h)).toBe(other);
    expect(painted(hex(5, 5))).toBe('road');
    expect(painted(hex(9, 9))).toBe(plain(hex(9, 9)));
  });

  it('leave a blank map sea everywhere else, with a place on painted land standing on it', () => {
    const t = createTerrain({ seed: SEED, anchors: [{ hex: hex(1, 1) }], roads: [], blank: true, painted: { [hexKey(hex(0, 0))]: 'hills', [hexKey(hex(1, 1))]: 'forest' } });
    expect(t(hex(0, 0))).toBe('hills');
    expect(t(hex(1, 1))).toBe('forest');
    expect(t(hex(4, 7))).toBe('water');
    expect(t(hex(-20, 3))).toBe('water');
  });
});

describe('the temperature range', () => {
  const world = { name: 'W', overview: '', currentState: '', hooks: [] } as never;
  const seeded = { seed: SEED, world };

  it('changes nothing when unset or left at the default', () => {
    const h = hex(2, 2);
    const raw = landmassOf(SEED).sample(h).heat;
    expect(heatAt(seeded, h)).toBe(raw);
    expect(heatAt({ ...seeded, climate: DEFAULT_CLIMATE }, h)).toBeCloseTo(raw, 10);
  });

  it('warms or chills the whole land, and the sky follows', () => {
    const h = hex(2, 2);
    const cold = heatAt({ ...seeded, climate: { coldC: -30, hotC: 0 } }, h)!;
    const hot = heatAt({ ...seeded, climate: { coldC: 20, hotC: 40 } }, h)!;
    expect(cold).toBeLessThan(heatAt(seeded, h)!);
    expect(hot).toBeGreaterThan(heatAt(seeded, h)!);
    const cal = randomCalendarStart(() => 0.5);
    expect(skyAt(SEED, cal, 43200, hot).tempC).toBeGreaterThan(skyAt(SEED, cal, 43200, cold).tempC);
  });

  it('runs cold in the north to warm in the south on a blank map, and snow lies where it is cold', () => {
    const painted = { [hexKey(hex(0, 0))]: 'plains', [hexKey(hex(0, 10))]: 'plains', [hexKey(hex(0, 20))]: 'plains' } as const;
    const blank = { seed: SEED, blank: true as const, painted, climate: { coldC: -20, hotC: 30 } };
    const north = heatAt(blank, hex(0, 0))!, south = heatAt(blank, hex(0, 20))!;
    expect(north).toBeLessThan(heatAt(blank, hex(0, 10))!);
    expect(south).toBeGreaterThan(heatAt(blank, hex(0, 10))!);
    const t = createTerrain({ seed: SEED, anchors: [], roads: [], ...blank });
    expect(north).toBeLessThan(SNOW_HEAT);
    expect(t.snowy(hex(0, 0))).toBe(true);
    expect(t.snowy(hex(0, 20))).toBe(false);
    expect(t.snowy(hex(5, 5))).toBe(false); // sea
    expect(heatAt({ seed: SEED, blank: true as const }, hex(0, 0))).toBeUndefined();
  });
});
