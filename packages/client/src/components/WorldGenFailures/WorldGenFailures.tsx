import { useState } from 'react';
import type { WorldGenFailure } from 'shared';
import { Button } from '../Button/Button.tsx';
import './WorldGenFailures.css';

interface Props {
  failures: WorldGenFailure[];
  /** Reruns one step; resolves with why it was refused, or null once it has run. */
  onRetry: (failure: WorldGenFailure) => Promise<string | null>;
}

/** World-generation steps that failed, each with a retry — the lobby's development-only Failures tab. */
export function WorldGenFailures({ failures, onRetry }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState('');
  const keyOf = (f: WorldGenFailure) => `${f.step}:${f.target ?? ''}`;

  async function retry(f: WorldGenFailure) {
    setBusy(keyOf(f));
    setRefusal('');
    try { setRefusal((await onRetry(f)) ?? ''); } finally { setBusy(null); }
  }

  return (
    <div className="worldgen-failures">
      {refusal && <p className="worldgen-failures-refusal">{refusal}</p>}
      <ul className="worldgen-failures-list">
        {failures.map(f => (
          <li key={keyOf(f)} className="worldgen-failures-item">
            <div className="worldgen-failures-text">
              <span className="worldgen-failures-label">{f.label}</span>
              <span className="worldgen-failures-error">{f.error}</span>
            </div>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void retry(f)}>
              {busy === keyOf(f) ? 'Retrying…' : 'Retry'}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
