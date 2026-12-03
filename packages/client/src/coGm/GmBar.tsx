import { useState } from 'react';
import type { AiGroup, GmState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import AiSwitches from './AiSwitches.tsx';

interface Props {
  state: GmState | null;
  sessionRunning: boolean;
  onTag: (vdmTagged: boolean) => void;
  onSwitch: (group: AiGroup, on: boolean) => void;
  onSay: (text: string) => void;
  onSession: (running: boolean) => void;
}

/** The GM's controls: speak to the table, hand it to the VDM and back, the AI switches, the session. */
export default function GmBar({ state, sessionRunning, onTag, onSwitch, onSay, onSession }: Props) {
  const [line, setLine] = useState('');
  const [switchesOpen, setSwitchesOpen] = useState(false);
  const tagged = !!state?.vdmTagged;

  const say = () => {
    const text = line.trim();
    if (!text) return;
    onSay(text);
    setLine('');
  };

  return (
    <div className="gm-bar-wrap">
      {switchesOpen && state && (
        <div className="gm-switches">
          <AiSwitches ai={state.ai} onChange={onSwitch} />
        </div>
      )}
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
        </div>
        <Button
          variant="outline"
          className={tagged ? 'gm-tag--in' : ''}
          aria-pressed={tagged}
          disabled={!state}
          onClick={() => onTag(!tagged)}
        >{tagged ? 'Tag VDM Out' : 'Tag VDM In'}</Button>
        <Button variant="outline" color="secondary" aria-expanded={switchesOpen} disabled={!state} onClick={() => setSwitchesOpen(o => !o)}>AI Switches</Button>
        <Button variant="outline" color="secondary" onClick={() => onSession(!sessionRunning)}>{sessionRunning ? 'End Session' : 'Start Session'}</Button>
      </div>
    </div>
  );
}
