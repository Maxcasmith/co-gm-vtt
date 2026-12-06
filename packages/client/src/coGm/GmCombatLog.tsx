import { useEffect, useRef } from 'react';
import { CombatLogEntries, useCombatLogEntries } from '../combatLogEntries.tsx';

/** The Encounter Design tab's combat log: the fight's attacks, spells and rolls, as the players' log shows them (the
 * table's chat stays on the Table tab). */
export default function GmCombatLog() {
  const entries = useCombatLogEntries(true);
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
