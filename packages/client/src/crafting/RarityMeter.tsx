import { POINT_CAP, RARITIES, RARITY_POINTS, rarityOf } from 'shared';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

const slug = (r: string) => r.toLowerCase().replace(/\s+/g, '-');

/** A design's points filling the rarity bands up to the cap, and the rarity they land in — the players' builder
 * (PointsPanel) and the GM's (coGm/GmItemPanel). `over` names a total past the cap. */
export function RarityMeter({ points, over = 'Over the cap' }: { points: number; over?: string }) {
  const rarity = rarityOf(points);
  return (
    <>
      <div className={`mib-rarity mib-rarity--${rarity ? slug(rarity) : 'over'}`}>
        <span className="mib-rarity-name">{rarity ?? over}</span>
        <span className="mib-rarity-pts">{points} / {POINT_CAP}</span>
      </div>
      <div className="mib-bands" aria-hidden="true">
        {RARITIES.map((r, i) => {
          const lo = i ? RARITY_POINTS[RARITIES[i - 1]!] : 0;
          const span = RARITY_POINTS[r] - lo;
          return (
            <Tooltip as="div" text={`${r}: up to ${RARITY_POINTS[r]} points`} key={r} className={`mib-band mib-band--${slug(r)}`}>
              <progress className="mib-band-fill" value={Math.max(0, Math.min(span, points - lo))} max={span} />
              <span className="mib-band-label">{r}</span>
            </Tooltip>
          );
        })}
      </div>
    </>
  );
}
