import type { GmWorldListing } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  people: GmWorldListing[];
  /** The folder picked in the folder tree, whose people these are; null shows everyone. */
  folder: string | null;
  /** Back to everyone. */
  onAll: () => void;
  /** The one open in the sidebar's form. */
  open: string | null;
  onOpen: (slug: string) => void;
  onDelete: (slug: string) => void;
}

/** Faction name for the people in none. */
const NONE = 'Independent';

/** The NPCs tab's main area (docs/CO-GM.md, NPCs): every person in the game, a card each (face, name, role), grouped
 * by faction. A card opens them in the sidebar's form. */
export default function GmNpcs({ people, folder, onAll, open, onOpen, onDelete }: Props) {
  const groups = new Map<string, GmWorldListing[]>();
  for (const p of people) {
    const f = p.faction?.trim() || NONE;
    groups.set(f, [...groups.get(f) ?? [], p]);
  }
  // Factions by name, the independents last.
  const order = [...groups.keys()].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b)));
  return (
    <section className="gm-npcs" aria-label="NPCs">
      {folder !== null && (
        <div className="gm-row">
          <h2 className="gm-panel-title">{`In ${folder}`}</h2>
          <Button size="sm" variant="ghost" onClick={onAll}>Show Everyone</Button>
        </div>
      )}
      {!people.length && <p className="gm-hint">{folder !== null ? 'No one in this folder.' : 'No one yet. Start with New Person.'}</p>}
      {order.map(f => (
        <section key={f} className="gm-npc-group" aria-label={f}>
          <h3 className="gm-panel-title">{f}</h3>
          <ul className="gm-npc-grid">
            {groups.get(f)!.map(p => (
              <li key={p.slug}>
                <button type="button" className="gm-npc-card" aria-pressed={open === p.slug} onClick={() => onOpen(p.slug)}>
                  {p.portrait ? <img className="gm-npc-face" src={p.portrait} alt="" /> : <span className="gm-npc-face" aria-hidden="true" />}
                  <span className="gm-npc-name">{p.name}</span>
                  {p.role && <span className="gm-npc-role">{p.role}</span>}
                </button>
                <button type="button" className="gm-npc-delete" aria-label={`Delete ${p.name}`} onClick={() => onDelete(p.slug)}>✕</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
