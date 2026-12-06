// The profile text the world passes write (worldGenCore.ts) and the GM's world editors (docs/CO-GM.md, chunk 3) share:
// one renderer per kind, so a hand-made NPC reads like a generated one, and a parser that turns any profile back into
// the editor's form without losing a line.
import { describe, expect, it } from 'vitest';
import type { GmFactionForm, GmNpcForm, GmPlaceForm } from 'shared';
import { parseFactionProfile, parseNpcProfile, parsePlaceProfile, renderFactionProfile, renderNpcProfile, renderPlaceProfile } from '@/worldProfiles.ts';

const npc: GmNpcForm = {
  name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: 'Ferrywoman', foundAt: 'the-low-ferry',
  personality: 'Counts every coin twice.', motivation: 'Keep the ferry running.', secret: 'She smuggles letters.',
  faction: 'Independent', crossFactionTie: '', extra: '',
};
const place: GmPlaceForm = { name: 'The Low Ferry', description: 'A flat barge on a rope.', kind: 'dock', in: 'marrow-town', people: ['odile-varn'], dmNotes: 'The rope is fraying.' };
const faction: GmFactionForm = { name: 'The Rope Guild', description: 'Ferry keepers.', region: 'the-fens', seat: 'marrow-town', goals: 'Own every crossing.', methods: 'Tolls.', extra: '' };

describe('renderers write exactly what the world passes wrote before', () => {
  it('an NPC', () => {
    expect(renderNpcProfile(npc)).toBe(
      '# Odile Varn\n\n**Role:** Ferry keeper | **Race:** Human | **Gender:** Female | **Occupation:** Ferrywoman\n**Found at:** [[the-low-ferry]]\n\n'
      + '**Personality:** Counts every coin twice.\n**Motivation:** Keep the ferry running.\n**Secret:** She smuggles letters.\n**Faction:** Independent\n');
    expect(renderNpcProfile({ ...npc, crossFactionTie: 'Owes the Guild' })).toContain('**Faction:** Independent\n**Cross-faction tie:** Owes the Guild\n');
  });
  it('a place', () => {
    expect(renderPlaceProfile(place)).toBe('# The Low Ferry\n\nA flat barge on a rope.\n\n## DM Notes\n**Kind:** dock | **In:** [[marrow-town]]\nThe rope is fraying.\n**People here:** [[odile-varn]]\n');
    expect(renderPlaceProfile({ ...place, dmNotes: '', people: [] })).toBe('# The Low Ferry\n\nA flat barge on a rope.\n\n## DM Notes\n**Kind:** dock | **In:** [[marrow-town]]\n\n');
  });
  it('a faction, with and without its region', () => {
    expect(renderFactionProfile(faction)).toBe('# The Rope Guild\n\nFerry keepers.\n\n**Region:** [[the-fens]] | **Seat:** [[marrow-town]]\n**Goals:** Own every crossing.\n**Methods:** Tolls.\n');
    expect(renderFactionProfile({ ...faction, region: '', seat: '' })).toBe('# The Rope Guild\n\nFerry keepers.\n\n**Goals:** Own every crossing.\n**Methods:** Tolls.\n');
  });
});

describe('parsers read any profile back into its form', () => {
  it('round-trips each kind', () => {
    expect(parseNpcProfile(renderNpcProfile(npc))).toEqual(npc);
    expect(parsePlaceProfile(renderPlaceProfile(place))).toEqual(place);
    expect(parseFactionProfile(renderFactionProfile(faction))).toEqual(faction);
  });

  it("keeps lines added in play, and a second Found at, as they were", () => {
    const md = `${renderNpcProfile(npc)}**Found at:** [[the-mill]]\n**Posted a missive:** "Help" (Reward: 5 gp)\n`;
    const form = parseNpcProfile(md);
    expect(form.foundAt).toBe('the-low-ferry');
    expect(form.extra).toBe('**Found at:** [[the-mill]]\n**Posted a missive:** "Help" (Reward: 5 gp)\n');
    expect(renderNpcProfile(form)).toBe(md);
  });

  it("keeps a region's DM notes it has no fields for", () => {
    const md = '# The Fens\n\nWet country.\n\n## DM Notes\n**Kind:** region | **Faction:** [[the-rope-guild]] | **Capital:** [[marrow-town]]\n**Tension:** High water\n';
    const form = parsePlaceProfile(md);
    expect(form).toMatchObject({ name: 'The Fens', description: 'Wet country.', kind: '', in: '' });
    expect(form.dmNotes).toContain('**Capital:** [[marrow-town]]');
    expect(form.dmNotes).toContain('**Tension:** High water');
  });

  it('reads a bare stub', () => {
    expect(parseNpcProfile('# Someone\n')).toMatchObject({ name: 'Someone', role: '', foundAt: '', extra: '' });
    expect(parsePlaceProfile('# Somewhere\n')).toMatchObject({ name: 'Somewhere', description: '', people: [] });
  });
});
