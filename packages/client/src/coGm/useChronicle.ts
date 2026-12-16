import { useCallback, useEffect, useState } from 'react';
import type { ChronicleIndex, ChroniclePage } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';

/** The Chronicle's state (docs/CO-GM.md "Chronicle"), held by the page: the window draws the graph or a page, and the
 * list of pages is its tools, shown in Context — both read and change the same open page. Opens on the graph; opening
 * a page shows it. */
export function useChronicle(campaignId: string, platform: Platform) {
  const [index, setIndex] = useState<ChronicleIndex | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<ChroniclePage | null>(null);
  const [view, setView] = useState<'page' | 'graph'>('graph');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const current = history.at(-1) ?? null;

  const refresh = useCallback(() => {
    gmFetch<ChronicleIndex>(campaignId, 'chronicle', platform).then(setIndex, (err: Error) => setError(err.message));
  }, [campaignId, platform]);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    if (!current) { setPage(null); return; }
    let live = true;
    gmFetch<ChroniclePage>(campaignId, `chronicle/${current}`, platform)
      .then(p => { if (live) { setPage(p); setError(null); } }, (err: Error) => { if (live) setError(err.message); });
    return () => { live = false; };
  }, [campaignId, platform, current]);

  /** Shows a page (`<kind>/<id>`), and remembers the one before for Back. */
  const open = useCallback((key: string) => {
    setHistory(h => (h.at(-1) === key ? h : [...h, key]));
    setView('page');
  }, []);
  const back = useCallback(() => setHistory(h => h.slice(0, -1)), []);

  return { index, page, current, canGoBack: history.length > 1, view, setView, query, setQuery, error, refresh, open, back };
}

export type ChronicleState = ReturnType<typeof useChronicle>;
