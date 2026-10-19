import type { ReactNode } from 'react';
import { SCORE_FIELDS, characterClasses, type Character } from 'shared';

const API = `http://${window.location.hostname}:3001`;

/** One character cut into a stone — portrait, name, lineage, the page's own lines (`children`, if any), then their scores.
 * The Memorial's fallen and the Hall of Fame's heroes share it; each page styles the stone its own way. */
export default function CharacterStone({ character: c, children }: { character: Character; children?: ReactNode }) {
  return (
    <li className="memorial-stone">
      <div className="memorial-niche">
        {c.portraitPath
          ? <img src={`${API}/api/campaigns/${c.campaignId}/party/${c.id}/portrait`} alt="" />
          : <span className="memorial-initial" aria-hidden="true">{c.name[0]?.toUpperCase()}</span>}
      </div>
      <h2 className="memorial-name">{c.name}</h2>
      <p className="memorial-lineage">{c.species}</p>
      {characterClasses(c).map(cl => (
        <p key={cl.class} className="memorial-lineage">Level {cl.level} {cl.class}</p>
      ))}

      {children && <div className="memorial-epitaph">{children}</div>}

      <dl className="memorial-tallies">
        {SCORE_FIELDS.map(({ field, label }) => (
          <div key={field}>
            <dt>{label}</dt>
            <dd>{c[field] ?? 0}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
