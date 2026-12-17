import { useState } from 'react';
import { chronicleKey, type ChronicleRef } from 'shared';

/** The links followed from record to record, for Back (docs/CO-GM.md, Records). Records sit in different windows, so the
 * page holds it. Back is offered only on the record the last link led to: one opened another way (a click in Folders, on
 * a map) has nothing behind it. `open` opens a thing in its own window. */
export function useRecordTrail(open: (ref: ChronicleRef) => void) {
  const [steps, setSteps] = useState<{ from: ChronicleRef; to: string }[]>([]);
  const last = steps.at(-1);
  return {
    follow: (from: ChronicleRef, to: ChronicleRef) => { setSteps(s => [...s, { from, to: chronicleKey(to) }]); open(to); },
    canGoBack: (key: string) => last?.to === key,
    backTo: last?.from.name ?? '',
    back: () => { if (last) { setSteps(s => s.slice(0, -1)); open(last.from); } },
  };
}

export type RecordTrail = ReturnType<typeof useRecordTrail>;
