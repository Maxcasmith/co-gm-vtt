import type { PuzzleTemplate } from 'shared';
import AdminPageShell from './AdminPageShell.tsx';
import PoolEditor from './PoolEditor.tsx';
import { PUZZLE_VIEW, adminPoolCall } from './poolViews.tsx';

interface Props {
  adminToken: string;
  onHome: () => void;
}

/** The puzzle pool (api dungeon/puzzlePool.ts) — write a puzzle you ran; it's stripped into a template that dungeon
 * generation dresses for each place. Same screen as the plot hook pool (PoolEditor.tsx). */
export default function AdminPuzzlesPage({ adminToken, onHome }: Props) {
  return (
    <AdminPageShell title="Puzzles" onHome={onHome}>
      <PoolEditor<PuzzleTemplate> {...PUZZLE_VIEW} call={adminPoolCall(adminToken, 'puzzle-templates')} />
    </AdminPageShell>
  );
}
