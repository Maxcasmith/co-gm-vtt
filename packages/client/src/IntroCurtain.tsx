/** The campaign's opening splash screen, before its first session starts: how to begin, on black (the
 * party HUD stays above it). `lifting` (the cold open is over) fades it out onto the starting town;
 * `onLifted` once it's gone. */
export default function IntroCurtain({ sessionActive, lifting, onLifted }: {
  sessionActive: boolean;
  lifting: boolean;
  onLifted: () => void;
}) {
  return (
    <div className={lifting ? 'intro-curtain intro-curtain--lifting' : 'intro-curtain'} onAnimationEnd={onLifted}>
      {sessionActive
        ? <p className="intro-curtain-title">The tale begins…</p>
        : <>
            <p className="intro-curtain-title">When the party is ready, click &ldquo;Start Session&rdquo;</p>
            <p className="intro-curtain-help">Double-tap <kbd>Space</kbd> to open the menu. Start Session is there, along with your character sheet, the party, the world map, notes, rests and the quest log. Use the arrow keys and <kbd>Enter</kbd>, or click. <kbd>Esc</kbd> closes it.</p>
          </>}
    </div>
  );
}
