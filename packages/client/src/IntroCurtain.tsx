import { ShortcutsAndInfo } from './ShortcutsOverlay.tsx';

/** The campaign's opening splash screen, before its first session starts: how to begin, then the Shortcuts and Info
 * columns, on black (the party HUD stays above it). `lifting` (the cold open is over) fades it out onto the starting town;
 * `onLifted` once it's gone. */
export default function IntroCurtain({ sessionActive, lifting, onLifted, worldMap }: {
  sessionActive: boolean;
  worldMap: boolean;
  lifting: boolean;
  onLifted: () => void;
}) {
  return (
    <div className={lifting ? 'intro-curtain intro-curtain--lifting' : 'intro-curtain'} onAnimationEnd={onLifted}>
      {sessionActive
        ? <p className="intro-curtain-title">The tale begins…</p>
        : <div className="intro-curtain-info">
            <div className="journal-header">
              <h2 className="journal-title">When the party is ready, click &ldquo;Start Session&rdquo;</h2>
              <p className="intro-curtain-help">Double-tap <kbd>Space</kbd> to open the Menu, then pick Start Session.</p>
            </div>
            <ShortcutsAndInfo worldMap={worldMap} />
          </div>}
    </div>
  );
}
