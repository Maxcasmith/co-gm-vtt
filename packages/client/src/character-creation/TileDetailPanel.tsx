interface Props {
  name: string;
  blurb?: string;
  perks: string[];
  image?: string;
  /** Cut-out figure (transparent PNG) — shows over a parchment sheet instead of full panel art. */
  figure?: string;
  /** Well-known examples, "Name - Source", listed under a "Popular <name>s" heading. */
  popular?: string[];
}

const variant = (image?: string, figure?: string) =>
  figure ? 'tile-detail-panel tile-detail-panel--figure'
    : image ? 'tile-detail-panel tile-detail-panel--art'
    : 'tile-detail-panel';

export default function TileDetailPanel({ name, blurb, perks, image, figure, popular = [] }: Props) {
  return (
    <div className={variant(image, figure)}>
      {figure ? <img className="tile-detail-figure" src={figure} alt="" />
        : image && <img className="tile-detail-art" src={image} alt="" />}
      <div className="tile-detail-body">
        <p className="tile-detail-title">{name}</p>
        {blurb && <p className="tile-detail-blurb">{blurb}</p>}
        {perks.length > 0 && (
          <ul className="tile-detail-perks">
            {perks.map(perk => <li key={perk}>{perk}</li>)}
          </ul>
        )}
        {popular.length > 0 && (
          <>
            <p className="tile-detail-popular-title">Popular {name}s</p>
            <ul className="tile-detail-popular">
              {popular.map(p => <li key={p}>{p}</li>)}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
