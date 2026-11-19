import type { Campaign } from 'shared';
import './StatusDot.css';
import { Tooltip } from '../Tooltip/Tooltip.tsx';

const TITLES: Record<NonNullable<Campaign['worldStatus']>, string> = {
  pending: 'Not ready yet — being generated',
  failed: 'Generation failed — retry from the lobby',
  building: 'Playable — the rest of the world is still being built',
  ready: 'World finished',
};

/** A generated game's build: red until it's playable (or when that failed), yellow while a
 * campaign's background passes run, green once it's all done. */
export function StatusDot({ status }: { status: Campaign['worldStatus'] }) {
  if (!status) return null;
  return <Tooltip as="span" text={TITLES[status]} className="status-dot" data-status={status} role="img" aria-label={TITLES[status]} />;
}
