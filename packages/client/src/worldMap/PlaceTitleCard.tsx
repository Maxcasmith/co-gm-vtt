import { useEffect, useRef, useState } from 'react';
import type { GroupColor, PlayerWorldMap } from 'shared';
import { PERMANENT_GROUP_TRACKS, hexEquals, trackTown } from 'shared';

type Card = { slug: string; name: string; region?: string | undefined };

const cardFor = (map: PlayerWorldMap, slug: string): Card | null => {
  const place = map.locations[slug];
  return place ? { slug, name: place.name, region: place.parent ? map.locations[place.parent]?.name : undefined } : null;
};

/** Big centred title when the party walks into a settlement for the first time. The starting town
 * was visited at generation, so `intro` (the cold-open storyboard just ended) shows it instead. */
export default function PlaceTitleCard({ map, myTrack, intro }: { map: PlayerWorldMap | null; myTrack: GroupColor | undefined; intro: boolean }) {
  const seen = useRef<Set<string> | null>(null);
  const [card, setCard] = useState<Card | null>(null);

  useEffect(() => {
    if (!intro || !map) return;
    const town = trackTown(map, myTrack ?? PERMANENT_GROUP_TRACKS[0]!);
    if (town) setCard(cardFor(map, town));
  }, [intro]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the storyboard ends

  useEffect(() => {
    if (!map) return;
    const visited = Object.entries(map.locations).filter(([, l]) => l.kind === 'settlement' && l.visitedAt !== undefined);
    const before = seen.current;
    seen.current = new Set(visited.map(([s]) => s));
    if (!before) return; // first load: everything visited so far is old news
    const here = myTrack ? map.groupHexes[myTrack] : undefined;
    const fresh = visited.find(([s, l]) => !before.has(s) && (!here || hexEquals(l.hex, here)));
    if (!fresh) return;
    setCard(cardFor(map, fresh[0]));
  }, [map, myTrack]);

  if (!card) return null;
  return (
    <div key={card.slug} className="place-title-card" onAnimationEnd={() => setCard(null)}>
      <div className="place-title-card-name">{card.name}</div>
      {card.region && <div className="place-title-card-region">{card.region}</div>}
    </div>
  );
}
