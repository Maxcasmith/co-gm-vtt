import type { ReactNode } from 'react';

interface Props {
  name: string;
  blurb?: string;
  perks: string[];
  image?: string;
  /** Cut-out figure (transparent PNG) — shows over a parchment sheet instead of full panel art. */
  figure?: string;
  examples?: { title: string; characters: string[] };
  /** A button (or buttons) under the text — the class's "View progression". */
  action?: ReactNode;
}

const variant = (image?: string, figure?: string) =>
  figure ? 'tile-detail-panel tile-detail-panel--figure'
    : image ? 'tile-detail-panel tile-detail-panel--art'
    : 'tile-detail-panel';

export default function TileDetailPanel({ name, blurb, perks, image, figure, examples, action }: Props) {
  return (
    <div className={variant(image, figure)}>
      {figure ? <img className="tile-detail-figure" src={figure} alt="" />
        : image && <img className="tile-detail-art" src={image} alt="" />}
      <div className="tile-detail-body">
        <h3 className="tile-detail-title">{name}</h3>
        {blurb && <p className="tile-detail-blurb">{blurb}</p>}
        {perks.length > 0 && (
          <ul className="tile-detail-perks">
            {perks.map(perk => <li key={perk}>{perk}</li>)}
          </ul>
        )}
        {action && <div className="tile-detail-action">{action}</div>}
        {examples && (
          <section className="tile-detail-examples">
            <h3 className="tile-detail-title">{examples.title}</h3>
            <ul className="tile-detail-perks">
              {examples.characters.map(character => <li key={character}>{character}</li>)}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
