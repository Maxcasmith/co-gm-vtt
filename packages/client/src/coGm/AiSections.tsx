import { useId, useState } from 'react';
import { AI_AREAS, AI_AREA_NAMES, type AiArea, type AiGroup, type GmState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { AI_AREA_DESCRIPTIONS, AI_GROUP_LABELS } from './aiGroupLabels.ts';
import '../styles/gm-ai.css';

interface Props {
  gm: GmState;
  onSection: (group: AiGroup, on: boolean) => void;
  onArea: (area: AiArea, on: boolean) => void;
}

/** The game's AI, section by section (docs/CO-GM.md, AI sections and areas): each section's own switch, and inside it
 * one per area. An area is kept as it is while its section is off, and can still be changed. */
export default function AiSections({ gm, onSection, onArea }: Props) {
  return (
    <div className="ai-sections">
      {gm.vdmTagged && <p className="ai-sections-note" role="status">The VDM is tagged in, so all AI is on. Your choices here come back when you tag it out.</p>}
      {AI_GROUP_LABELS.map(s => (
        <AiSection key={s.group} {...s} on={gm.ai[s.group]} off={gm.aiOff ?? []} onSection={onSection} onArea={onArea} />
      ))}
    </div>
  );
}

function AiSection({ group, label, description, on, off, onSection, onArea }: typeof AI_GROUP_LABELS[number] & Omit<Props, 'gm'> & { on: boolean; off: AiArea[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const areas: readonly AiArea[] = AI_AREAS[group];
  const count = `${areas.filter(a => !off.includes(a)).length} of ${areas.length} on`;
  return (
    <section className={`ai-section ${on ? '' : 'ai-section--off'}`} aria-label={label}>
      <div className="ai-section-head">
        <Button type="button" variant="ghost" className="ai-section-open" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
          <span className="ai-section-arrow" aria-hidden="true">›</span>
          <span className="settings-toggle-text">
            <span className="ai-section-name">{label}</span>
            <span className="settings-toggle-desc">{on ? count : `Off (${count} inside)`}</span>
          </span>
        </Button>
        <Button type="button" variant="ghost" className="ai-switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onSection(group, !on)}>
          <Track on={on} />
        </Button>
      </div>
      <div id={id} className="ai-areas" hidden={!open}>
        <p className="settings-toggle-desc">{description}</p>
        {areas.map(area => {
          const areaOn = !off.includes(area);
          return (
            <Button key={area} type="button" variant="ghost" className="ai-area" role="switch" aria-checked={areaOn}
              aria-label={AI_AREA_NAMES[area]} aria-describedby={`${id}-${area}`} onClick={() => onArea(area, !areaOn)}>
              <span className="settings-toggle-text">
                <span className="settings-toggle-label">{AI_AREA_NAMES[area]}</span>
                <span id={`${id}-${area}`} className="settings-toggle-desc">{AI_AREA_DESCRIPTIONS[area]}</span>
              </span>
              <Track on={areaOn} />
            </Button>
          );
        })}
      </div>
    </section>
  );
}

/** Game Settings' toggle, drawn inside a bigger button: the whole row is the thing to press. */
const Track = ({ on }: { on: boolean }) => (
  <span className={`settings-toggle ${on ? 'settings-toggle--on' : ''}`} aria-hidden="true"><span className="settings-toggle-thumb" /></span>
);
