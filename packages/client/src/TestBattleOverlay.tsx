import { useState } from 'react';
import { Button } from './components/Button/Button.tsx';
import { API, leaveTestBattle, readBossId, readTeams } from './testBattle.ts';
import './styles/test-battle.css';

/** Admin Test Battle: the blank stage before a fight — the sheet, inventory and level-up all work behind it. */
export default function TestBattleOverlay({ campaignId }: { campaignId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function startFight() {
    setBusy(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/test-battle/session/${campaignId}/fight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teams: readTeams(), bossId: readBossId() }),
      });
      const data = await r.json() as { error?: string };
      if (!r.ok) throw new Error(data.error ?? 'Could not start the fight');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the fight');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="test-battle-stage">
      <div className="test-battle-stage-actions">
        <Button size="lg" onClick={startFight} disabled={busy}>{busy ? 'Starting…' : 'Start fight'}</Button>
        <Button size="lg" variant="outline" color="secondary" onClick={() => void leaveTestBattle(campaignId)}>Leave</Button>
      </div>
      {error && <p className="test-battle-error">{error}</p>}
    </div>
  );
}
