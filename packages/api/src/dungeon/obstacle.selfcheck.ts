// Check for obstacle DCs — `tsx src/dungeon/obstacle.selfcheck.ts` from packages/api (pure, no storage).
// Castle Black test 3's chapel replayed: the door's own DC, the light (a lit door, dim, dark, darkvision), the tool,
// and lasting damage — capped together so it never becomes trivial.
import assert from 'node:assert';
import type { Dungeon, DungeonEntity } from 'shared';
import { DAYLIGHT, WINDOW_SHARE, darkestIllumination, daylightAt, illuminationAt } from 'shared';
import { alreadyNoted, forcesWith, lightFor, obstacleBase, obstacleDc, obstaclesNear, SEALED_DC } from './obstacle.ts';
import { classifierSchema, sceneText, type ClassifierScene } from '../session-processor/actionClassifier.ts';

const door: DungeonEntity = { id: 'chapel', type: 'door', x: 172, y: 70, width: 1, height: 2, name: 'Chapel doors', discovered: true, doorState: 'locked', lockpickDC: 12 };
const dungeon = (illumination: number, extra: Partial<Dungeon> = {}) => ({
  id: 'cb', name: 'Castle Black', rooms: [], cells: [], width: 0, height: 0, illumination,
  entities: [door], positions: { Shifter: { gx: 173, gy: 70 }, Cress: { gx: 180, gy: 70 } }, ...extra,
} as unknown as Dungeon);
const human = { name: 'Shifter', species: 'Human' };
const dwarf = { name: 'Shifter', species: 'Dwarf' };

// What counts: a locked door, a doorless sprung seal; an open door, an armed or door-locking trap don't.
assert.strictEqual(obstacleBase(door), 12);
assert.strictEqual(obstacleBase({ ...door, doorState: 'open' }), undefined);
assert.strictEqual(obstacleBase({ ...door, doorState: 'sealed' }), SEALED_DC, 'a sealed door is forced, hard but possible');
assert(forcesWith({ ...door, doorState: 'sealed' }, 'Athletics') && !forcesWith({ ...door, doorState: 'sealed' }, 'Sleight of Hand'), 'no lock to pick on a bar');
const bottles: DungeonEntity = { id: 'b', type: 'trap', x: 0, y: 0, name: 'bottles', discovered: true, trap: { kind: 'seal', effects: [], escapeDC: 12, sprung: true } };
assert.strictEqual(obstacleBase(bottles), 12);
assert.strictEqual(obstacleBase({ ...bottles, trap: { ...bottles.trap!, sprung: false } }), undefined, 'not sprung yet');
assert.strictEqual(obstacleBase({ ...bottles, trap: { ...bottles.trap!, locksDoorId: 'chapel' } }), undefined, 'the door it locked is the obstacle');

// Light: the place's own, a carried light at the door, darkvision in the dark.
assert.strictEqual(lightFor(dungeon(0.9), door, human), 'bright');
assert.strictEqual(lightFor(dungeon(0.6), door, human), 'dim');
assert.strictEqual(lightFor(dungeon(0.1), door, human), 'dark');
assert.strictEqual(lightFor(dungeon(0.1), door, dwarf), 'dim', 'darkvision sees darkness as dim');
assert.strictEqual(lightFor(dungeon(0.1, { lightSources: { Shifter: 20 } }), door, human), 'bright', 'a torch reaches the door');
// Where a roller stands (rolls.ts, a Perception/Investigation check): the 0.3 stable Luna searched is dark to a Human.
assert.strictEqual(lightFor(dungeon(0.3), { x: 0, y: 0 }, { name: 'Luna', species: 'Human' }), 'dark');

