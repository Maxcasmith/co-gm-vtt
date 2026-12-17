import { useEffect, useState, type ReactNode } from 'react';
import type { PlotHook, PuzzleTemplate } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { Button } from '../components/Button/Button.tsx';
import PoolEditor, { type PoolCall } from '../PoolEditor.tsx';
import { PLOT_HOOK_VIEW, PUZZLE_VIEW } from '../poolViews.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import QuestEditor from './QuestEditor.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The game's Quests and Plot Hooks area (or the VDM tagged in): the AI may write a quest. */
  aiOn: boolean;
  /** A quest opened from elsewhere (Folders, the graph, a record's link), until the editor has it open. */
  wanted?: string | null;
  onWantedOpen?: () => void;
  /** A questline saved, paid or deleted. */
  onSaved?: () => void;
  /** A saved quest's record, shown under it. */
  record?: (questId: string) => ReactNode;
}

type Pool = 'plot-hooks' | 'puzzle-templates';
type Tab = Pool | 'quests';
const TABS: { tab: Tab; label: string }[] = [{ tab: 'plot-hooks', label: 'Plot Hooks' }, { tab: 'quests', label: 'Quests' }, { tab: 'puzzle-templates', label: 'Puzzles' }];

/** The game's own copy of a pool (api coGm/catalogRoutes.ts). */
const gmPoolCall = (campaignId: string, pool: Pool, platform: Platform): PoolCall => (path, method, body) =>
  method === 'GET' ? gmFetch(campaignId, `${pool}${path}`, platform) : gmPost(campaignId, `${pool}${path}`, body ?? {}, platform, method);

/** The GM's catalog, on its own tab (docs/CO-GM.md, chunk 5a and Quests): Admin → Plot Hooks and Admin → Puzzles over this
 * game's own copy of each pool, which the VDM picks from when tagged in, and the game's questlines. */
export default function GmCatalog({ campaignId, platform, aiOn, ...quests }: Props) {
  const [tab, setTab] = useState<Tab>('plot-hooks');
  const { wanted } = quests;
  useEffect(() => { if (wanted) setTab('quests'); }, [wanted]);
  return (
    <section className="gm-panel" aria-label="Catalog">
      <h2 className="gm-panel-title">Plot Hooks, Quests & Puzzles</h2>
      <div className="gm-row" role="tablist">
        {TABS.map(t => (
          <Button key={t.tab} size="sm" variant={tab === t.tab ? 'fill' : 'ghost'} role="tab" aria-selected={tab === t.tab} onClick={() => setTab(t.tab)}>{t.label}</Button>
        ))}
      </div>
      {tab === 'quests' && <QuestEditor campaignId={campaignId} platform={platform} aiOn={aiOn} {...quests} />}
      {tab === 'plot-hooks' && <PoolEditor<PlotHook> key={tab} {...PLOT_HOOK_VIEW} call={gmPoolCall(campaignId, tab, platform)} />}
      {tab === 'puzzle-templates' && <PoolEditor<PuzzleTemplate> key={tab} {...PUZZLE_VIEW} call={gmPoolCall(campaignId, tab, platform)} />}
    </section>
  );
}
