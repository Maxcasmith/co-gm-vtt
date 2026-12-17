import { useRef } from 'react';
import type { Dungeon } from 'shared';
import Canvas from '../Canvas.tsx';
import TurnOrderBar from '../TurnOrderBar.tsx';
import type { CombatSfxPlayer } from '../canvas/sfx/useCombatSfx.ts';
import type { GmCamera, GmPress } from '../canvasPress.ts';
import type { GmFight } from './useGmFight.ts';
import { npcDrop } from './npcDrag.ts';

interface Props {
  campaignId: string;
  fight: GmFight;
  /** The map shown: the table's, or a library arena open in the editor (no tokens on it). */
  map: Dungeon | null;
  offTable: boolean;
  /** A token clicked on the map: its key there (a player's name, a creature's id). */
  onPick: (tokenKey: string) => void;
  /** While the arena editor is open: left presses go to it. */
  edit?: GmPress['edit'];
  /** The editor's tool draws (all but Select): the pencil cursor. */
  pen?: boolean;
  cameraRef?: { current: GmCamera | null };
  /** A person dropped here from the Folders window, and the cell they landed on. */
  onNpc?: (slug: string, cell: { gx: number; gy: number }) => void;
}

/** A hidden layer (arena editor) is hidden on the GM's map only: its tiles and items are left off here. */
function withoutHidden(map: Dungeon): Dungeon {
  const hidden = new Set(map.layers?.filter(l => l.hidden).map(l => l.id));
  if (!hidden.size) return map;
  return { ...map, layers: map.layers!.filter(l => !l.hidden), entities: map.entities.filter(e => !e.layerId || !hidden.has(e.layerId)) };
}

/** The GM's map: the same Canvas a player sees, with no token of their own (so no fog), the creature whose turn waits
 * on the GM draggable, and the turn order across the top. */
export default function GmMap({ campaignId, fight, map, offTable, onPick, edit, pen, cameraRef, onNpc }: Props) {
  const noSfx = useRef<CombatSfxPlayer>(() => {}); // the GM's map plays no combat sounds
  const players = offTable ? [] : fight.order.filter(e => e.isPlayer).map(e => e.name);
  const creatureIds = new Set(fight.encounter?.map(e => e.id));
  // Allies on the party's side (a recruited NPC, a familiar): drawn as companions, as on a player's map.
  const companions = fight.order.filter(e => !e.isPlayer && !creatureIds.has(e.id));
  const live = fight.inFight && !offTable;
  const drop = npcDrop((slug, e) => {
    const cam = cameraRef?.current;
    if (!cam) return;
    const o = cam.toScreen({ x: 0, y: 0 });
    onNpc?.(slug, { gx: Math.floor((e.clientX - o.x) / cam.cellPx()), gy: Math.floor((e.clientY - o.y) / cam.cellPx()) });
  });
  return (
    <div className={`gm-map${map ? '' : ' gm-map--empty'}${pen ? ' gm-map--pen' : ''}`} {...(map && onNpc ? drop : {})}>
      {map ? <Canvas
        player=""
        characterId=""
        connected={offTable ? [] : players.length ? players : Object.keys(fight.positions).filter(k => !creatureIds.has(k))}
        showBattleMap
        encounter={live ? fight.encounter : null}
        companions={live ? companions : []}
        tokenPositions={offTable ? {} : fight.positions}
        deadCreatureIds={fight.dead}
        dungeon={withoutHidden(map)}
        playCombatCue={noSfx}
        gm={{ dragId: offTable ? null : fight.turn?.id ?? null, onPick, edit, cameraRef }}
      /> : <p className="gm-empty">No map on the table.</p>}
      {/* Always mounted: it hears the turn order off the event bus, and a fight's first order comes in the same
          socket batch as the fight itself — mounted only once the fight showed, it missed it. Empty, it shows nothing. */}
      <TurnOrderBar campaignId={campaignId} encounter={fight.encounter} deadCreatureIds={fight.dead} selfId="" />
    </div>
  );
}
