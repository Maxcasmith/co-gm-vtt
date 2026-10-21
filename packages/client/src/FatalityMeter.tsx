import type { CombatCinematicPayload } from './events.ts';

/** Segments per side: the meter moves 0.2 a reply, so five fill each half (api/combat/finishHim.ts STEP). */
const SIDE = 5;

/**
 * The finale state's stand-in for the combat HUD: the fatality meter. Left fills red toward the boss's comeback (−1),
 * right fills gold toward the killing blow (+1); below, whose move it is. While the DM writes, the adventure log shows
 * the typing indicator — the meter stays quiet.
 */
export default function FatalityMeter({ meter, promptedName }: CombatCinematicPayload) {
  const filled = Math.round(Math.abs(meter) * SIDE);
  const segment = (side: 'doom' | 'fate', i: number) => {
    const lit = side === 'doom' ? meter < 0 && SIDE - i <= filled : meter > 0 && i + 1 <= filled;
    return <span key={`${side}${i}`} className={`fatality-segment fatality-segment--${side}${lit ? ' fatality-segment--lit' : ''}`} />;
  };
  return (
    <div className="fatality-meter" role="meter" aria-label="Fatality" aria-valuemin={-1} aria-valuemax={1} aria-valuenow={meter}>
      <div className="fatality-meter-bar">
        {Array.from({ length: SIDE }, (_, i) => segment('doom', i))}
        <span className="fatality-meter-mid" />
        {Array.from({ length: SIDE }, (_, i) => segment('fate', i))}
      </div>
      {promptedName && <div className="fatality-meter-caption">{promptedName}'s move</div>}
    </div>
  );
}
