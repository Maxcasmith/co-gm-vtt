import { useEffect, useState } from 'react';
import type { LoadingScreens, LoadingTipKind } from 'shared';

const API = `http://${window.location.hostname}:3001`;

const TIP_MS = 11000;
const SLIDE_MS = 8000;

/** `i` advances every `ms` through `n` entries, from a random start once the list is there. */
function useRotation(n: number, ms: number) {
  const [seed] = useState(Math.random);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (n < 2) return;
    const id = setInterval(() => setStep(s => s + 1), ms);
    return () => clearInterval(id);
  }, [n, ms]);
  return n ? (Math.floor(seed * n) + step) % n : 0;
}

/** Rotating tip and crossfading art for a loading overlay. Mounts with the overlay, so each load starts somewhere new. */
export default function LoadingShowcase({ kind }: { kind: LoadingTipKind }) {
  const [data, setData] = useState<LoadingScreens | null>(null);

  useEffect(() => {
    // Decoration only: if it can't be fetched the overlay shows without it.
    fetch(`${API}/api/loading`)
      .then(r => (r.ok ? r.json() as Promise<LoadingScreens> : null))
      .then(setData)
      .catch(() => undefined);
  }, []);

  const tips = data?.tips[kind] ?? [];
  const images = data?.images ?? [];
  const tip = useRotation(tips.length, TIP_MS);
  const slide = useRotation(images.length, SLIDE_MS);

  return (
    <>
      {images.length > 0 && (
        <div className="loading-slides" aria-hidden="true">
          {images.map((file, i) => (
            <img key={file} src={`${API}/api/loading/images/${file}`} alt="" className={`loading-slide${i === slide ? ' loading-slide--on' : ''}`} />
          ))}
        </div>
      )}
      {/* key restarts the fade-in on every tip change */}
      {tips.length > 0 && <p key={tip} className="loading-tip">{tips[tip]}</p>}
    </>
  );
}
