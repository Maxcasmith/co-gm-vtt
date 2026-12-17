import { useState } from 'react';
import { DIFFICULTY_LABELS, GM_DIFFICULTIES, type GmDifficulty } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import type { useEncounterDesign } from './useEncounterDesign.ts';
import PurseBar from './PurseBar.tsx';
import NumberField from './NumberField.tsx';
import UnitEditor from './UnitEditor.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The designer's state: the page holds it, so the folder tree can open an encounter in it. */
  d: ReturnType<typeof useEncounterDesign>;
  ai: { encounters: boolean; portraits: boolean };
  /** A save or delete: the sidebar's list of encounters to fight fetches again. */
  onSaved: () => void;
}

/** Most bodies of one kind (api coGm/encounterPrice.ts MAX_BODIES). */
const MAX_COUNT = 30;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Encounter Design (docs/CO-GM.md): the left column is the encounter — its purse against the party, its name, its
 * creatures and how many of each; the right is the creature open, bought out of its own purse. Both purses scale with
 * the difficulty, and neither is a limit.
 */
export default function EncounterDesign({ campaignId, platform, d, ai, onSaved }: Props) {
  const [idea, setIdea] = useState('');
  const enc = d.encounter;
  const price = d.price;

  return (
    <div className="gm-encounter-design">
      <section className="gm-panel" aria-label="Encounter">
        <h2 className="gm-panel-title">Encounter Design</h2>
        {d.error && <p className="gm-refusal" role="alert">{d.error}</p>}
        {d.busy && <p className="gm-hint">Working…</p>}
        <div className="gm-row">
          <label className="gm-field">Load encounter
            <select className="modal-input" value={enc.id} onChange={e => (e.target.value ? d.load(e.target.value) : d.newEncounter())}>
              <option value="">New</option>
              {d.entries.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <label className="gm-field">Encounter name
            <input className="modal-input" maxLength={80} placeholder="Ambush at the ford" value={enc.name} onChange={e => d.setName(e.target.value)} />
          </label>
        </div>
        <div className="gm-row">
          <label className="gm-field">Difficulty
            <select className="modal-input" value={enc.difficulty} onChange={e => d.setDifficulty(e.target.value as GmDifficulty)}>
              {GM_DIFFICULTIES.map(t => <option key={t} value={t}>{DIFFICULTY_LABELS[t]}</option>)}
            </select>
          </label>
          <label className="gm-field">Price against
            <select className="modal-input" value={enc.party.kind === 'all' ? '' : enc.party.track}
              onChange={e => d.setParty(e.target.value ? { kind: 'group', track: e.target.value } : { kind: 'all' })}>
              <option value="">The whole party</option>
              {d.groups.map(g => <option key={g.track} value={g.track}>{`${capital(g.track)} group (${g.members.join(', ')})`}</option>)}
            </select>
          </label>
        </div>
        {ai.encounters && (
          <div className="gm-row">
            <label className="gm-field">Idea for the AI
              <input className="modal-input" maxLength={1000} placeholder="Who the party meets, and where" value={idea} onChange={e => setIdea(e.target.value)} />
            </label>
            <Button size="sm" variant="outline" color="secondary" disabled={!!d.busy} onClick={() => d.generateEncounter(idea)}>AI: Generate Encounter</Button>
          </div>
        )}
        <div className="gm-row">
          <Button size="sm" disabled={!enc.name.trim() || !!d.busy} onClick={d.calculate}>Calculate Budget</Button>
          {price ? <PurseBar label="Encounter budget" budget={price.budget} spent={price.spent} /> : <span className="gm-hint">Encounter budget: not calculated</span>}
        </div>
        {price && <p className="gm-hint">{`Plays as ${price.lands === 'trivial' ? 'trivial' : DIFFICULTY_LABELS[price.lands]} for ${price.partySize} hero${price.partySize === 1 ? '' : 'es'}`}</p>}

        <ul className="gm-unit-list" aria-label="Monsters">
          {enc.units.length === 0 && <li className="gm-hint">No monsters yet</li>}
          {enc.units.map(u => (
            <li key={u.id}>
              <button type="button" className="gm-unit-row" aria-current={d.unit?.id === u.id} onClick={() => d.select(u.id)}>
                <span>{`${u.base.name}${u.boss ? ' (boss)' : ''}`}</span>
              </button>
              {/* A boss is always one of it. */}
              {u.boss
                ? <span className="gm-unit-count">×1</span>
                : <label className="gm-unit-count">×<NumberField label={`How many ${u.base.name}`} value={u.count} min={1} max={MAX_COUNT} onChange={n => d.setCount(u.id, n)} /></label>}
            </li>
          ))}
        </ul>
        <div className="gm-row">
          <Button size="sm" variant="outline" disabled={!!d.busy} onClick={d.addUnit}>Add</Button>
          <Button size="sm" disabled={!enc.name.trim() || !enc.units.length || !!d.busy} onClick={() => { void d.save().then(onSaved); }}>Save Encounter</Button>
          {enc.id && <Button size="sm" variant="outline" color="danger" disabled={!!d.busy} onClick={() => { void d.remove().then(onSaved); }}>Delete Encounter</Button>}
        </div>
      </section>
      {d.unit
        ? <UnitEditor key={d.unit.id} d={d} unit={d.unit} campaignId={campaignId} platform={platform} ai={ai} />
        : <p className="gm-hint gm-unit-empty">Pick a monster in the list, or Add one.</p>}
    </div>
  );
}
