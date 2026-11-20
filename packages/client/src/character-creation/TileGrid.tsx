import type { ReactNode } from 'react';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import './TileGrid.css';

export interface TileGridItem {
  id: string;
  name: string;
  /** Extra line(s) under the name — tags, subtitles. */
  meta?: ReactNode;
  /** Still clickable, just visually de-emphasised (e.g. a spell pool that's already full). */
  dimmed?: boolean;
  /** Colours the tile's left border — one of the `data-accent` keys in TileGrid.css. */
  accent?: string;
  /** Pinned to the tile's top-right corner — a lock, a count. */
  badge?: ReactNode;
  /** Shown above the name (a class icon). */
  icon?: ReactNode;
  /** Hover text — the full description when the tile only has room for a name. */
  tooltip?: string;
}

interface Props {
  items: TileGridItem[];
  /** One id for single-select grids, or every selected id for multi-select ones. */
  selectedId: string | string[];
  onSelect: (id: string) => void;
  /** Pointer or keyboard focus landing on a tile — e.g. to preview its details before picking. */
  onHover?: (id: string) => void;
  /** Double click on a tile — e.g. to pin its details. The two clicks still reach onSelect first. */
  onDoubleClick?: (id: string) => void;
}

export default function TileGrid({ items, selectedId, onSelect, onHover, onDoubleClick }: Props) {
  const selected = Array.isArray(selectedId) ? selectedId : [selectedId];
  return (
    <div className="tile-grid">
      {items.map(item => {
        const on = selected.includes(item.id);
        return (
        <Tooltip as={Button} text={item.tooltip}
          key={item.id}
          variant="ghost"
          aria-pressed={on}
          className={`tile-grid-item ${on ? 'tile-grid-item--selected' : ''} ${item.dimmed ? 'tile-grid-item--dimmed' : ''}`}
          data-accent={item.accent}
          onClick={() => onSelect(item.id)}
          onDoubleClick={onDoubleClick && (() => onDoubleClick(item.id))}
          onMouseEnter={onHover && (() => onHover(item.id))}
          onFocus={onHover && (() => onHover(item.id))}
        >
          {on && <span className="tile-grid-item-check" aria-hidden="true">✓</span>}
          {item.icon && <span className="tile-grid-item-icon" aria-hidden="true">{item.icon}</span>}
          <span className="tile-grid-item-name">{item.name}</span>
          {item.meta}
          {item.badge && <span className="tile-grid-item-badge">{item.badge}</span>}
        </Tooltip>
        );
      })}
    </div>
  );
}
