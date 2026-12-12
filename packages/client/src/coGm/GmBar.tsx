import { useState, type ReactNode } from 'react';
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
  /** The Request a Check form, opened from its button beside Say. */
  check: ReactNode;
  /** The Discord bot link (DiscordBotPanel). */
  discord: ReactNode;
}

/** The GM's controls: speak to the table, ask for a check, hand it to the VDM and back, the AI switches, the session. */
export default function GmBar({ state, sessionRunning, onTag, onSwitch, onSay, onSession, check, discord }: Props) {
  const [line, setLine] = useState('');
  // One popup open at a time, over the windows.
  const [open, setOpen] = useState<'switches' | 'check' | 'discord' | null>(null);
  const toggle = (which: 'switches' | 'check' | 'discord') => setOpen(o => (o === which ? null : which));
  const switchesOpen = open === 'switches';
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
      {open === 'check' && <div className="gm-switches">{check}</div>}
      {open === 'discord' && <div className="gm-switches">{discord}</div>}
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
          <Button variant="outline" aria-expanded={open === 'check'} onClick={() => toggle('check')}>Request Check</Button>
        </div>
        <Button
          variant="outline"
          className={tagged ? 'gm-tag--in' : ''}
          aria-pressed={tagged}
          disabled={!state}
          onClick={() => onTag(!tagged)}
        >{tagged ? 'Tag VDM Out' : 'Tag VDM In'}</Button>
        <Button variant="outline" color="secondary" aria-expanded={switchesOpen} disabled={!state} onClick={() => toggle('switches')}>AI Switches</Button>
        <Button variant="outline" color="secondary" aria-expanded={open === 'discord'} onClick={() => toggle('discord')}>Discord Bot</Button>
        <Button variant="outline" color="secondary" onClick={() => onSession(!sessionRunning)}>{sessionRunning ? 'End Session' : 'Start Session'}</Button>
      </div>
    </div>
  );
}
