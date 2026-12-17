import { useEffect, useState } from 'react';
import type { ChronicleIndex, ChronicleRef } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import ChronicleGraph, { type GraphLook } from './ChronicleGraph.tsx';
import '../styles/gm-chronicle.css';

interface Props {
  campaignId: string;
  platform: Platform;
  /** Bumped when something on file may have changed: read again. */
  version: number;
  /** The one opened last, or asked for with Show on Graph: it and what it touches are lit. */
  current: string | null;
  look: GraphLook;
  onLook: (look: GraphLook) => void;
  /** A dot clicked: opened in its own window. */
  onOpen: (ref: ChronicleRef) => void;
  onRefresh: () => void;
}

/** The Chronicle (docs/CO-GM.md "Records and the Chronicle"): everything on file as a graph of how it connects. A dot opens that thing in
 * its own window, where its record is (EntityRecord). Read again whenever the window comes up. */
export default function Chronicle({ campaignId, platform, version, current, look, onLook, onOpen, onRefresh }: Props) {
  const [index, setIndex] = useState<ChronicleIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    gmFetch<ChronicleIndex>(campaignId, 'chronicle', platform).then(
      i => { if (live) { setIndex(i); setError(null); } },
      (err: Error) => { if (live) setError(err.message); },
    );
    return () => { live = false; };
  }, [campaignId, platform, version]);

  return (
    <section className="gm-panel gm-chronicle" aria-label="Chronicle">
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      {index && <ChronicleGraph index={index} current={current} look={look} onLook={onLook} onOpen={onOpen} onRefresh={onRefresh} />}
    </section>
  );
}
