import { useEffect, useRef } from 'react';
import { useCombatLogEntries, CombatLogEntries } from './combatLogEntries.tsx';

interface Props {
  open: boolean;
  showText: boolean;
}

export default function CombatLogWidget({ open, showText }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const entries = useCombatLogEntries(showText);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries, open]);

  // Always mounted so it can slide out; the --open class drives the transition.
  return (
    <div className={open ? 'combat-log-widget combat-log-widget--open' : 'combat-log-widget'} aria-hidden={!open}>
      <div className="combat-log-widget-header">Combat Log</div>
      <div className="combat-log-widget-messages" ref={scrollRef}>
        {entries.length === 0 ? (
          <div className="combat-log-widget-empty">No log entries yet.</div>
        ) : (
          <CombatLogEntries entries={entries} />
        )}
      </div>
    </div>
  );
}
