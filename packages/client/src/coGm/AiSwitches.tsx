import type { AiGroup } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { AI_GROUP_LABELS } from './aiGroupLabels.ts';

interface Props {
  ai: Record<AiGroup, boolean>;
  onChange: (group: AiGroup, on: boolean) => void;
}

/** One toggle per AI group — the same look as Game Settings' house rules. */
export default function AiSwitches({ ai, onChange }: Props) {
  return (
    <div className="settings-section">
      {AI_GROUP_LABELS.map(({ group, label, description }) => (
        <div key={group} className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">{label}</span>
            <span className="settings-toggle-desc">{description}</span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${ai[group] ? 'settings-toggle--on' : ''}`}
            onClick={() => onChange(group, !ai[group])}
            aria-pressed={ai[group]}
            aria-label={label}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
      ))}
    </div>
  );
}