// Light by the clock (shared lights.ts): Castle Black's courtyard is bright at noon though the castle is 0.3; a windowed
// hall gets part of the sky; enclosed rooms, corridors and a dungeon with no daylight keep the place's own.
const castle = { illumination: 0.3, rooms: [
  { id: 'yard', name: 'Courtyard', x: 0, y: 0, width: 5, height: 5, exposure: 'open' as const },
  { id: 'hall', name: 'Great Hall', x: 10, y: 0, width: 5, height: 5, exposure: 'windowed' as const },
  { id: 'crypt', name: 'Crypt', x: 20, y: 0, width: 5, height: 5 },
] };
const noon = { ...castle, daylight: daylightAt(12 * 3600) }, night = { ...castle, daylight: daylightAt(23 * 3600) };
assert.strictEqual(illuminationAt(noon, 2, 2), 1);
assert.strictEqual(illuminationAt(night, 2, 2), DAYLIGHT.night);
assert.strictEqual(illuminationAt(noon, 12, 2), WINDOW_SHARE);
assert.strictEqual(illuminationAt(night, 12, 2), 0.3, 'a window at night is no brighter than the castle');
assert.strictEqual(illuminationAt(noon, 22, 2), 0.3);
assert.strictEqual(illuminationAt(castle, 2, 2), 0.3, 'no daylight set: the place\'s own');
assert.strictEqual(darkestIllumination(night), DAYLIGHT.night);
assert.strictEqual(illuminationAt(noon, 5, 2), 1, 'the doorway out of the courtyard is as lit as the courtyard');
assert.strictEqual(illuminationAt(noon, 7, 2), 0.3, 'a corridor away from any room keeps the place\'s own');
// A room's own light (a setback putting the lights out) wins over the sky, with or without one.
const doused = { ...noon, rooms: noon.rooms.map(r => (r.id === 'yard' ? { ...r, light: 0.1 } : r)) };
assert.strictEqual(illuminationAt(doused, 2, 2), 0.1);
assert.strictEqual(darkestIllumination({ ...castle, rooms: doused.rooms }), 0.1, 'no daylight: still darker where a room was doused');
assert.strictEqual(lightFor({ ...dungeon(0.3), ...noon }, { x: 2, y: 2 }, { name: 'Luna', species: 'Human' }), 'bright', 'a search in the noon courtyard sees');

// The sum: 12, +5 dark, -2 improvised lever.
assert.strictEqual(obstacleDc(door, 'dark', 'improvised').dc, 15);
// The charred beam and the kicked support: -2 and -5, capped at -5 together. A 12 now gets through in good light.
const weakened = { ...door, obstacleEffects: [{ label: 'beam charred by a fire bolt', factor: 'weakened' as const, at: 0 }, { label: 'support kicked loose', factor: 'badlyWeakened' as const, at: 0 }] };
const { dc, terms } = obstacleDc(weakened, 'bright', 'none');
assert.strictEqual(dc, 7, JSON.stringify(terms));
assert(terms.some(t => /beam charred/.test(t.label)), 'the terms say why');

// The same change in other words is on record already; a different one to the same beam isn't.
assert(alreadyNoted('beam charred by fire bolt', ['the beam above the grate charred by a fire bolt']));
assert(!alreadyNoted('beam cracked by a kick', ['the beam above the grate charred by a fire bolt']));
assert(!alreadyNoted('hinge pulled loose', []));

// Only what's within 5ft is in reach.
assert.deepStrictEqual(obstaclesNear(dungeon(1), 'Shifter').map(e => e.id), ['chapel']);
assert.deepStrictEqual(obstaclesNear(dungeon(1), 'Cress'), []);

// The classifier sees a barred way and can aim a roll at it ("I kick out the beam" → Athletics at the doors).
const scene: ClassifierScene = { speaker: 'Shifter', place: 'Chapel', here: [{ kind: 'obstacle', id: 'chapel', name: 'Chapel doors (locked)' }], carries: {}, usable: [] };
assert(/Barred ways here[^]*Chapel doors \(locked\) \[chapel\]/.test(sceneText(scene)));
assert(JSON.stringify(classifierSchema(scene)).includes('"chapel"'), 'a roll may target it');

console.log('obstacle selfcheck: ok');
