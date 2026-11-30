import { ShortcutsAndInfo } from './ShortcutsOverlay.tsx';

/** The campaign's opening splash screen, before its first session starts: how to begin, then the Shortcuts and Info
 * columns, on black (the party HUD stays above it). `lifting` (the cold open is over) fades it out onto the starting town;
 * `onLifted` once it's gone. */
export default function IntroCurtain({ sessionActive, sessionOwner, lifting, onLifted, worldMap }: {
  sessionActive: boolean;
  /** Only the game's owner can start the session (sessionControl.ts); everyone else waits for them. */
  sessionOwner: boolean;
  worldMap: boolean;
  lifting: boolean;
  onLifted: () => void;
}) {
  return (
    <div className={lifting ? 'intro-curtain intro-curtain--lifting' : 'intro-curtain'} onAnimationEnd={onLifted}>
      {sessionActive
        ? <p className="intro-curtain-title">The tale begins…</p>
        : <div className="intro-curtain-info">
            {sessionOwner
              ? <div className="journal-header">
                  <h2 className="journal-title">When the party is ready, click &ldquo;Start Session&rdquo;</h2>
                  <p className="intro-curtain-help">Double-tap <kbd>Space</kbd> to open the Menu, then pick Start Session.</p>
                </div>
              : <div className="journal-header">
                  <h2 className="journal-title">Waiting for the game&rsquo;s owner to start the session</h2>
                </div>}
            <ShortcutsAndInfo worldMap={worldMap} />
          </div>}
    </div>
  );
}
