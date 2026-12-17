import { useState, type ReactNode } from 'react';
import type { GmState } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  state: GmState | null;
  sessionRunning: boolean;
  onTag: (vdmTagged: boolean) => void;
  onSay: (text: string) => void;
  onSession: (running: boolean) => void;
  /** The Request a Check form, opened from its button beside Say. */
  check: ReactNode;
}

/** The GM's controls: speak to the table, ask for a check, hand it to the VDM and back, the session. */
export default function GmBar({ state, sessionRunning, onTag, onSay, onSession, check }: Props) {
  const [line, setLine] = useState('');
  // The check form, opened over the windows.
  const [checkOpen, setCheckOpen] = useState(false);
  const tagged = !!state?.vdmTagged;

  const say = () => {
    const text = line.trim();
    if (!text) return;
    onSay(text);
    setLine('');
  };

  return (
    <div className="gm-bar-wrap">
      {checkOpen && <div className="gm-popup">{check}</div>}
      <div className="gm-bar">
        <div className="gm-say">
          <input
            className="modal-input"
            aria-label="Say as GM"
            placeholder="Narrate to the table…"
            value={line}
            onChange={e => setLine(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') say(); }}
          />
          <Button onClick={say}>Say</Button>
          <Button variant="outline" aria-expanded={checkOpen} onClick={() => setCheckOpen(o => !o)}>Request Check</Button>
        </div>
        <Button
          variant="outline"
          className={tagged ? 'gm-tag--in' : ''}
          aria-pressed={tagged}
          disabled={!state}
          onClick={() => onTag(!tagged)}
        >{tagged ? 'Tag VDM Out' : 'Tag VDM In'}</Button>
        <Button variant="outline" color="secondary" onClick={() => onSession(!sessionRunning)}>{sessionRunning ? 'End Session' : 'Start Session'}</Button>
      </div>
    </div>
  );
}
