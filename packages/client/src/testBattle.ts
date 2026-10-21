import type { TestBattleTeam } from 'shared';

export const API = `http://${window.location.hostname}:3001`;
export const RUN_PREFIX = 'test-battle-run-';
export const ROSTER_ID = 'test-battle-roster';
export const TEST_BATTLE_HOME = '/admin/test-battle';

const TEAMS_KEY = 'vtt-test-battle-teams';
const BOSS_KEY = 'vtt-test-battle-boss';

export const isTestBattleRun = (campaignId: string): boolean => campaignId.startsWith(RUN_PREFIX);

export function readTeams(): TestBattleTeam[] {
  try {
    const raw = localStorage.getItem(TEAMS_KEY);
    return raw ? JSON.parse(raw) as TestBattleTeam[] : [];
  } catch { return []; }
}

export function writeTeams(teams: TestBattleTeam[]): void {
  try { localStorage.setItem(TEAMS_KEY, JSON.stringify(teams)); } catch { /* storage blocked — teams last until the page closes */ }
}

/** The boss picked on the page ('' = none) — sent with the teams when the fight starts. */
export function readBossId(): string {
  try { return localStorage.getItem(BOSS_KEY) ?? ''; } catch { return ''; }
}

export function writeBossId(id: string): void {
  try { localStorage.setItem(BOSS_KEY, id); } catch { /* storage blocked — the pick lasts until the page closes */ }
}

/** Bins the skeleton campaign and goes back to the Test Battle page. */
export async function leaveTestBattle(campaignId: string): Promise<void> {
  try { await fetch(`${API}/api/test-battle/session/${campaignId}`, { method: 'DELETE' }); } catch { /* swept the next time a session is made */ }
  window.location.href = TEST_BATTLE_HOME;
}
