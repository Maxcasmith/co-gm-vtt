import { useEffect, useRef } from 'react';
import type { CombatLogPayload } from '../events.ts';
import { CombatLogEntries } from '../combatLogEntries.tsx';

/** The Combat Log window: the fight's attacks, spells and rolls, as the players' log shows them. The page collects
 * them (`useCombatLogEntries`), so a hidden window loses none. */
export default function GmCombatLog({ entries }: { entries: CombatLogPayload[] }) {
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [entries]);
  return (
    <section className="gm-panel gm-combat-log" aria-label="Combat log">
      <h2 className="gm-panel-title">Combat Log</h2>
      <div className="gm-feed" ref={scroll}>
        {entries.length ? <CombatLogEntries entries={entries} /> : <p className="gm-empty">Nothing rolled yet.</p>}
      </div>
    </section>
  );
}
