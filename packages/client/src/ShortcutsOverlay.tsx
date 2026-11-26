// Shortcuts and Info (Space I / the palette): the keyboard shortcuts on the left, and on the right how the game works —
// the 2024 SRD rules in groups, the Conditions and body-part combat (info/gameInfo.ts). The Info column's search box
// filters it by wording; a group with a match opens. The opening curtain shows the same columns (ShortcutsAndInfo).
import { useEffect, useState } from 'react';
import { Button } from './components/Button/Button.tsx';
import { Input } from './components/Input/Input.tsx';
import { GAME_INFO, SRD_ATTRIBUTION, type InfoEntry } from './info/gameInfo.ts';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The game has a world map (a campaign with continents) — its shortcut is listed. */
  worldMap: boolean;
}

const SHORTCUTS: { keys: string; description: string }[] = [
  { keys: 'Space Space',  description: 'Open Menu' },
  { keys: 'Space S',      description: 'Open character sheet' },
  { keys: 'Space Q',      description: 'Toggle quest log' },
  { keys: 'Space J',      description: 'Toggle adventure log' },
  { keys: 'Space N',      description: 'Toggle notes' },
  { keys: 'Space T',      description: 'Trade with someone in your group' },
  { keys: 'Space F',      description: 'Crafting' },
  { keys: 'Space D',      description: 'Toggle calendar' },
  { keys: 'Space G',      description: 'Toggle party groups' },
  { keys: 'Space C',      description: 'Toggle mini combat log' },
  { keys: 'Space M',      description: 'Toggle world map' },
  { keys: 'Space B',      description: 'Toggle jukebox' },
  { keys: 'Space I',      description: 'Toggle shortcuts and info' },
  { keys: 'Escape',       description: 'Close any overlay' },
];

const has = (q: string, ...texts: (string | undefined)[]) => texts.some(t => t?.toLowerCase().includes(q));

function Entry({ e }: { e: InfoEntry }) {
  return (
    <li className="info-entry">
      <span className="info-entry-name">{e.name}</span> {e.text}
      {e.here && <span className="info-entry-here"> Here: {e.here}</span>}
    </li>
  );
}

/** The two columns — shortcuts, and the searchable Info — on their own: the overlay below, and the opening curtain
 * (IntroCurtain.tsx) before the first session. */
export function ShortcutsAndInfo({ worldMap }: { worldMap: boolean }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const shortcuts = SHORTCUTS.filter(s => worldMap || s.keys !== 'Space M');
  const groups = GAME_INFO
    .map(g => ({ ...g, entries: !q || has(q, g.title) ? g.entries : g.entries.filter(e => has(q, e.name, e.text, e.here)) }))
    .filter(g => g.entries.length);

  return (
    <div className="shortcuts-columns">
      <ul className="shortcuts-list">
        {shortcuts.map(s => (
          <li key={s.keys} className="shortcuts-row">
            <kbd className="shortcuts-key">{s.keys}</kbd>
            <span className="shortcuts-desc">{s.description}</span>
          </li>
        ))}
      </ul>
      <div className="info-column">
        <Input label="Search" placeholder="Search the rules…" value={search} onChange={e => setSearch(e.target.value)} />
        {groups.map(g => (
          // Remounted when a search starts or clears, so a search opens every group with a match and clearing it folds them back.
          <details key={`${g.title}:${!!q}`} className="info-group" open={!!q}>
            <summary className="info-group-summary">{g.title}</summary>
            <ul className="info-entries">{g.entries.map(e => <Entry key={e.name} e={e} />)}</ul>
          </details>
        ))}
        {!groups.length && <p className="info-empty">Nothing matches “{search}”.</p>}
        <p className="info-attribution">{SRD_ATTRIBUTION}</p>
      </div>
    </div>
  );
}

export default function ShortcutsOverlay({ open, onClose, worldMap }: Props) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;

  return (
    <div className="journal-scrim">
      <div className="journal-panel shortcuts-panel">
        <div className="journal-header">
          <h2 className="journal-title">Shortcuts and Info</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <ShortcutsAndInfo worldMap={worldMap} />
      </div>
    </div>
  );
}
