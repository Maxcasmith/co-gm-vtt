import AdminPageShell from './AdminPageShell.tsx';
import JukeboxEditor from './JukeboxEditor.tsx';

// The global playlist: every game's music unless its lobby Jukebox tab has edited that category.
export default function AdminJukeboxPage({ password, onHome }: { password: string; onHome: () => void }) {
  return (
    <AdminPageShell title="Jukebox" onHome={onHome}>
      <JukeboxEditor base="/api/music" headers={{ 'x-admin-password': password }} />
    </AdminPageShell>
  );
}
