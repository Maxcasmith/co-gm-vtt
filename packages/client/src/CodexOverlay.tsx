import { useEffect, useState, type RefObject } from 'react';
import type { io } from 'socket.io-client';
import type { CodexEntry } from 'shared';
import { Button } from './components/Button/Button.tsx';
import './styles/codex.css';

const KINDS: { kind: CodexEntry['kind']; heading: string }[] = [
  { kind: 'npc', heading: 'People' },
  { kind: 'location', heading: 'Places' },
  { kind: 'faction', heading: 'Factions' },
  { kind: 'lore', heading: 'Lore' },
];

interface Props {
  open: boolean;
  onClose: () => void;
  socketRef: RefObject<ReturnType<typeof io> | null>;
}

/** A co-GM player's codex (docs/CO-GM.md, chunk 3): what the GM has revealed to them — public lines only, sent by the
 * server (api coGm/codex.ts). Asked for on opening, and kept current while open. */
export default function CodexOverlay({ open, onClose, socketRef }: Props) {
  const [entries, setEntries] = useState<CodexEntry[] | null>(null);
  useEffect(() => {
    const socket = socketRef.current;
    if (!open || !socket) return;
    socket.on('codex:entries', setEntries);
    socket.emit('codex:get');
    return () => { socket.off('codex:entries', setEntries); };
  }, [open, socketRef]);

  if (!open) return null;
  return (
    <div className="journal-scrim">
      <div className="journal-panel codex-panel" role="dialog" aria-label="Codex">
        <div className="journal-header">
          <h2 className="journal-title">Codex</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        {entries?.length === 0 && <p className="codex-empty">Nothing yet. What you learn in play appears here.</p>}
        {KINDS.map(({ kind, heading }) => {
          const mine = (entries ?? []).filter(e => e.kind === kind);
          return mine.length > 0 && (
            <section key={kind} className="codex-section">
              <h3 className="codex-heading">{heading}</h3>
              {mine.map(e => (
                <article key={e.key} className="codex-entry">
                  {e.portrait && <img className="codex-portrait" src={e.portrait} alt={e.name} />}
                  <div>
                    <h4 className="codex-name">{e.name}</h4>
                    <dl className="codex-lines">
                      {e.lines.map(l => (
                        <div key={l.label} className="codex-line">
                          {kind !== 'lore' && <dt>{l.label}</dt>}
                          <dd>{l.text}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
