import { useEffect } from 'react';
import type { CalendarStart, Character, GroupColor, LocationDetail, NotePayload, PlayerTownMap, PlayerWorldMap, VoyageMode } from 'shared';
import { VOYAGE_RULES, coinText, continentAt, isPort, foodPoints, landmassOf, trackTown, voyageQuote } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import WorldOverview from './WorldOverview.tsx';
import { worldImageFor } from './overviewDraw.ts';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

interface Props {
  /** A map with continents (`world` set). */
  map: PlayerWorldMap;
  character: Character;
  /** Food points a head eats each day at sea (the campaign's foodPerHead house rule). */
  foodPerHead: number;
  myTrack: GroupColor | undefined;
  sessionActive: boolean;
  onBook: (to: string, mode: VoyageMode) => void;
  onContinue: () => void;
  calendar: CalendarStart | null;
  /** The World overlay, opened from the hex map's dock or the command palette (GamePage owns it). */
  worldOpen: boolean;
  onWorldOpen: (open: boolean) => void;
  /** Party notes written from a map — the overlay shows those keyed to its places. */
  notes: NotePayload[];
  onAddNote: (text: string, locationSlug: string) => void;
  fetchPlace: (slug: string) => Promise<LocationDetail | null>;
  fetchTown: (slug: string) => Promise<PlayerTownMap | null>;
}

const MODES: VoyageMode[] = ['ship', 'airship'];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Over the world and town maps on a campaign with continents: the World overlay (every continent,
 * and passage to them) and the voyage under way. */
export default function VoyageDock({ map, character, foodPerHead, myTrack, sessionActive, onBook, onContinue, calendar, worldOpen, onWorldOpen, notes, onAddNote, fetchPlace, fetchTown }: Props) {
  // Drawn in idle time as soon as the map loads, so World opens at once.
  useEffect(() => { void worldImageFor(map.seed); }, [map.seed]);
  const town = myTrack ? trackTown(map, myTrack) : undefined;
  const here = town ? map.locations[town] : undefined;
  const carried = foodPoints(character);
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
              <span>{plural(q.days, 'day')} · {coinText(q.fareCp)} each · {q.days * foodPerHead} pts of food each</span>
              {carried < q.days * foodPerHead && <span className="world-map-route-warn">You carry {carried} pts — the party shares its food, and every night it runs short costs everyone a level of Exhaustion</span>}
              <Tooltip as={Button} text={blocked} size="sm" disabled={!!blocked} onClick={() => { onBook(to, mode); onWorldOpen(false); }}>Book passage</Tooltip>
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
  ) : null;

  return (
    <>
      {status && <div className="voyage-dock">{status}</div>}
      {/* Outside the dock: its transform would make it the fixed overlay's containing block. */}
      {worldOpen && <WorldOverview map={map} myTrack={myTrack} onClose={() => onWorldOpen(false)} voyage={voyageOptions} calendar={calendar}
        notes={notes} onAddNote={onAddNote} fetchPlace={fetchPlace} fetchTown={fetchTown} />}
    </>
  );
}
