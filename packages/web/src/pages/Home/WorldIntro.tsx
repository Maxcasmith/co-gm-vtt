import { useEffect, useRef, useState } from 'react';

/** A real silent film, with a still fallback and an explicit motion control. */
export function WorldIntro({ onReady }: { onReady: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setPaused(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (paused) video.current?.pause();
    else void video.current?.play().catch(() => setPaused(true));
  }, [paused]);

  return (
    <>
      <video
        ref={video}
        className="home--hero--video"
        src="/video/world-drawn-part-1-preview.mp4"
        poster="/video/world-drawn-poster.jpg"
        autoPlay={!paused}
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
        onLoadedData={() => {
          if (paused && video.current && video.current.currentTime === 0) {
            video.current.currentTime = 17;
          }
          onReady();
        }}
        onError={onReady}
      />
      <div className="home--hero--parchment" aria-hidden="true" />
      <button
        type="button"
        className="home--hero--motion"
        onClick={() => setPaused(value => !value)}
        aria-label={paused ? 'Play background animation' : 'Pause background animation'}
      >
        {paused ? 'Play background' : 'Pause background'}
      </button>
    </>
  );
}
