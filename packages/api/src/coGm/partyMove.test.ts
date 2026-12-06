// The GM moves a party group anywhere on the world map (docs/CO-GM.md, chunk 4a): onto a hex, to a place (into its
// town), or out of town — no march, no hours, no event.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GmPlaceForm, Hex } from 'shared';
import { deleteCampaign, readWorldMap } from '@/storage.ts';
import { getPartyGroups } from '@/partyGroups.ts';
import { saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { moveParty } from '@/coGm/partyMove.ts';

const SLUG = '__test-gm-party-move__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

beforeEach(async () => {
  await saveWorld(SLUG, 'location', { form: place('Marrow Vale') });
  await saveWorld(SLUG, 'location', { form: place('Ferrytown') });
  await saveWorld(SLUG, 'location', { form: place('The Low Ferry') });
  await editWorldMap(SLUG, [
    { op: 'paint', hexes: [hex(0, 0), hex(1, 0), hex(2, 0), hex(3, 0), hex(4, 0)], terrain: 'plains' },
    { op: 'pin', slug: 'marrow-vale', hex: hex(0, 0), kind: 'region' },
    { op: 'pin', slug: 'ferrytown', hex: hex(3, 0), kind: 'settlement', parent: 'marrow-vale' },
    { op: 'pin', slug: 'the-low-ferry', hex: hex(3, 0), kind: 'site', parent: 'ferrytown' },
  ]);
});
afterEach(async () => { await deleteCampaign(SLUG); });

describe('the GM moves the party', () => {
  it('onto a land hex, lighting what is next to it, and the scene follows', async () => {
    await moveParty(SLUG, 'blue', { hex: hex(2, 0) });
    const map = (await readWorldMap(SLUG))!;
    expect(map.groupHexes.blue).toEqual(hex(2, 0));
    expect(map.locations.ferrytown!.revealed).toBe(true);
    expect(map.towns?.blue).toBeUndefined();
  });

  it('to a place, into its town, and out again onto the town hex', async () => {
    await moveParty(SLUG, 'blue', { place: 'the-low-ferry' });
    let map = (await readWorldMap(SLUG))!;
    expect(map.groupHexes.blue).toEqual(hex(3, 0));
    expect(map.towns?.blue).toBe('ferrytown');
    expect((await getPartyGroups(SLUG)).scenes?.blue?.currentLocation).toBe('the-low-ferry');
    await moveParty(SLUG, 'blue', { out: true });
    map = (await readWorldMap(SLUG))!;
    expect(map.towns?.blue).toBeUndefined();
    expect(map.groupHexes.blue).toEqual(hex(3, 0));
  });

  it('refuses the sea, a region, a place off the map, leaving no town, and a group that does not exist', async () => {
    expect(await refusal(moveParty(SLUG, 'blue', { hex: hex(9, 9) }))).toBe('That hex is sea');
    expect(await refusal(moveParty(SLUG, 'blue', { place: 'marrow-vale' }))).toBe("A region isn't somewhere to stand — pick a hex in it");
    expect(await refusal(moveParty(SLUG, 'blue', { place: 'nowhere' }))).toBe("nowhere isn't on the map");
    expect(await refusal(moveParty(SLUG, 'blue', { out: true }))).toBe("That group isn't in a town");
    expect(await refusal(moveParty(SLUG, 'teal' as never, { hex: hex(1, 0) }))).toBe('No such group');
  });

  it('needs a map first', async () => {
    await deleteCampaign(SLUG);
    expect(await refusal(moveParty(SLUG, 'blue', { hex: hex(0, 0) }))).toBe('Make the world map first');
  });
});
