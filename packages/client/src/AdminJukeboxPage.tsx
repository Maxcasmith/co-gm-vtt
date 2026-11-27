import AdminPageShell from './AdminPageShell.tsx';
import JukeboxEditor from './JukeboxEditor.tsx';
import { adminTokenHeader } from './adminAuth.ts';

// The global playlist: every game's music unless its lobby Jukebox tab has edited that category.
export default function AdminJukeboxPage({ adminToken, onHome }: { adminToken: string; onHome: () => void }) {
  return (
    <AdminPageShell title="Jukebox" onHome={onHome}>
      <JukeboxEditor base="/api/music" headers={{ ...adminTokenHeader(adminToken) }} />
    </AdminPageShell>
  );
}
