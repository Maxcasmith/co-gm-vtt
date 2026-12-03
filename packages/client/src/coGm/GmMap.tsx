import { useRef } from 'react';
import Canvas from '../Canvas.tsx';
import TurnOrderBar from '../TurnOrderBar.tsx';
import type { CombatSfxPlayer } from '../canvas/sfx/useCombatSfx.ts';
import type { GmFight } from './useGmFight.ts';

interface Props {
  campaignId: string;
  fight: GmFight;
  /** A token clicked on the map: its key there (a player's name, a creature's id). */
  onPick: (tokenKey: string) => void;
}

/** The GM's map: the same Canvas a player sees, with no token of their own (so no fog), the creature whose turn waits
 * on the GM draggable, and the turn order across the top. */
export default function GmMap({ campaignId, fight, onPick }: Props) {
  const noSfx = useRef<CombatSfxPlayer>(() => {}); // the GM's map plays no combat sounds
  const players = fight.order.filter(e => e.isPlayer).map(e => e.name);
  const creatureIds = new Set(fight.encounter?.map(e => e.id));
  // Allies on the party's side (a recruited NPC, a familiar): drawn as companions, as on a player's map.
  const companions = fight.order.filter(e => !e.isPlayer && !creatureIds.has(e.id));
  return (
    <div className={`gm-map${fight.dungeon ? '' : ' gm-map--empty'}`}>
      {fight.dungeon ? <Canvas
        player=""
        characterId=""
        connected={players.length ? players : Object.keys(fight.positions).filter(k => !creatureIds.has(k))}
        showBattleMap
        encounter={fight.inFight ? fight.encounter : null}
        companions={fight.inFight ? companions : []}
        tokenPositions={fight.positions}
        deadCreatureIds={fight.dead}
        dungeon={fight.dungeon}
        playCombatCue={noSfx}
        gm={{ dragId: fight.turn?.id ?? null, onPick }}
      /> : <p className="gm-empty">No map on the table.</p>}
      {/* Always mounted: it hears the turn order off the event bus, and a fight's first order comes in the same
          socket batch as the fight itself — mounted only once the fight showed, it missed it. Empty, it shows nothing. */}
      <TurnOrderBar campaignId={campaignId} encounter={fight.encounter} deadCreatureIds={fight.dead} selfId="" />
    </div>
  );
}
