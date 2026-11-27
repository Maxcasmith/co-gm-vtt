import AdminPageShell from './AdminPageShell.tsx';
import BestiaryTab from './BestiaryTab.tsx';

interface Props {
  adminToken: string;
  onHome: () => void;
}

export default function AdminBestiaryPage({ adminToken, onHome }: Props) {
  return (
    <AdminPageShell title="Bestiary" onHome={onHome}>
      <BestiaryTab adminToken={adminToken} />
    </AdminPageShell>
  );
}
