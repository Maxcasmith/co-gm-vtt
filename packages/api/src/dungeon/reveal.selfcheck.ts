// Check for the Director's REVEAL — `LLM_STUB=1 tsx src/dungeon/reveal.selfcheck.ts` from packages/api. A creature
// revealed in a room the party isn't in stays there: the narrator is told so, and out of sight it is heard, not seen
// (veyr-c3 2026-11-24: Nesk revealed in the room under the stairs was narrated stepping into the aisle with the hero, and
// no token showed). Seen, it's revealed as before.
import assert from 'node:assert';
import type { Dungeon } from 'shared';
import { deleteCampaign, writeCharacter } from '../storage.ts';
import { campaignPlayers, registerDungeon, unregisterDungeon } from '../state.ts';
import { setTrackLocations } from '../partyGroups.ts';
import { runDirectorCommands } from './toolkit.ts';

const SLUG = '__selfcheck-reveal__';
const floor = Array.from({ length: 5 }, () => Array.from({ length: 10 }, () => 1));

async function main() {
  await writeCharacter(SLUG, 'guy', { id: 'guy', name: 'Guy', campaignId: SLUG, inventory: [] } as never);
  campaignPlayers.set(SLUG, ['Guy']);
  const dungeon = {
    id: 'cel', name: 'The Cellar', cells: floor, positions: { Guy: { gx: 1, gy: 2 } },
    rooms: [{ id: 'aisle', name: 'Aisle', x: 0, y: 0, width: 5, height: 5 }, { id: 'nook', name: 'Nook', x: 5, y: 0, width: 5, height: 5 }],
    entities: [
      { id: 'door', type: 'door', x: 5, y: 2, name: 'Door', discovered: true, doorState: 'closed' },
      { id: 'lurker', type: 'creature', x: 8, y: 2, name: 'Lurker', discovered: false, statBlock: { id: 'lurker', name: 'Lurker' } },
      { id: 'watcher', type: 'creature', x: 3, y: 2, name: 'Watcher', discovered: false, statBlock: { id: 'watcher', name: 'Watcher' } },
    ],
  } as unknown as Dungeon;
  registerDungeon(SLUG, dungeon);
  await setTrackLocations(SLUG, null, dungeon.id);

  const [unseen] = await runDirectorCommands(SLUG, dungeon, [{ cmd: 'REVEAL', entityId: 'lurker' }]);
  assert.match(unseen ?? '', /Nook/, 'told where it is');
  assert.match(unseen ?? '', /out of sight|not in sight/i, 'and that the party cannot see it from where they stand');
  assert.strictEqual(dungeon.entities.find(e => e.id === 'lurker')!.discovered, false, 'out of sight: no token yet');
  const [seen] = await runDirectorCommands(SLUG, dungeon, [{ cmd: 'REVEAL', entityId: 'watcher' }]);
  assert.match(seen ?? '', /Watcher is revealed at Aisle/, seen);
  assert.strictEqual(dungeon.entities.find(e => e.id === 'watcher')!.discovered, true, 'in sight: its token shows');
  unregisterDungeon(SLUG, dungeon.id);
}

main()
  .then(() => console.log('reveal selfcheck ok'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => { campaignPlayers.delete(SLUG); return deleteCampaign(SLUG); });
