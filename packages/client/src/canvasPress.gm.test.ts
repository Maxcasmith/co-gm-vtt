// The GM's map (coGm/GmMap.tsx) presses through the same Canvas: the GM drags the creature whose turn waits on them,
// and a click on any other token picks it (a target for the creature's attack). A player's press is unchanged.
import { describe, expect, it, vi } from 'vitest';
import type { Dungeon } from 'shared';
import { makePressAction } from './canvasPress.ts';
import { CELL } from './canvas/constants.ts';

const floor = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 1));
const dungeon = { id: 'arena', width: 10, height: 10, cells: floor, entities: [] } as unknown as Dungeon;
const positions = { Aria: { gx: 2, gy: 5 }, z1: { gx: 3, gy: 5 }, z2: { gx: 6, gy: 6 } };

function press(gm?: { dragId?: string | null; onPick?: (id: string) => void }) {
  const dragRef = { current: null as { id: string; x: number; y: number } | null };
  const action = makePressAction({
    elevations: {}, partMenu: null, targetingRef: { current: null }, sessionActive: true,
    encounter: [{ id: 'z1' }, { id: 'z2' }], isMyTurnRef: { current: false }, aimsAtParts: () => false, enemyAt: () => null,
    dungeonPanRef: { current: { x: 0, y: 0 } }, reachCells: () => 1, setPartMenu: () => {}, setPartHover: () => {},
    isPanningRef: { current: false }, panStartRef: { current: { mx: 0, my: 0, px: 0, py: 0 } }, dungeon, tokenPositions: positions,
    dungeonZoomRef: { current: 1 }, allyAt: () => null, player: gm ? '' : 'Aria', aoeMouseRef: { current: null }, movingIllusionRef: { current: null },
    characterId: gm ? '' : 'fixture-aria', armStairsRecenter: () => {}, connected: ['Aria'], multiTargetsRef: { current: [] }, setMultiTargetsPicked: () => {},
    deadCreatureIds: new Set(), invisible: {}, attackEnemy: () => {}, reachableRef: { current: null }, speed: 30, visibleCells: null,
    combatReachableRef: { current: null }, movementRemaining: 30, moveCostMultiplier: 1, dragRef, dragOffset: { current: { x: 0, y: 0 } }, companions: [],
    gm,
  } as never);
  /** A left press on the middle of the cell `at`. */
  const at = (cell: { gx: number; gy: number }) => {
    const e = {
      button: 0, clientX: cell.gx * CELL + CELL / 2, clientY: cell.gy * CELL + CELL / 2, preventDefault: vi.fn(),
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }), style: {} as CSSStyleDeclaration },
    };
    return action(e as never);
  };
  return { at, dragRef };
}

describe('the GM pressing on the map', () => {
  it('picks up the creature whose turn it is — not the player\'s turn, and no token of their own', () => {
    const { at, dragRef } = press({ dragId: 'z1' });
    expect(at(positions.z1)).toBeUndefined();
    expect(dragRef.current?.id).toBe('z1');
  });

  it('picks any other token, a player or a creature', () => {
    const onPick = vi.fn();
    const { at, dragRef } = press({ dragId: 'z1', onPick });
    at(positions.Aria)?.();
    at(positions.z2)?.();
    expect(onPick.mock.calls).toEqual([['Aria'], ['z2']]);
    expect(dragRef.current).toBeNull();
  });

  it('with no creature turn waiting, a creature is only picked, never dragged', () => {
    const onPick = vi.fn();
    const { at, dragRef } = press({ dragId: null, onPick });
    at(positions.z1)?.();
    expect(dragRef.current).toBeNull();
    expect(onPick).toHaveBeenCalledWith('z1');
  });

  it('an empty cell does nothing', () => {
    const onPick = vi.fn();
    const { at, dragRef } = press({ dragId: 'z1', onPick });
    expect(at({ gx: 8, gy: 1 })).toBeUndefined();
    expect(onPick).not.toHaveBeenCalled();
    expect(dragRef.current).toBeNull();
  });
});

describe('a player pressing on the map', () => {
  it('still can\'t touch a creature, or anything, off their turn', () => {
    const { at, dragRef } = press();
    expect(at(positions.z1)).toBeUndefined();
    expect(at(positions.Aria)).toBeUndefined();
    expect(dragRef.current).toBeNull();
  });
});
