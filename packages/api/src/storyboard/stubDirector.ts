// Canned replies for every storyboard pass, for tests and selfchecks: a chat stand-in that answers each pass by its
// schema name with a draft that passes the engine's checks for STUB_PACK.
import type { SourcePack } from './sourcePack.ts';

export const STUB_PACK: SourcePack = {
  kind: 'dungeon', title: 'Floodgate',
  sections: [{ label: 'Material', text: 'The water has reached the entrance and the ladder is almost underwater. The keeper rang the bell twice. Two diggers are still below.' }],
  hidden: ['Marrow Vault'],
};

const beat = (id: string, purpose: string, quote: string, link = '') => ({ id, purpose, happens: quote, facts: [{ quote, certainty: 'established' }], feelingBefore: 'calm', feelingAfter: 'uneasy', link });

const REPLIES: Record<string, unknown> = {
  storyboard_roadmap: {
    speaker: { who: 'a narrator who has seen floods take good diggers', person: 'second', stance: 'The narrator thinks the keeper waited too long to ring the bell.' },
    want: 'to reach the diggers', obstacle: 'the rising water', stake: 'two lives', handoff: 'the party stands at the flooded entrance',
    echo: { phrase: 'the water keeps rising', firstMeaning: 'a warning', lastMeaning: 'no time left' },
    motif: 'the ladder', keepOpen: ['why the water rose'],
    beats: [
      beat('b1', 'normal', 'The keeper rang the bell twice'),
      beat('b2', 'break', 'The water has reached the entrance', 'because the bell came late'),
      beat('b3', 'stake', 'Two diggers are still below', 'so lives are at stake'),
      beat('b4', 'handoff', 'the ladder is almost underwater', 'so the way in is closing'),
    ],
  },
  storyboard_cast: { people: [{ id: 'keeper', name: 'the keeper', isHero: false, traits: 'old, wiry, oilskin coat' }], things: [{ id: 'ladder', name: 'the ladder', traits: 'iron, rusted rungs' }] },
  storyboard_script: {
    beats: [
      { beat: 'b1', lines: ['The keeper rang the bell twice before dawn, the way his father taught him, and then he waited by the rope.', 'Nobody answered from below, so he rang it again.'] },
      { beat: 'b2', lines: ['By first light the water had reached the entrance and was pouring over the lip of the shaft.', 'He watched it swallow the lowest step, then the next.'] },
      { beat: 'b3', lines: ['Two diggers are still down there, somewhere past the bend where the lamps never reach.', 'Their tools are still leaning by the hut door, so they never came up.'] },
      { beat: 'b4', lines: ['Now the ladder is almost underwater, and every minute it loses another rung.', 'If no one goes down before the water rises, the diggers drown with the ladder.'] },
    ],
  },
  storyboard_shot_plan: {
    plan: ['b1', 'b2', 'b3', 'b4'].map(beat => ({ beat, about: 'the water rising', subject: ({ b1: 'the keeper', b2: 'the water', b3: 'the diggers', b4: 'the ladder' } as Record<string, string>)[beat]!, tool: beat === 'b4' ? 'pair' : 'held', move: 'drift-in', join: beat === 'b4' ? 'fade-black' : 'cut', gradeBefore: 'neutral', grade: beat === 'b4' ? 'dread' : 'neutral', effects: beat === 'b1' ? ['fog'] : [] })),
  },
  storyboard_composition: {
    look: { medium: 'painterly', palette: 'cold greys', light: 'lamplight' },
    shots: ['b1', 'b2', 'b3', 'b4', 'b4'].map((b, i) => ({
      id: `s${i + 1}`, beat: b, pairOf: i === 4 ? 's4' : null, canvas: 'landscape', framing: i === 0 ? 'wide' : i === 2 ? 'detail' : 'medium',
      says: `Shot ${i + 1} shows the water higher.`, light: i === 4 ? 'darker' : 'lamplight', subjectAt: { x: 50, y: 50 },
      layers: [{ id: i === 4 ? 's5-plate' : `s${i + 1}-plate`, role: 'plate', shows: 'the flooded shaft and its ladder', cast: i === 1 ? ['keeper'] : [], reuse: null, depth: 1, appear: 0, leave: null }],
      camera: { from: { x: 50, y: 50, zoom: 100 }, to: { x: 50, y: 50, zoom: 108 }, easing: 'ease-in-out' },
      transition: i === 3 ? 'state-dissolve' : i === 4 ? 'fade-black' : 'cut', layering: 'none',
      grade: { from: i === 4 ? 'dread' : 'neutral', to: null },
      effects: i === 0 ? [{ kind: 'fog', strength: 'light' }] : [],
    })),
  },
  storyboard_listener: { who: 'a narrator', wants: 'to reach the diggers', stakes: 'two lives', whereItEnds: 'at the entrance', unclear: [] },
  storyboard_judge: { script: { pass: true, notes: [] }, pictures: { pass: true, notes: [] } },
};

export const stubStoryboardChat = async (_system: string, _messages: unknown, json?: { name: string }) => JSON.stringify(REPLIES[json?.name ?? ''] ?? {});
