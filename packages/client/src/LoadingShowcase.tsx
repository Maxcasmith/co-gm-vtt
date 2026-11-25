import { useEffect, useState } from 'react';
import { LOADING_TIPS, type LoadingTipKind } from './loadingTips.ts';

// Every image dropped into assets/loading-art/ — no manifest, the folder is the list.
const ART = Object.values(import.meta.glob('./assets/loading-art/*.{png,jpg,jpeg,webp}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>);

const TIP_MS = 6000;
const SLIDE_MS = 8000;

const randomIndex = (n: number) => Math.floor(Math.random() * n);

/** Rotating tip and crossfading art for a loading overlay. Mounts with the overlay, so each load starts somewhere new. */
export default function LoadingShowcase({ kind }: { kind: LoadingTipKind }) {
  const tips = LOADING_TIPS[kind];
  const [tip, setTip] = useState(() => randomIndex(tips.length));
  const [slide, setSlide] = useState(() => randomIndex(ART.length));

  useEffect(() => {
    const id = setInterval(() => setTip(i => (i + 1) % tips.length), TIP_MS);
    return () => clearInterval(id);
  }, [tips.length]);

  useEffect(() => {
    if (ART.length < 2) return;
    const id = setInterval(() => setSlide(i => (i + 1) % ART.length), SLIDE_MS);
    return () => clearInterval(id);
  }, []);

  return (
    <>
      {ART.length > 0 && (
        <div className="loading-slides" aria-hidden="true">
          {ART.map((src, i) => (
            <img key={src} src={src} alt="" className={`loading-slide${i === slide ? ' loading-slide--on' : ''}`} />
          ))}
        </div>
      )}
      {/* key restarts the fade-in on every tip change */}
      <p key={tip} className="loading-tip">{tips[tip]}</p>
    </>
  );
}
