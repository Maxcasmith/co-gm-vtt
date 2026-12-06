import type { PlotHook } from 'shared';
import PoolEditor from './PoolEditor.tsx';
import { PLOT_HOOK_VIEW, adminPoolCall } from './poolViews.tsx';

interface PlotHooksTabProps {
  adminToken: string;
}

export default function PlotHooksTab({ adminToken }: PlotHooksTabProps) {
  return <PoolEditor<PlotHook> {...PLOT_HOOK_VIEW} call={adminPoolCall(adminToken, 'plot-hooks')} />;
}
