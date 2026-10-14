interface Props {
  name: string;
  blurb?: string;
  perks: string[];
  image?: string;
}

export default function TileDetailPanel({ name, blurb, perks, image }: Props) {
  return (
    <div className={image ? 'tile-detail-panel tile-detail-panel--art' : 'tile-detail-panel'}>
      {image && <img className="tile-detail-art" src={image} alt="" />}
      <div className="tile-detail-body">
        <p className="tile-detail-title">{name}</p>
        {blurb && <p className="tile-detail-blurb">{blurb}</p>}
        {perks.length > 0 && (
          <ul className="tile-detail-perks">
            {perks.map(perk => <li key={perk}>{perk}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
