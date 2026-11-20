import type { PlayerTownMap } from 'shared';
import { segmentDistance } from 'shared';
import { Button } from '../components/Button/Button.tsx';

/** Ways whose end touches this one's line, or this one's end theirs, within this many metres, meet it. */
const MEETS_M = 6;

interface Props {
  town: PlayerTownMap;
  /** A `town.ways` index. */
  way: number;
  /** A known place on the street, picked from the list. */
  onSelect: (slug: string) => void;
}

/** What a clicked street name opens in the town map's panel: what kind of way it is, how many houses, the places the
 * party knows on it by number, and the streets it meets. All from the town map itself — the same facts the DM gets. */
export default function StreetInfo({ town, way, onSelect }: Props) {
  const w = town.ways?.[way];
  if (!w) return null;
  const houses = town.buildings.filter(b => b.way === way);
  const known = houses.filter(b => b.place && town.names[b.place]).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  const touches = (path: typeof w.path, p: (typeof w.path)[number]) => path.some((q, k) => k > 0 && segmentDistance(p, path[k - 1]!, q) < MEETS_M);
  const meets = (town.ways ?? [])
    .filter((o, i) => i !== way && (touches(w.path, o.path[0]!) || touches(w.path, o.path.at(-1)!) || touches(o.path, w.path[0]!) || touches(o.path, w.path.at(-1)!)))
    .map(o => o.name);
  return (
    <>
      <p className="place-panel-kind">{w.major ? 'Main street' : 'Lane'} · {houses.length} {houses.length === 1 ? 'house' : 'houses'}</p>
      {known.length > 0 && (
        <section>
          <h3 className="place-panel-heading">Places the party knows here</h3>
          <ul className="place-panel-list">
            {known.map(b => (
              <li key={b.place}>
                <Button variant="ghost" color="secondary" size="sm" onClick={() => onSelect(b.place!)}>{b.no} — {town.names[b.place!]}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {meets.length > 0 && (
        <section>
          <h3 className="place-panel-heading">Meets</h3>
          <p className="place-panel-text">{meets.join(', ')}</p>
        </section>
      )}
    </>
  );
}
