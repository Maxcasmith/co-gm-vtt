import { Button } from './components/Button/Button.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The game has a world map (a campaign with continents) — its shortcut is listed. */
  worldMap: boolean;
}

const SHORTCUTS: { keys: string; description: string }[] = [
  { keys: 'Space Space',  description: 'Open command palette' },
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
  { keys: 'Escape',       description: 'Close any overlay' },
];

export default function ShortcutsOverlay({ open, onClose, worldMap }: Props) {
  if (!open) return null;

  return (
    <div className="sheet-scrim sheet-scrim--centered" onClick={onClose}>
      <div className="shortcuts-panel" onClick={e => e.stopPropagation()}>
        <div className="shortcuts-header">
          <span className="shortcuts-title">Keyboard Shortcuts</span>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <ul className="shortcuts-list">
          {SHORTCUTS.filter(s => worldMap || s.keys !== 'Space M').map(s => (
            <li key={s.keys} className="shortcuts-row">
              <kbd className="shortcuts-key">{s.keys}</kbd>
              <span className="shortcuts-desc">{s.description}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
