import type { Campaign } from 'shared';
import './StatusDot.css';

const TITLES: Record<NonNullable<Campaign['worldStatus']>, string> = {
  building: 'Playable — the rest of the world is still being built',
  ready: 'World finished',
};

/** A generated campaign's world build: yellow while the background passes run, green once they're done. */
export function StatusDot({ status }: { status: Campaign['worldStatus'] }) {
  if (!status) return null;
  return <span className="status-dot" data-status={status} role="img" aria-label={TITLES[status]} title={TITLES[status]} />;
}
