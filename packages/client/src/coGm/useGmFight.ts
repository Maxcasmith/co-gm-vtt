import { useCallback, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Dungeon, EnemyStatBlock, GmCreatureTurn, TokenPosition, TurnOrderEntry } from 'shared';
import { dispatch, on, type VTTEventMap } from '../events.ts';
import { loadRuntimeTilesets } from '../dungeonThemes.ts';

type Positions = Record<string, { gx: number; gy: number; teleport?: boolean }>;

/** What the GM's map shows of a fight: the battle map, where everyone stands, the creatures, the turn order and the
 * creature turn waiting on the GM. The same events a player's socket gets (useGameSocket.ts), minus everything a
 * character sheet needs. */
export function useGmFight() {
  const [dungeon, setDungeon] = useState<Dungeon | null>(null);
  const [positions, setPositions] = useState<Positions>({});
  const [inFight, setInFight] = useState(false);
  const [encounter, setEncounter] = useState<EnemyStatBlock[] | null>(null);
  const [order, setOrder] = useState<TurnOrderEntry[]>([]);
  const [dead, setDead] = useState<Set<string>>(new Set());
  const [turn, setTurn] = useState<GmCreatureTurn | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const mapId = useRef<string | null>(null);
  const turnRef = useRef<GmCreatureTurn | null>(null);

  /** Wires `socket` in; returns the unwiring. Called where the socket is made, so nothing sent at sit-down is missed. */
  const attach = useCallback((socket: Socket) => {
    socket.on('dungeon:loaded', (d: Dungeon) => {
      // A different map: its own tokens only. The same map again: its positions are the server's, newer than any
      // we hold — a fight's arena is sent empty, then again once everyone is placed (dungeon/runtime.ts openArena).
      if (mapId.current !== d.id) setPositions(d.positions ?? {});
      else if (d.positions) setPositions(prev => ({ ...prev, ...d.positions }));
      mapId.current = d.id;
      setDungeon(d);
      void loadRuntimeTilesets();
    });
    socket.on('dungeon:cleared', () => { mapId.current = null; setDungeon(null); setPositions({}); });
    socket.on('token:moved', (p: TokenPosition) => setPositions(prev => ({ ...prev, [p.tokenId]: { gx: p.gx, gy: p.gy, ...(p.teleport && { teleport: true }) } })));
    socket.on('combat:state', (active: boolean) => {
      setInFight(active);
      dispatch('vtt:combat:state', { active });
      if (!active) { setEncounter(null); setOrder([]); setDead(new Set()); setTurn(null); turnRef.current = null; }
    });
    socket.on('encounter:ready', (enemies: EnemyStatBlock[]) => setEncounter(enemies));
    socket.on('combat:turn:order', (entries: TurnOrderEntry[]) => { setOrder(entries); dispatch('vtt:combat:turn:order', { entries }); });
    socket.on('combat:initiative', (entry: TurnOrderEntry) => { setOrder(o => [...o.filter(e => e.id !== entry.id), entry]); dispatch('vtt:combat:initiative', { entry }); });
    socket.on('combat:turn', (data: { actorId: string; actorName: string }) => dispatch('vtt:combat:turn', data as never));
    socket.on('combat:downed:sync', ({ deadCreatureIds }: { deadCreatureIds: string[] }) => setDead(new Set(deadCreatureIds)));
    socket.on('creature:update', ({ id, effects }: { id: string; effects: string[] }) => { if (effects.includes('Dead')) setDead(d => new Set([...d, id])); });
    socket.on('gm:turn', (t: GmCreatureTurn | null) => { turnRef.current = t; setTurn(t); setRefusal(null); });
    socket.on('gm:refused', ({ reason }: { reason: string }) => setRefusal(reason));
    // The fight's rolls and results, for the GM's combat log (combatLogEntries.tsx) — the GM's socket sits in every
    // player's room, so it hears what they hear.
    socket.on('combat:attack:result', (r: VTTEventMap['vtt:combat:attack:result']) => dispatch('vtt:combat:attack:result', r));
    socket.on('combat:spell:attack:result', (r: VTTEventMap['vtt:combat:spell:attack:result']) => dispatch('vtt:combat:spell:attack:result', r));
    socket.on('combat:spell:save:result', (r: VTTEventMap['vtt:combat:spell:save:result']) => dispatch('vtt:combat:spell:save:result', r));
    socket.on('combat:roll', (r: object) => dispatch('vtt:combat:log', { kind: 'roll', timestamp: Date.now(), ...r } as never));
    socket.on('combat:log', (r: { text: string; timestamp: number }) => dispatch('vtt:combat:log', { kind: 'text', ...r }));
    // The Canvas drops a dragged token through the event bus: the creature whose turn it is walks there.
    return on('vtt:token:move', ({ tokenId, gx, gy }) => {
      if (tokenId === turnRef.current?.id) socket.emit('gm:creature:move', { id: tokenId, gx, gy });
    });
  }, []);

  return { attach, dungeon, positions, inFight, encounter, order, dead, turn, refusal, clearRefusal: () => setRefusal(null) };
}

export type GmFight = Omit<ReturnType<typeof useGmFight>, 'attach'>;
