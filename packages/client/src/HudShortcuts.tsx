// On-screen shortcut buttons for the Menu's overlays (Adventure Log, Quest Log…). Each is off until the player turns it
// on in "Customize HUD" (a Menu item); the picks are kept in this browser.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import { MenuIcon } from './MenuIcon.tsx';
import type { PaletteItem } from './CommandPalette.tsx';

const STORAGE_KEY = 'hud-shortcuts';

function readPicks(): string[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch { return []; }
}

interface Props {
  /** The Menu's items that can be pinned — the bar shows the picked ones, in this order. */
  items: PaletteItem[];
  settingsOpen: boolean;
  onSettingsClose: () => void;
}

export default function HudShortcuts({ items, settingsOpen, onSettingsClose }: Props) {
  const [picks, setPicks] = useState(readPicks);
  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(picks)); }, [picks]);

  useEffect(() => {
    if (!settingsOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onSettingsClose(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen, onSettingsClose]);

  const toggle = (label: string) => setPicks(p => p.includes(label) ? p.filter(l => l !== label) : [...p, label]);
  const pinned = items.filter(i => picks.includes(i.label));

  return (
    <>
      {pinned.length > 0 && (
        <div className="hud-shortcuts">
          {pinned.map(i => (
            <Tooltip
              key={i.label}
              as={Button}
              text={i.description ? `${i.label}\n${i.description}` : i.label}
              variant="outline"
              color="secondary"
              size="lg"
              className="hud-shortcut"
              aria-label={i.label}
              disabled={i.disabled}
              onClick={i.onSelect}
              leftIcon={<MenuIcon label={i.label} />}
            />
          ))}
        </div>
      )}
      {/* Portalled out: the bar sits in GamePage's transformed right HUD rail, which would trap this fixed scrim. */}
      {settingsOpen && createPortal(
        <div className="journal-scrim" onClick={onSettingsClose}>
          <div className="journal-panel hud-settings-panel" onClick={e => e.stopPropagation()}>
            <div className="journal-header">
              <h2 className="journal-title">Customize HUD</h2>
              <Button variant="outline" color="secondary" className="sheet-close" onClick={onSettingsClose} aria-label="Close">×</Button>
            </div>
            <p className="hud-settings-hint">Pin a shortcut button on screen for each overlay you turn on.</p>
            <ul className="hud-settings-list">
              {items.map(i => (
                <li key={i.label}>
                  <label className="hud-settings-row">
                    <input type="checkbox" checked={picks.includes(i.label)} onChange={() => toggle(i.label)} />
                    <span className="hud-settings-label">{i.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
