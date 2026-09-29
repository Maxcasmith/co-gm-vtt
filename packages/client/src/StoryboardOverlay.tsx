import { useEffect, useRef, useState } from 'react';
import type { StoryboardQueuePayload } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { hasVoice, holdNarrationFor, narrate, stopNarration } from './narration.ts';

interface Props {
  queue: StoryboardQueuePayload;
  onDone: () => void;
  // Off for the shared session-opening cinematic (GamePage, driven by the server's 'storyboard:queue'
  // event — every connected player gets the same queue at the same time). Skipping there wouldn't
  // even sync to other clients (this component holds no socket, it's pure local state), but the
  // point is nobody should be able to cut a *shared* viewing short for themselves while everyone
  // else is still watching. On by default: every other caller (admin test sandbox, a character's
  // "Play Backstory" from their own sheet, or from a teammate's) is a lone viewer replaying on
  // their own client, where skipping only ever affects the person who clicked it.
  skippable?: boolean;
}

const API = `http://${window.location.hostname}:3001`;
const SLIDE_DURATION_MS = 16000;
// With a storyboard voice the slide waits on its caption instead — but never shorter than this,
// and holds a short beat after the last word before fading.
const MIN_SLIDE_MS = 4000;
const CAPTION_TAIL_MS = 1200;
// Must track the CSS transition-duration on .storyboard-curtain — the curtain's own opacity
// transition is what's actually playing; this is just how long we wait before calling onDone so
// the fade-to-black finishes on screen instead of getting cut off by the next view mounting.
const CURTAIN_FADE_MS = 1000;

// 'visible' = curtain lifted, slide showing. 'black' covers every other moment: the initial
// intro, the gap between two slides, and the outro — same curtain, same transition, reused for all
// three instead of a separate mechanism per case.
type Phase = 'visible' | 'black';

// Full-screen cold-open slideshow (RE2/RE3-style): plays each character's storyboard in the order
// the queue arrived in (server already sorted by createdAt), one slide at a time for as long as its caption is read (a fixed timer with no voice),
// fading to black and back between every slide (and at the very start/end). Auto-advances with no
// per-slide manual control, per the "toggle it off in settings, otherwise it auto-advances"
// decision — the Skip button is the one exception, for leaving the whole sequence early.
export default function StoryboardOverlay({ queue, onDone, skippable = true }: Props) {
  const [charIndex, setCharIndex] = useState(0);
  const [slideIndex, setSlideIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('black');
  const [done, setDone] = useState(false);
  // Chapter card: the upcoming character's name fades in and out on black before their first slide.
  // Driven entirely by the CSS animation on .storyboard-title-card — onAnimationEnd clears it. The
  // scenario entry has no name, so it goes straight to slides.
  const [showCard, setShowCard] = useState(() => !!queue.entries[0]?.characterName);

  const entry = queue.entries[charIndex];
  const slide = entry?.slides[slideIndex];
  const titleCard = showCard && !done ? entry?.characterName : undefined;

  // Latest onDone without re-running the slide effect (and restarting its caption) when the parent re-renders.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // While the storyboard holds the screen, every other narration (the session recap, say) waits
  // behind it. Leaving early (Skip, or closing the view) silences the caption rather than reading on.
  useEffect(() => {
    holdNarrationFor('storyboardVoice');
    return () => { stopNarration('storyboardVoice'); holdNarrationFor(null); };
  }, []);

  // Owns one slide: lift the curtain, read the caption, then fade out and advance. With a voice the
  // slide stays up until its caption finishes (never less than MIN_SLIDE_MS, so a failed line doesn't
  // flash it past); without one it's the fixed timer.
  // The curtain lifts a beat after the slide change rather than on the same tick — flipping the class
  // immediately can get coalesced with the paint, skipping the fade-in. The caption is read from the
  // same timer, so StrictMode's mount-unmount-mount clears the first one instead of reading it twice.
  useEffect(() => {
    if (!entry) { onDoneRef.current(); return; } // nothing to show at all — skip the fade, there's nothing to fade from
    if (showCard || done) return; // done: Skip cancels this slide's pending timers and caption via the cleanup
    let cancelled = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(fn, ms)); };
    const advance = () => {
      if (cancelled) return;
      setPhase('black'); // fade out
      later(() => {
        if (slideIndex + 1 < entry.slides.length) {
          setSlideIndex(i => i + 1);
        } else if (charIndex + 1 < queue.entries.length) {
          setCharIndex(i => i + 1);
          setSlideIndex(0);
          setShowCard(!!queue.entries[charIndex + 1]?.characterName);
        } else {
          setDone(true); // held on black — this effect never lifts the curtain again
        }
      }, CURTAIN_FADE_MS);
    };
    later(() => {
      setPhase('visible');
      if (!slide?.caption || !hasVoice('storyboardVoice')) { later(advance, SLIDE_DURATION_MS); return; }
      const minShown = new Promise<void>(r => later(r, MIN_SLIDE_MS));
      void Promise.all([narrate(slide.caption, 'storyboardVoice'), minShown]).then(() => later(advance, CAPTION_TAIL_MS));
    }, 50);
    return () => { cancelled = true; timers.forEach(clearTimeout); stopNarration('storyboardVoice'); };
  }, [charIndex, slideIndex, showCard, done]);

  // Held on black for the fade's full duration before actually handing off to whatever's next.
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => onDoneRef.current(), CURTAIN_FADE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  if (!entry || !slide) return null;

  // Skips straight to the held-black/onDone path below — same as reaching the natural end, just
  // early. Any timer still pending from the normal advance effect gets cleared on unmount like
  // always; it can't fire anything visible once `done` is true (the curtain stays opaque regardless
  // of phase once done).
  function handleSkip() {
    stopNarration('storyboardVoice');
    setPhase('black');
    setDone(true);
  }

  return (
    <div className="encounter-overlay storyboard-overlay">
      {/* Not mounted under the card, so the slide's Ken Burns animation starts when it's actually seen. */}
      {!showCard && (
        <>
          <img key={`${charIndex}-${slideIndex}`} src={`${API}${slide.url}`} alt="" className="storyboard-slide" />
          <p key={`caption-${charIndex}-${slideIndex}`} className="storyboard-caption">{slide.caption}</p>
        </>
      )}
      <div className={`storyboard-curtain${phase === 'visible' && !done ? ' storyboard-curtain--lifted' : ''}`} />
      {titleCard && (
        <p key={`card-${charIndex}`} className="storyboard-title-card" onAnimationEnd={() => setShowCard(false)}>{titleCard}</p>
      )}
      {skippable && <Button variant="ghost" className="storyboard-skip" onClick={handleSkip}>Skip</Button>}
    </div>
  );
}
