import { useEffect, useRef, useState } from 'react';
import type { Character, Poll, RestChoice } from 'shared';
import { hitDicePool, hitDiceLeft, hasOriginFeat, hasSpellSlots, rationCount, resourceCurrent, FAST_CRAFTING_TABLE } from 'shared';
import { slotSummary } from './characterSheet/spellCasting.ts';
import { on, dispatch } from './events.ts';
import type { RestResultPayload } from './events.ts';
import { Button } from './components/Button/Button.tsx';
import { narrate } from './narration.ts';

const API = `http://${window.location.hostname}:3001`;

function modNum(score: number) { return Math.floor((score - 10) / 2); }

type RestType = 'short' | 'long';
type PartyMember = Omit<Character, 'password'>;

interface Props { character: Character }

export default function RestModal({ character }: Props) {
  const [open, setOpen]                 = useState(false);
  const [party, setParty]               = useState<PartyMember[]>([]);
  const [resting, setResting]           = useState(true);
  const [restType, setRestType]         = useState<RestType>('short');
  const [hitDiceSpentBySize, setHitDiceSpentBySize] = useState<Record<string, number>>({});
  const [craftedItem, setCraftedItem] = useState('');
  const [grantInspiration, setGrantInspiration] = useState(false);
  const [brokenTokens, setBrokenTokens] = useState<Set<string>>(new Set());
  const [waiting, setWaiting]           = useState(false);
  const [poll, setPoll]                 = useState<Poll | null>(null);
  const [result, setResult]             = useState<RestResultPayload | null>(null);
  // Everyone online has answered — retracting now would only race the server resolving it.
  const allCommitted = !!poll && poll.eligible.every(id => poll.voters.includes(id));

  useEffect(() => on('vtt:rest:open', () => { setOpen(true); setResult(null); setWaiting(false); }), []);

  // The rest is a party poll (api polls.ts). A new one opens the modal (and tells GamePage via vtt:rest:open).
  const seenPoll = useRef<string | null>(null);
  useEffect(() => on('vtt:poll:update', p => {
    if (p.kind !== 'rest') return;
    if (seenPoll.current !== p.id) { seenPoll.current = p.id; dispatch('vtt:rest:open', {}); }
    setPoll(p);
  }), []);
  useEffect(() => on('vtt:poll:closed', c => { if (c.kind === 'rest') setPoll(null); }), []);
  // Asking again while one is open (the modal was closed): show it — the server won't open a second.
  useEffect(() => on('vtt:rest:request', () => { if (poll) setOpen(true); }), [poll]);

  useEffect(() => on('vtt:rest:result', data => {
    if (!data.resting) { setOpen(false); return; }
    setResult(data);
    setWaiting(false);
    // Read aloud with the DM's voice, if one is set up (narrate is a no-op otherwise).
    if (data.worldEvents) void narrate(`While you slept… ${data.worldEvents}`, 'dmNarration');
  }), []);

  useEffect(() => {
    if (!open) return;
    setResting(true);
    setRestType('short');
    setHitDiceSpentBySize({});
    setCraftedItem('');
    setGrantInspiration(false);
    setResult(null);
    setWaiting(false);
    fetch(`${API}/api/campaigns/${character.campaignId}/party`)
      .then(r => r.json() as Promise<PartyMember[]>)
      .then(setParty)
      .catch(() => {});
  }, [open, character.campaignId]);

  function handleStart() {
    if (!resting) {
      dispatch('vtt:chat:message-sent', { text: `(Out of character: ${character.name} skips the rest and stays on watch.)`, senderName: character.name, timestamp: Date.now() });
    }
    if (!poll) return;
    setWaiting(true);
    const choice: RestChoice = {
      resting, restType, hitDiceSpentBySize,
      hitDiceSpent: Object.values(hitDiceSpentBySize).reduce((sum, count) => sum + count, 0),
      ...(resting && restType === 'long' && craftedItem ? { craftedItem } : {}),
      ...(resting && grantInspiration ? { grantInspiration: true } : {}),
    };
    dispatch('vtt:poll:vote', { pollId: poll.id, option: 'answer', payload: choice });
  }

  function handleCancel() {
    setWaiting(false);
    if (poll) dispatch('vtt:poll:retract', { pollId: poll.id });
  }

  if (!open) return null;

  const diceLeft = hitDiceLeft(character);
  const dieSizes = [...new Set(hitDicePool(character))];
  const conMod     = modNum(character.stats.con);

  // ── Result view ──────────────────────────────────────────────────────────────
  if (result) {
    return (
      <div className="rest-modal">
        <div className="rest-modal-header">
          <span className="rest-modal-title">{result.restType === 'long' ? 'Long Rest' : 'Short Rest'}</span>
          <Button variant="ghost" className="rest-modal-close" onClick={() => setOpen(false)}>×</Button>
        </div>

        <div className="rest-result">
          <div className="rest-result-hp">
            <span className="rest-result-hp-value">{result.currentHp} / {result.maxHp}</span>
            <span className="rest-result-hp-label">HP</span>
          </div>
          {(result.hpGained ?? 0) > 0 && (
            <p className="rest-result-gained">+{result.hpGained} HP recovered</p>
          )}
          {result.restType === 'long' && (
            <p className="rest-result-gained">All resources refreshed</p>
          )}
          {result.hungry && (
            <p className="rest-rations rest-rations--none">No rations — you went hungry. Exhaustion is now {result.exhaustion ?? 0}.</p>
          )}
          {result.spellSlotsUsed && hasSpellSlots(character) && (
            <p className="rest-result-gained">
              Spell slots: {slotSummary({ ...character, spellSlotsUsed: result.spellSlotsUsed, pactSlotsUsed: result.pactSlotsUsed })}
            </p>
          )}
          {result.worldEvents && (
            <div className="rest-world-events">
              <p className="rest-world-events-label">While you slept…</p>
              <p className="rest-world-events-text">{result.worldEvents}</p>
            </div>
          )}
        </div>

        <div className="rest-footer">
          <Button onClick={() => setOpen(false)}>Continue</Button>
        </div>
      </div>
    );
  }

  // ── Selection view ───────────────────────────────────────────────────────────
  return (
    <div className="rest-modal">
      <div className="rest-modal-header">
        <span className="rest-modal-title">Rest</span>
        <Button variant="ghost" className="rest-modal-close" onClick={() => setOpen(false)}>×</Button>
      </div>

      <p className="rest-modal-desc">
        Decide between a Long rest and a short one. A long rest takes around 8 hours, a short one takes 1 hour.
      </p>

      <div className="rest-party">
        {party.map(member => {
          const isSelf      = member.id === character.id;
          const tokenCharId = member.tokenPath ? (member.tokenPath.split('/')[1] ?? member.id) : member.id;
          const tokenUrl    = `${API}/api/campaigns/${character.campaignId}/party/${tokenCharId}/token`;
          const tokenBroken = brokenTokens.has(member.id);

          return (
            <div key={member.id} className="rest-party-row">
              {tokenBroken
                ? <div className="rest-token rest-token--initial">{member.name[0]?.toUpperCase()}</div>
                : <img className="rest-token" src={tokenUrl} alt={member.name} onError={() => setBrokenTokens(prev => new Set(prev).add(member.id))} />
              }
              <div className="rest-member-info">
                <span className="rest-member-name">{member.name}</span>

                {isSelf && (
                  <div className="rest-controls">
                    <div className="rest-toggle-group">
                      <Button variant="ghost" className={`rest-toggle${resting ? ' rest-toggle--active' : ''}`} onClick={() => setResting(true)}>On</Button>
                      <Button variant="ghost" className={`rest-toggle${!resting ? ' rest-toggle--active' : ''}`} onClick={() => setResting(false)}>Off</Button>
                    </div>
                    <div className="rest-toggle-group">
                      <Button variant="ghost" className={`rest-toggle${resting && restType === 'short' ? ' rest-toggle--active' : ''}`} onClick={() => setRestType('short')} disabled={!resting}>Short</Button>
                      <Button variant="ghost" className={`rest-toggle${resting && restType === 'long' ? ' rest-toggle--active' : ''}`} onClick={() => setRestType('long')} disabled={!resting}>Long</Button>
                    </div>
                  </div>
                )}

                {isSelf && resting && restType === 'short' && (
                  <div className="rest-hitdice-list">
                    {dieSizes.map(size => {
                      const remaining = diceLeft.filter(die => die === size).length;
                      const spent = Math.min(hitDiceSpentBySize[size] ?? 0, remaining);
                      const changeSpent = (delta: number) => setHitDiceSpentBySize(prev => ({
                        ...prev, [size]: Math.max(0, Math.min(remaining, (prev[size] ?? 0) + delta)),
                      }));
                      return (
                        <div className="rest-hitdice" key={size}>
                          <span className="rest-hitdice-label">Hit Dice (d{size}{conMod >= 0 ? `+${conMod}` : conMod} each)</span>
                          <div className="rest-hitdice-controls">
                            <Button variant="ghost" className="rest-hitdice-btn" aria-label={`Spend fewer d${size} Hit Dice`} disabled={spent === 0} onClick={() => changeSpent(-1)}>−</Button>
                            <span className="rest-hitdice-count">{spent}</span>
                            <Button variant="ghost" className="rest-hitdice-btn" aria-label={`Spend more d${size} Hit Dice`} disabled={spent === remaining} onClick={() => changeSpent(1)}>+</Button>
                            <span className="rest-hitdice-max">/ {remaining}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isSelf && resting && restType === 'long' && (
                  <p className={rationCount(character) ? 'rest-rations' : 'rest-rations rest-rations--none'}>
                    {rationCount(character)
                      ? `Eats a day's rations (${rationCount(character)} left)`
                      : 'No rations — you go hungry: no Exhaustion comes off, and you gain a level'}
                  </p>
                )}

                {isSelf && resting && restType === 'long' && hasOriginFeat(character, 'Crafter') && resourceCurrent(character, 'fastCrafting') > 0 && (
                  <div className="rest-feat-option">
                    <span className="rest-feat-option-label">Fast Craft</span>
                    <select className="rest-feat-select" value={craftedItem} onChange={e => setCraftedItem(e.target.value)}>
                      <option value="">— none —</option>
                      {FAST_CRAFTING_TABLE.map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                  </div>
                )}

                {isSelf && resting && hasOriginFeat(character, 'Musician') && resourceCurrent(character, 'musicianPerformance') > 0 && (
                  <div className="rest-feat-option">
                    <Button
                      variant="ghost"
                      className={`rest-toggle${grantInspiration ? ' rest-toggle--active' : ''}`}
                      onClick={() => setGrantInspiration(prev => !prev)}
                    >
                      Play Instrument (grant Inspiration)
                    </Button>
                  </div>
                )}
              </div>

              {!isSelf && <span className="rest-member-status">Sets their own</span>}
            </div>
          );
        })}
      </div>

      <div className="rest-footer">
        <Button onClick={handleStart} disabled={waiting}>
          {waiting ? 'Waiting for other players' : 'Start Rest'}
        </Button>
        {waiting && (
          <Button variant="outline" color="secondary" onClick={handleCancel} disabled={allCommitted}>
            Changed my mind
          </Button>
        )}
      </div>
    </div>
  );
}
