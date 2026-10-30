import { useEffect, useState } from 'react';
import { differenceInSeconds } from 'date-fns';
import type { Poll } from 'shared';
import { on, dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';

/** Poll kinds that draw their own form (RestModal answers the rest poll); everything else is asked here. */
const OWN_FORM = new Set(['rest']);

/** The party poll panel (api polls.ts): the question, one button per option, the tally and the time left. */
export default function PollModal({ characterId }: { characterId: string }) {
  const [polls, setPolls] = useState<Poll[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => on('vtt:poll:update', p => {
    if (OWN_FORM.has(p.kind)) return;
    setPolls(prev => prev.some(x => x.id === p.id) ? prev.map(x => x.id === p.id ? p : x) : [...prev, p]);
  }), []);
  useEffect(() => on('vtt:poll:closed', c => setPolls(prev => prev.filter(x => x.id !== c.id))), []);

  const poll = polls[0];
  useEffect(() => {
    if (!poll?.expiresAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [poll?.id, poll?.expiresAt]);

  if (!poll) return null;
  const voted = poll.voters.includes(characterId);
  const left = poll.expiresAt ? Math.max(0, differenceInSeconds(poll.expiresAt, now)) : null;

  return (
    <div className="rest-modal poll-modal">
      <div className="rest-modal-header">
        <span className="rest-modal-title">Party vote</span>
        {left !== null && <span className="poll-timer">{left}s</span>}
      </div>
      <p className="rest-modal-desc">{poll.question}</p>
      <div className="poll-options">
        {poll.options.map(option => (
          <Button key={option} variant="ghost" className="poll-option" disabled={voted} onClick={() => dispatch('vtt:poll:vote', { pollId: poll.id, option })}>
            <span>{option}</span>
            <span className="poll-count">{poll.tally[option] ?? 0}</span>
          </Button>
        ))}
      </div>
      <div className="rest-footer">
        <span className="poll-status">{poll.voters.length} / {poll.eligible.length} voted · {poll.rule === 'majority' ? 'majority wins' : 'everyone answers'}</span>
        {voted && <Button variant="outline" color="secondary" onClick={() => dispatch('vtt:poll:retract', { pollId: poll.id })}>Change vote</Button>}
      </div>
    </div>
  );
}
