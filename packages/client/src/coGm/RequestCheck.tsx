import { useState } from 'react';
import { ABILITY_NAMES, SKILL_ABILITY, type CheckRequest } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { PartyMember } from './AwardXp.tsx';

const ABILITIES = Object.values(ABILITY_NAMES);
const SKILLS = Object.keys(SKILL_ABILITY).sort();

/** Asks a player to roll. The GM then says how it went — there's no DC. */
export default function RequestCheck({ party, onRequest }: { party: PartyMember[]; onRequest: (req: CheckRequest) => void }) {
  const [player, setPlayer] = useState('');
  const [type, setType] = useState<CheckRequest['type']>('check');
  const [skill, setSkill] = useState('Perception');
  const who = player || party[0]?.name || '';
  const rolls = type === 'save' ? ABILITIES : [...SKILLS, ...ABILITIES];
  const roll = rolls.includes(skill) ? skill : rolls[0]!;

  return (
    <section className="gm-panel" aria-label="Request a check">
      <h2 className="gm-panel-title">Request a Check</h2>
      <div className="gm-row">
        <select className="modal-input" aria-label="Player" value={who} onChange={e => setPlayer(e.target.value)}>
          {party.map(m => <option key={m.id} value={m.name}>{m.name}</option>)}
        </select>
        <label className="gm-check"><input type="radio" name="gm-roll-type" checked={type === 'check'} onChange={() => setType('check')} /> Check</label>
        <label className="gm-check"><input type="radio" name="gm-roll-type" checked={type === 'save'} onChange={() => setType('save')} /> Save</label>
      </div>
      <div className="gm-row">
        <select className="modal-input" aria-label="Roll" value={roll} onChange={e => setSkill(e.target.value)}>
          {rolls.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <Button disabled={!who} onClick={() => onRequest({ player: who, skill: roll, type })}>Ask</Button>
      </div>
    </section>
  );
}
