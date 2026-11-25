import LoadingShowcase from './LoadingShowcase.tsx';

interface Props {
  visible: boolean;
  generating?: boolean;
  /** Says something else than the map's own loading line (the climax being written). */
  message?: string;
}

// Reuses EncounterLoadingOverlay's CSS (encounter-loading.css) — same full-screen spinner
// treatment, just a different message and no delayed-dismiss sequencing (visible is driven
// directly by GamePage's mapLoading, no need to animate a hold-then-fade).
export default function DungeonLoadingOverlay({ visible, generating, message }: Props) {
  if (!visible) return null;
  return (
    <div className="encounter-overlay">
      <div className="encounter-overlay-content">
        <div className="encounter-spinner" />
        <p className="encounter-stage">{message ?? (generating ? 'Generating dungeon…' : 'Loading dungeon…')}</p>
        <LoadingShowcase kind="dungeon" />
      </div>
    </div>
  );
}
