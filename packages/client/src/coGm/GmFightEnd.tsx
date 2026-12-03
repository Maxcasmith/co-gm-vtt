import type { GmFightEnd as How } from 'shared';
import { Button } from '../components/Button/Button.tsx';

/** Ends the fight: won (XP for every enemy, as a full-AI win), fled or called off (no XP). */
export default function GmFightEnd({ onEnd }: { onEnd: (how: How) => void }) {
  return (
    <section className="gm-panel" aria-label="End the fight">
      <h2 className="gm-panel-title">End the Fight</h2>
      <div className="gm-row">
        <Button onClick={() => onEnd('won')}>Won</Button>
        <Button variant="outline" color="secondary" onClick={() => onEnd('fled')}>Fled</Button>
        <Button variant="outline" color="secondary" onClick={() => onEnd('off')}>Call Off</Button>
      </div>
    </section>
  );
}
