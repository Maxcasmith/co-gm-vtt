import { useCallback, useEffect, useState } from 'react';
import { CLASSES, PICKABLE_ROLES } from 'shared';
import type { Character, EnemyRole, TestBattleTeam } from 'shared';
import { Button } from './components/Button/Button.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import { API, ROSTER_ID, readBossId, readTeams, writeBossId, writeTeams } from './testBattle.ts';
import { saveCreatedLogin } from './login.ts';
import './styles/test-battle.css';
import { genId } from './genId.ts';

type PartyMember = Pick<Character, 'id' | 'name' | 'tokenPath' | 'class' | 'level'>;
interface BossEntry { id: string; name: string; cr: number; generated: boolean }

const STAGES: Record<string, string> = { concept: 'Conceiving the boss…', stats: 'Writing its stat block…', kit: 'Giving it its boss kit…' };

function newTeam(): TestBattleTeam {
  return { id: genId(), counts: {} };
}

/** Lines of an NDJSON response as they arrive. */
async function* ndjson(r: Response): AsyncGenerator<Record<string, unknown>> {
  const reader = r.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as Record<string, unknown>;
    if (done) return;
  }
}

export default function AdminTestBattlePage({ onHome }: { onHome: () => void }) {
  const [party, setParty] = useState<PartyMember[]>([]);
  const [heroes, setHeroes] = useState<string[]>([]);
  const [bosses, setBosses] = useState<BossEntry[]>([]);
  const [teams, setTeams] = useState<TestBattleTeam[]>(readTeams);
  const [bossId, setBossId] = useState(readBossId);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [quickClass, setQuickClass] = useState<string>(CLASSES[0] ?? '');
  const [premade, setPremade] = useState('');
  const [idea, setIdea] = useState('');
  const [stage, setStage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadRoster = useCallback(() => {
    fetch(`${API}/api/test-battle/roster`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
      .then((d: { party: PartyMember[] }) => setParty(d.party))
      .catch(() => setError('Could not load the roster'));
  }, []);
  const loadPremades = useCallback(() => {
    fetch(`${API}/api/test-battle/premades`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
      .then((d: { heroes: string[]; bosses: BossEntry[] }) => { setHeroes(d.heroes); setBosses(d.bosses); setPremade(p => p || (d.heroes[0] ?? '')); })
      .catch(() => setError('Could not load the premades'));
  }, []);
  useEffect(loadRoster, [loadRoster]);
  useEffect(loadPremades, [loadPremades]);

  // Quick party / quick add: ready-made level 1 characters, no journey. `classes` omitted = the default four.
  async function quickAdd(classes?: string[]) {
    await fetch(`${API}/api/test-battle/quick-party`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(classes ? { classes } : {}),
    });
    loadRoster();
  }

  async function addPremade() {
    setError('');
    const r = await fetch(`${API}/api/test-battle/roster/premade`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: premade }) });
    if (!r.ok) setError(((await r.json()) as { error?: string }).error ?? 'Could not add them');
    loadRoster();
  }

  async function removeMember(id: string) {
    await fetch(`${API}/api/test-battle/roster/${id}`, { method: 'DELETE' });
    loadRoster();
  }

  const updateTeams = useCallback((next: TestBattleTeam[]) => { setTeams(next); writeTeams(next); }, []);
  const pickBoss = useCallback((id: string) => { setBossId(id); writeBossId(id); }, []);

  function setCount(teamId: string, role: EnemyRole, count: number) {
    updateTeams(teams.map(t => t.id === teamId ? { ...t, counts: { ...t.counts, [role]: Math.max(0, Math.min(20, count || 0)) } } : t));
  }

  // Made the way a dungeon makes its boss; streamed stage by stage, then saved to the list and picked.
  async function generateBoss() {
    setBusy(true);
    setError('');
    setStage('concept');
    try {
      const partyLevel = Math.round(party.reduce((sum, m) => sum + (m.level ?? 1), 0) / (party.length || 1));
      const r = await fetch(`${API}/api/test-battle/bosses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idea, partySize: party.length || 4, partyLevel }),
      });
      for await (const line of ndjson(r)) {
        if (typeof line.stage === 'string') setStage(line.stage);
        if (typeof line.error === 'string') throw new Error(line.error);
        if (line.boss) { pickBoss((line.boss as BossEntry).id); setIdea(''); }
      }
      loadPremades();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate a boss');
    } finally {
      setStage('');
      setBusy(false);
    }
  }

  async function deleteBoss(id: string) {
    await fetch(`${API}/api/test-battle/bosses/${id}`, { method: 'DELETE' });
    if (bossId === id) pickBoss('');
    loadPremades();
  }

  async function enterStage() {
    setBusy(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/test-battle/session`, { method: 'POST' });
      const d = await r.json() as { error?: string; campaignId: string; characterId: string; name: string; portraitPath: string; token: string };
      if (!r.ok) throw new Error(d.error ?? 'Could not open the stage');
      saveCreatedLogin(d.campaignId, { id: d.characterId, name: d.name, portraitPath: d.portraitPath }, d.token);
      window.location.href = `/${d.campaignId}/game`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the stage');
      setBusy(false);
    }
  }

  const boss = bosses.find(b => b.id === bossId);
  const enemyCount = teams.reduce((sum, t) => sum + Object.values(t.counts).reduce((a, n) => a + (n ?? 0), 0), 0) + (boss ? 1 : 0);

  return (
    <AdminPageShell title="Test Battle" onHome={onHome}>
      <div className="test-battle-layout">
        <section className="admin-table-card test-battle-column">
          <h2 className="test-battle-heading">Party</h2>
          <div className="test-battle-party">
            {party.length === 0 && <p className="test-battle-empty">No one yet — fill the party below.</p>}
            {party.map(m => {
              const tokenId = m.tokenPath ? (m.tokenPath.split('/')[1] ?? m.id) : m.id;
              return (
                <div key={m.id} className="test-battle-member">
                  {broken.has(m.id)
                    ? <div className="test-battle-token-img">{m.name[0]?.toUpperCase()}</div>
                    : <img className="test-battle-token-img" src={`${API}/api/campaigns/${ROSTER_ID}/party/${tokenId}/token`} alt={m.name} onError={() => setBroken(prev => new Set(prev).add(m.id))} />}
                  <div className="test-battle-member-text">
                    <strong>{m.name}</strong>
                    <span>{m.class} {m.level ?? 1}{heroes.includes(m.name) && <span className="test-battle-badge">hard to kill</span>}</span>
                  </div>
                  <Button variant="ghost" color="danger" size="sm" onClick={() => void removeMember(m.id)}>Remove</Button>
                </div>
              );
            })}
          </div>

          <div className="test-battle-adders">
            <div className="test-battle-row">
              <span className="test-battle-label">Auto fill</span>
              <Button variant="outline" size="sm" onClick={() => void quickAdd()}>Quick party</Button>
              <select className="modal-input test-battle-select" value={quickClass} onChange={e => setQuickClass(e.target.value)}>
                {CLASSES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <Button variant="outline" size="sm" onClick={() => void quickAdd([quickClass])}>Add</Button>
            </div>
            <div className="test-battle-row">
              <span className="test-battle-label">Premade</span>
              <select className="modal-input test-battle-select" value={premade} onChange={e => setPremade(e.target.value)}>
                {heroes.map(h => <option key={h} value={h}>{h}</option>)}
              </select>
              <Button variant="outline" size="sm" onClick={() => void addPremade()} disabled={!premade}>Add</Button>
            </div>
            <div className="test-battle-row">
              <span className="test-battle-label">Your own</span>
              <Button variant="outline" size="sm" navigate="/test-battle/player/create">Create a character</Button>
            </div>
          </div>
        </section>

        <section className="admin-table-card test-battle-column">
          <h2 className="test-battle-heading">Enemies</h2>

          <div className="test-battle-boss">
            <h3 className="test-battle-subheading">Boss</h3>
            <div className="test-battle-row">
              <select className="modal-input test-battle-select test-battle-grow" value={bossId} onChange={e => pickBoss(e.target.value)}>
                <option value="">No boss</option>
                {bosses.map(b => <option key={b.id} value={b.id}>{b.name} (CR {b.cr}){b.generated ? ' — generated' : ''}</option>)}
              </select>
              {boss?.generated && <Button variant="ghost" color="danger" size="sm" onClick={() => void deleteBoss(boss.id)}>Delete</Button>}
            </div>
            <div className="test-battle-row">
              <input className="modal-input test-battle-grow" placeholder="Generate one: an idea, or leave blank" value={idea} onChange={e => setIdea(e.target.value)} disabled={busy} />
              <Button variant="outline" size="sm" onClick={() => void generateBoss()} disabled={busy}>Generate</Button>
            </div>
            {stage && <p className="test-battle-stage-note">{STAGES[stage] ?? stage}</p>}
            {boss && <p className="test-battle-empty">{boss.name} fights with {teams.length ? 'Team 1' : 'no one — alone'}.</p>}
          </div>

          {teams.map((team, i) => (
            <div key={team.id} className="test-battle-team">
              <div className="test-battle-team-head">
                <h3 className="test-battle-subheading">Team {i + 1}</h3>
                <Button variant="ghost" color="danger" size="sm" onClick={() => updateTeams(teams.filter(t => t.id !== team.id))}>Remove</Button>
              </div>
              <div className="test-battle-roles">
                {PICKABLE_ROLES.map(role => (
                  <label key={role} className="test-battle-role">
                    <span>{role}</span>
                    <input
                      className="modal-input test-battle-count"
                      type="number"
                      min={0}
                      max={20}
                      value={team.counts[role] ?? 0}
                      onChange={e => setCount(team.id, role, e.target.valueAsNumber)}
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div><Button variant="outline" size="sm" onClick={() => updateTeams([...teams, newTeam()])}>Add team</Button></div>
        </section>
      </div>

      <div className="test-battle-fight">
        {error && <p className="test-battle-error">{error}</p>}
        <span className="test-battle-summary">{party.length} {party.length === 1 ? 'hero' : 'heroes'} vs {enemyCount} {enemyCount === 1 ? 'enemy' : 'enemies'}</span>
        <Button size="lg" onClick={() => void enterStage()} disabled={busy || !party.length || !enemyCount}>{busy && !stage ? 'Opening…' : 'FIGHT'}</Button>
      </div>
    </AdminPageShell>
  );
}
