import { useEffect, useState } from 'react';
import type { CalendarStart, Character, GroupColor, PlayerWorldMap, VoyageMode } from 'shared';
import { RATION_PRICE_SP, VOYAGE_RULES, coinText, continentAt, isPort, landmassOf, rationCount, trackTown, voyageQuote } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import WorldOverview, { worldImageFor } from './WorldOverview.tsx';

interface Props {
  /** A map with continents (`world` set). */
  map: PlayerWorldMap;
  character: Character;
  myTrack: GroupColor | undefined;
  sessionActive: boolean;
  onBook: (to: string, mode: VoyageMode) => void;
  onContinue: () => void;
  onBuyRations: (quantity: number) => void;
  calendar: CalendarStart | null;
  /** The World overlay, opened from here, the hex map's dock or the command palette (GamePage owns it). */
  worldOpen: boolean;
  onWorldOpen: (open: boolean) => void;
  /** The town map is showing — it has no dock of its own, so the World button lives here. */
  inTownMap: boolean;
}

const MODES: VoyageMode[] = ['ship', 'airship'];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Over the world and town maps on a campaign with continents: the World button (every continent,
 * and passage to them), the voyage under way, and rations for sale while in town. */
export default function VoyageDock({ map, character, myTrack, sessionActive, onBook, onContinue, onBuyRations, calendar, worldOpen, onWorldOpen, inTownMap }: Props) {
  // Drawn in idle time as soon as the map loads, so World opens at once.
  useEffect(() => { void worldImageFor(map.seed); }, [map.seed]);
  const [buying, setBuying] = useState(1);
  const town = myTrack ? trackTown(map, myTrack) : undefined;
  const here = town ? map.locations[town] : undefined;
  const carried = rationCount(character);
  const v = map.voyage;
  const dest = v && map.world?.continents.find(c => c.id === v.to);

  // A continent's card: how to get there from where the party stands.
  function voyageOptions(to: string) {
    const modes = here ? MODES.filter(m => (m === 'ship' ? isPort(here) : !!here.airport)) : [];
    if (!here || !modes.length) return <p className="world-overview-hint">Book passage from a port (by ship) or a capital or city (by airship).</p>;
    if (continentAt(map, here.hex) === to) return null;
    return (
      <div className="voyage-options">
        {modes.map(mode => {
          const q = voyageQuote(landmassOf(map.seed), here.hex, to, mode);
          const blocked = !sessionActive ? 'Start the session to set out' : v ? 'Already under way' : undefined;
          return (
            <div key={mode} className="voyage-option">
              <span className="world-map-dock-label">{VOYAGE_RULES[mode].label}</span>
              <span>{plural(q.days, 'day')} · {coinText(q.fareCp)} each · {plural(q.rations, 'day')} of rations each</span>
              {carried < q.rations && <span className="world-map-route-warn">You carry {carried} — every night without one costs a level of Exhaustion</span>}
              <Button size="sm" disabled={!!blocked} title={blocked} onClick={() => { onBook(to, mode); onWorldOpen(false); }}>Book passage</Button>
            </div>
          );
        })}
      </div>
    );
  }

  const status = v ? (
    <div className="voyage-dock-status" role="status">
      <span className="world-map-dock-label">{v.mode === 'ship' ? 'At sea' : 'In the air'}</span>
      <span>Bound for {dest?.name ?? 'the far shore'} — day {v.day} of {v.days}</span>
      {v.landing && <span>Waiting to make landfall…</span>}
      {v.paused && <Button size="sm" disabled={!sessionActive} onClick={onContinue}>Continue voyage</Button>}
    </div>
  ) : here && (
    <div className="voyage-dock-status">
      <span className="world-map-dock-label">Rations</span>
      <span>{carried} carried</span>
      <input className="voyage-dock-qty" type="number" min={1} max={100} value={buying} aria-label="Days of rations to buy"
        onChange={e => setBuying(Math.max(1, Math.min(100, Math.floor(Number(e.target.value)) || 1)))} />
      <Button size="sm" variant="outline" color="secondary" onClick={() => onBuyRations(buying)}>Buy ({coinText(buying * RATION_PRICE_SP * 10)})</Button>
    </div>
  );

  return (
    <>
      {(status || inTownMap) && (
        <div className="voyage-dock">
          {status}
          {inTownMap && <Button size="sm" variant="outline" color="secondary" onClick={() => onWorldOpen(true)}>World</Button>}
        </div>
      )}
      {/* Outside the dock: its transform would make it the fixed overlay's containing block. */}
      {worldOpen && <WorldOverview map={map} myTrack={myTrack} onClose={() => onWorldOpen(false)} voyage={voyageOptions} calendar={calendar} />}
    </>
  );
}
