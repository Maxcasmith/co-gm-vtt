import { Button } from './components/Button/Button.tsx';
import { TileButton } from './components/TileButton/TileButton.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import type { AdminTab } from './AdminLayout.tsx';
import { useAppMeta } from './AppMetaContext.tsx';

interface Tile { tab: AdminTab; label: string; sigil: string; description: string }

const TILES: Tile[] = [
  { tab: 'campaigns', label: 'Campaigns', sigil: '⚔', description: 'Running games — erase chat/session history, save as adventure, delete.' },
  { tab: 'saved-adventures', label: 'Saved Adventures', sigil: '💾', description: 'Reusable templates saved from past campaigns — delete.' },
  { tab: 'modules', label: 'Adventure Modules', sigil: '📜', description: 'Uploaded modules ready to play from.' },
  { tab: 'content-sources', label: 'Content Sources', sigil: '📚', description: 'Which rulebooks players pick from — the SRD always, the rest by choice.' },
  { tab: 'tiles', label: 'Tiles', sigil: '🧱', description: 'Generated dungeon tilesets.' },
  { tab: 'props', label: 'Props', sigil: '🗝️', description: 'Generated dungeon prop sprites.' },
  { tab: 'icons', label: 'Icons', sigil: '🖼️', description: 'Item and ability icon frames.' },
  { tab: 'items', label: 'Items', sigil: '🎒', description: 'Shop items and combat abilities — audit and generate icons.' },
  { tab: 'bestiary', label: 'Bestiary', sigil: '🐉', description: 'Generated creature portraits and stat blocks.' },
  { tab: 'faces', label: 'NPC Faces', sigil: '🎭', description: 'Face sets per species and gender — friendly NPC tokens.' },
  { tab: 'jukebox', label: 'Jukebox', sigil: '🎵', description: 'Default songs per music category — battle, boss, exploration and more.' },
  { tab: 'loading', label: 'Loading Screens', sigil: '⏳', description: 'Tips and art shown while dungeons and encounters load.' },
  { tab: 'plot-hooks',label: 'Plot Hooks', sigil: '📖', description: 'The pool of reusable plot hooks.' },
  { tab: 'puzzles', label: 'Puzzles', sigil: '🧩', description: 'The pool of reusable dungeon puzzles.' },
  { tab: 'storyboards', label: 'Storyboards', sigil: '🎬', description: 'Test opening scripts, shot directions, and cuts.' },
  { tab: 'test-battle', label: 'Test Battle', sigil: '🗡️', description: 'Throwaway fights against generic enemies — development only.' },
  { tab: 'workflows', label: 'AI Workflows', sigil: '🔮', description: 'Model chains and voices per AI feature, plus provider API keys.' },
];

interface Props {
  onNavigate: (tab: AdminTab) => void;
  onOpenSettings: () => void;
}

export default function AdminHomePage({ onNavigate, onOpenSettings }: Props) {
  const { isDev } = useAppMeta();
  return (
    <AdminPageShell
      title="Admin"
      homeLabel="← Site Home"
      onHome={() => { window.location.href = '/'; }}
      actions={<Button variant="outline" color="secondary" onClick={onOpenSettings}>Settings</Button>}
    >
      <div className="admin-tile-grid">
        {TILES.filter(t => t.tab !== 'test-battle' || isDev).map(t => (
          <TileButton
            key={t.tab}
            sigil={t.sigil}
            label={t.label}
            description={t.description}
            onClick={() => onNavigate(t.tab)}
          />
        ))}
      </div>
    </AdminPageShell>
  );
}
