// The four modelled heroes the budget selfchecks are judged against (a typical fighter / rogue / cleric / wizard, magic
// items by tier) — bossBudget.selfcheck.ts and encounterBudget.selfcheck.ts. Test fixture only.
import type { PartyMeasure } from 'shared';

const lerp = (pts: [number, number][], x: number) => {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i]!, [x1, y1] = pts[i + 1]!;
    if (x >= x0 && x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return pts.at(-1)![1];
};
export function modelled(L: number, size = 4): PartyMeasure {
  const heroHp = 10 + 6.5 * (L - 1);
  const magic = +(L >= 5) + +(L >= 11) + +(L >= 17);
  return {
    size, hp: size * heroHp, heroHp,
    ac: 15 + +(L >= 5) + +(L >= 10) + +(L >= 15) + +(L >= 17),
    hit: 2 + Math.floor((L - 1) / 4) + (L < 4 ? 3 : L < 8 ? 4 : 5) + magic + +(L >= 11),
    save: 2 + Math.floor(L / 4) + magic,
    dpr: size * lerp([[1, 8], [5, 20], [11, 38], [17, 60], [20, 75]], L),
    damageTypes: { Slashing: 1 },
  };
}
