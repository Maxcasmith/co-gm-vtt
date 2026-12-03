import { useEffect, useRef, useState } from 'react';
import type { GamePlaylist, StoryboardQueuePayload } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { hasVoice, holdNarrationFor, narrate, stopNarration } from './narration.ts';
import FilmPlayer from './FilmPlayer.tsx';
import { fadeOutAndStop } from './audioFade.ts';
import { dispatch } from './events.ts';

interface Props {
  queue: StoryboardQueuePayload;
  /** Its jukebox's Storyboard songs play under any board without a track of its own. */
  campaignId: string;
  onDone: () => void;
  // Off for the shared session-opening cinematic (GamePage, driven by the server's 'storyboard:queue'
  // event — every connected player gets the same queue at the same time). Skipping there wouldn't
  // even sync to other clients (this component holds no socket, it's pure local state), but the
  // point is nobody should be able to cut a *shared* viewing short for themselves while everyone
  // else is still watching. On by default: every other caller (a character's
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
// A captionless slide (the campaign's cover art, closing the sequence) holds for this long instead.
const BARE_SLIDE_MS = 6000;
// Shown on black where the nameless campaign boards hand over to the first named hero.
const HEROES_CARD = "Let's meet our heroes";
// Must track the CSS transition-duration on .storyboard-curtain — the curtain's own opacity
// transition is what's actually playing; this is just how long we wait before calling onDone so
// the fade-to-black finishes on screen instead of getting cut off by the next view mounting.
const CURTAIN_FADE_MS = 1000;
// A board's own music track sits under the narration.
const MUSIC_VOLUME = 0.35;

// 'visible' = curtain lifted, slide showing. 'black' covers every other moment: the initial
// intro, the gap between two slides, and the outro — same curtain, same transition, reused for all
// three instead of a separate mechanism per case.
type Phase = 'visible' | 'black';

// Full-screen cold-open slideshow (RE2/RE3-style): plays each character's storyboard in the order
// the queue arrived in (server already sorted by createdAt), one slide at a time for as long as its caption is read (a fixed timer with no voice),
// fading to black and back between every slide (and at the very start/end). Auto-advances with no
// per-slide manual control, per the "toggle it off in settings, otherwise it auto-advances"
// decision — the Skip button is the one exception, for leaving the whole sequence early.
export default function StoryboardOverlay({ queue, campaignId, onDone, skippable = true }: Props) {
  const [charIndex, setCharIndex] = useState(0);
  const [slideIndex, setSlideIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('black');
  const [done, setDone] = useState(false);
  // Chapter cards: the upcoming character's name fades in and out on black before their first slide,
  // after the "meet our heroes" card when the boards before were nameless (the campaign's own).
  // Driven entirely by the CSS animation on .storyboard-title-card — onAnimationEnd drops the first.
  // The campaign and cover entries have no name, so they go straight to slides.
  const [cards, setCards] = useState<string[]>(() => [queue.entries[0]?.characterName ?? ''].filter(Boolean));
  const showCard = cards.length > 0;

  const entry = queue.entries[charIndex];
  const slide = entry?.slides[slideIndex];
  const film = entry?.film;
  const titleCard = done ? undefined : cards[0];

  // Latest onDone without re-running the slide effect (and restarting its caption) when the parent re-renders.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // While the storyboard holds the screen, every other narration (the session recap, say) waits
  // behind it. Leaving early (Skip, or closing the view) silences the caption rather than reading on.
  useEffect(() => {
    holdNarrationFor('storyboardVoice');
    return () => { stopNarration('storyboardVoice'); holdNarrationFor(null); };
  }, []);

  // One song from the game's Storyboard category, for every board that has no track of its own.
  const [defaultMusic, setDefaultMusic] = useState<string | undefined>();
  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}/jukebox`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: GamePlaylist | null) => {
        const songs = d?.playlist.storyboard ?? [];
        setDefaultMusic(songs[Math.floor(Math.random() * songs.length)]?.url);
      })
      .catch(() => {});
  }, [campaignId]);
  const music = entry?.music ?? defaultMusic;

  // The board's music: from its first frame to the next board (or the end).
  useEffect(() => {
    if (!music || done) return;
    const audio = new Audio(`${API}${music}`);
    audio.volume = MUSIC_VOLUME;
    audio.loop = true;
    void audio.play().catch(() => {});
    dispatch('vtt:jukebox:hush', { active: true });
    // Fades out as the board ends (or the whole sequence is skipped) instead of cutting off.
    return () => { fadeOutAndStop(audio, 2500); dispatch('vtt:jukebox:hush', { active: false }); };
  }, [charIndex, done, music]);

  // Moves on from the board that just finished: the next board (after its title card), or the end, held on black.
  function nextBoard() {
    if (!entry) return;
    if (charIndex + 1 < queue.entries.length) {
      setCharIndex(i => i + 1);
      setSlideIndex(0);
      const next = queue.entries[charIndex + 1]?.characterName ?? '';
      setCards([!entry.characterName && next ? HEROES_CARD : '', next].filter(Boolean));
    } else {
      setDone(true); // held on black — the slide effect never lifts the curtain again
    }
  }

  // Owns one slide: lift the curtain, read the caption, then fade out and advance. With a voice the
  // slide stays up until its caption finishes (never less than MIN_SLIDE_MS, so a failed line doesn't
  // flash it past); without one it's the fixed timer.
  // The curtain lifts a beat after the slide change rather than on the same tick — flipping the class
  // immediately can get coalesced with the paint, skipping the fade-in. The caption is read from the
  // same timer, so StrictMode's mount-unmount-mount clears the first one instead of reading it twice.
  useEffect(() => {
    if (!entry) { onDoneRef.current(); return; } // nothing to show at all — skip the fade, there's nothing to fade from
    if (showCard || done || film) return; // done: Skip cancels this slide's pending timers and caption via the cleanup; a film plays itself
    let cancelled = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(fn, ms)); };
    const advance = () => {
      if (cancelled) return;
      setPhase('black'); // fade out
      later(() => {
        if (slideIndex + 1 < entry.slides.length) setSlideIndex(i => i + 1);
        else nextBoard();
      }, CURTAIN_FADE_MS);
    };
    later(() => {
      setPhase('visible');
      if (!slide?.caption) { later(advance, BARE_SLIDE_MS); return; }
      if (!hasVoice('storyboardVoice')) { later(advance, SLIDE_DURATION_MS); return; }
      const minShown = new Promise<void>(r => later(r, MIN_SLIDE_MS));
      void Promise.all([narrate(slide.caption, 'storyboardVoice', undefined, entry?.voice), minShown]).then(() => later(advance, CAPTION_TAIL_MS));
    }, 50);
    return () => { cancelled = true; timers.forEach(clearTimeout); stopNarration('storyboardVoice'); };
  }, [charIndex, slideIndex, showCard, done]);

  // Held on black for the fade's full duration before actually handing off to whatever's next.
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => onDoneRef.current(), CURTAIN_FADE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  if (!entry || (!slide && !film)) return null;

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
      {!showCard && !done && film && <FilmPlayer key={charIndex} film={film} apiBase={API} voice={entry.voice} onEnd={nextBoard} />}
      {!showCard && !film && slide && (
        <>
          <img key={`${charIndex}-${slideIndex}`} src={`${API}${slide.url}`} alt="" className="storyboard-slide" />
          {slide.caption && <p key={`caption-${charIndex}-${slideIndex}`} className="storyboard-caption">{slide.caption}</p>}
        </>
      )}
      <div className={`storyboard-curtain${(phase === 'visible' || film) && !showCard && !done ? ' storyboard-curtain--lifted' : ''}`} />
      {titleCard && (
        <p key={`card-${charIndex}-${cards.length}`} className={`storyboard-title-card${titleCard === HEROES_CARD ? ' storyboard-title-card--brief' : ''}`} onAnimationEnd={() => setCards(c => c.slice(1))}>{titleCard}</p>
      )}
      {skippable && <Button variant="ghost" className="storyboard-skip" onClick={handleSkip}>Skip</Button>}
    </div>
  );
}
