import { useCallback, useEffect, useState } from 'react';
import { CLASSES, ENEMY_ROLES } from 'shared';
import type { Character, EnemyRole, TestBattleTeam } from 'shared';
import { Button } from './components/Button/Button.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import { API, ROSTER_ID, readTeams, writeTeams } from './testBattle.ts';
import { saveCreatedLogin } from './login.ts';
import './styles/test-battle.css';
import { genId } from './genId.ts';

type PartyMember = Pick<Character, 'id' | 'name' | 'tokenPath'>;

function newTeam(): TestBattleTeam {
  return { id: genId(), counts: {} };
}

export default function AdminTestBattlePage({ onHome }: { onHome: () => void }) {
  const [party, setParty] = useState<PartyMember[]>([]);
  const [teams, setTeams] = useState<TestBattleTeam[]>(readTeams);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [quickClass, setQuickClass] = useState<string>(CLASSES[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadRoster = useCallback(() => {
    fetch(`${API}/api/test-battle/roster`)
      .then(r => r.json())
      .then((d: { party: PartyMember[] }) => setParty(d.party))
      .catch(() => setError('Could not load the roster'));
  }, []);
  useEffect(loadRoster, [loadRoster]);

  // Quick party / quick add: ready-made level 1 characters, no journey. `classes` omitted = the default four.
  async function quickAdd(classes?: string[]) {
    await fetch(`${API}/api/test-battle/quick-party`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(classes ? { classes } : {}),
    });
    loadRoster();
  }

  async function removeMember(id: string) {
    await fetch(`${API}/api/test-battle/roster/${id}`, { method: 'DELETE' });
    loadRoster();
  }

  const updateTeams = useCallback((next: TestBattleTeam[]) => { setTeams(next); writeTeams(next); }, []);

  function setCount(teamId: string, role: EnemyRole, count: number) {
    updateTeams(teams.map(t => t.id === teamId ? { ...t, counts: { ...t.counts, [role]: Math.max(0, Math.min(20, count || 0)) } } : t));
  }

  // `boss-session`: Gia, very hard to kill, against Castle Black's Count — the roster and teams aren't used.
  async function enterStage(kind: 'session' | 'boss-session' = 'session') {
    setBusy(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/test-battle/${kind}`, { method: 'POST' });
      const d = await r.json() as { error?: string; campaignId: string; characterId: string; name: string; portraitPath: string; token: string };
      if (!r.ok) throw new Error(d.error ?? 'Could not open the stage');
      saveCreatedLogin(d.campaignId, { id: d.characterId, name: d.name, portraitPath: d.portraitPath }, d.token);
      window.location.href = `/${d.campaignId}/game`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the stage');
      setBusy(false);
    }
  }

  return (
    <AdminPageShell title="Test Battle" onHome={onHome}>
      <div className="test-battle-body">
        <section className="test-battle-party">
          {party.map(m => {
            const tokenId = m.tokenPath ? (m.tokenPath.split('/')[1] ?? m.id) : m.id;
            return (
              <div key={m.id} className="test-battle-token">
                {broken.has(m.id)
                  ? <div className="test-battle-token-img">{m.name[0]?.toUpperCase()}</div>
                  : <img className="test-battle-token-img" src={`${API}/api/campaigns/${ROSTER_ID}/party/${tokenId}/token`} alt={m.name} onError={() => setBroken(prev => new Set(prev).add(m.id))} />}
                <span>{m.name}</span>
                <Button variant="ghost" color="danger" size="sm" onClick={() => void removeMember(m.id)}>Remove</Button>
              </div>
            );
          })}
          <Button variant="outline" navigate="/test-battle/player/create">Add character</Button>
          <Button variant="outline" onClick={() => void quickAdd()}>Quick party</Button>
          <select className="modal-input test-battle-class" value={quickClass} onChange={e => setQuickClass(e.target.value)}>
            {CLASSES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <Button variant="outline" onClick={() => void quickAdd([quickClass])}>Quick add</Button>
        </section>

        <hr />

        <section className="test-battle-body">
          {teams.map((team, i) => (
            <div key={team.id} className="test-battle-team">
              <div className="test-battle-team-head">
                <strong>Team {i + 1}</strong>
                <span className="test-battle-team-id">{team.id}</span>
                <Button variant="ghost" color="danger" size="sm" onClick={() => updateTeams(teams.filter(t => t.id !== team.id))}>Remove</Button>
              </div>
              <table className="test-battle-roles">
                <thead><tr>{ENEMY_ROLES.map(role => <th key={role}>{role}</th>)}</tr></thead>
                <tbody>
                  <tr>
                    {ENEMY_ROLES.map(role => (
                      <td key={role}>
                        <input
                          className="modal-input test-battle-count"
                          type="number"
                          min={0}
                          max={20}
                          value={team.counts[role] ?? 0}
                          onChange={e => setCount(team.id, role, e.target.valueAsNumber)}
                        />
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
          <div><Button variant="outline" onClick={() => updateTeams([...teams, newTeam()])}>Add team</Button></div>
        </section>

        {error && <p className="test-battle-error">{error}</p>}
        <div>
          <Button size="lg" onClick={() => void enterStage()} disabled={busy || !party.length}>{busy ? 'Opening…' : 'FIGHT'}</Button>
          <Button size="lg" variant="outline" onClick={() => void enterStage('boss-session')} disabled={busy}>Boss test: Gia vs the Count</Button>
        </div>
      </div>
    </AdminPageShell>
  );
}
