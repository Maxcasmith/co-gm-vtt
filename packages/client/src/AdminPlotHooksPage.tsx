import AdminPageShell from './AdminPageShell.tsx';
import PlotHooksTab from './PlotHooksTab.tsx';

interface Props {
  adminToken: string;
  onHome: () => void;
}

export default function AdminPlotHooksPage({ adminToken, onHome }: Props) {
  return (
    <AdminPageShell title="Plot Hooks" onHome={onHome}>
      <PlotHooksTab adminToken={adminToken} />
    </AdminPageShell>
  );
}
