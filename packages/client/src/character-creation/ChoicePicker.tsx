import { useState, type ReactNode } from 'react';
import { Button } from '../components/Button/Button.tsx';
import TileGrid from './TileGrid.tsx';

// disabledReason: shown muted and previewable, but can't be picked (an invocation's unmet prerequisite).
// group: heading it's listed under (a feat's category) — options with one render as collapsible groups.
export interface ChoiceOption { name: string; description: string; disabledReason?: string; group?: string }

interface Props {
  title: string;
  options: ChoiceOption[];
  selected: string[];
  max?: number; // omit for single-select (always overwrites, no deselect)
  onToggle: (name: string) => void;
  grid?: boolean; // tiles in columns for long lists (level-up)
  /** Picks from icon tiles instead of a list, each showing this icon (level-up subclasses with their class's emblem). */
  tileIcon?: ReactNode;
}

export default function ChoicePicker({ title, options, selected, max, onToggle, grid, tileIcon }: Props) {
  const [preview, setPreview] = useState(options[0]?.name ?? '');
  const active = options.find(o => o.name === preview) ?? options[0];

  function handleClick(opt: ChoiceOption) {
    setPreview(opt.name);
    if (!opt.disabledReason) onToggle(opt.name);
  }

  const groups = [...new Set(options.flatMap(o => (o.group ? [o.group] : [])))];
  const listClass = `choice-list${grid && !groups.length ? ' choice-list--grid' : ''}`;
  const renderItems = (items: ChoiceOption[]) => items.map(opt => {
    const isMine = selected.includes(opt.name);
    const isFull = (max !== undefined && !isMine && selected.length >= max) || !!opt.disabledReason;
    return (
      <Button
        key={opt.name}
        variant="ghost"
        className={`choice-item${isMine ? ' choice-item--active' : ''}${opt.name === active?.name ? ' choice-item--preview' : ''}${isFull ? ' choice-item--full' : ''}`}
        onClick={() => handleClick(opt)}
      >
        <span className="choice-check">{isMine ? '✓' : ''}</span>
        <span className="choice-name">{opt.name}</span>
      </Button>
    );
  });
  const header = (
    <div className="skill-picker-header">
      <span className="settings-section-title">{title}</span>
      {max !== undefined && (
        <span className={`skill-tab-count ${selected.length === max ? 'skill-tab-count--full' : ''}`}>
          {selected.length}/{max}
        </span>
      )}
    </div>
  );
  const info = active && (
    <div className="choice-info">
      <p className="choice-info-name">{active.name}</p>
      {active.disabledReason && <p className="choice-info-req">{active.disabledReason}</p>}
      <p className="choice-info-desc">{active.description}</p>
    </div>
  );

  // Grouped options (feats by category, Skilled's skills and tools): accordions on the left, the previewed option's details on the right.
  if (groups.length) {
    return (
      <div className="choice-split">
        <div className="choice-split-groups">
          {header}
          {groups.map((group, i) => {
            const items = options.filter(o => o.group === group);
            const picked = items.some(o => selected.includes(o.name));
            return (
              <details key={group} className="choice-group" open={i === 0 || picked}>
                <summary className="choice-group-title">
                  {group} <span className="choice-group-count">{items.length}</span>
                  {picked && <span className="choice-check">✓</span>}
                </summary>
                <div className={listClass}>{renderItems(items)}</div>
              </details>
            );
          })}
        </div>
        <div className="choice-split-info">{info}</div>
      </div>
    );
  }

  return (
    <div className={`choice-picker${tileIcon ? ' choice-picker--tiles' : ''}`}>
      {header}

      {tileIcon ? (
        <div className="choice-tiles">
          <TileGrid
            items={options.map(o => ({
              id: o.name,
              name: o.name,
              icon: tileIcon,
              dimmed: (max !== undefined && !selected.includes(o.name) && selected.length >= max) || !!o.disabledReason,
            }))}
            selectedId={selected}
            onSelect={name => { const opt = options.find(o => o.name === name); if (opt) handleClick(opt); }}
            onHover={setPreview}
          />
        </div>
      ) : <div className={listClass}>{renderItems(options)}</div>}
      {info}
    </div>
  );
}
