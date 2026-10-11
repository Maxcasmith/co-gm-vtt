// Check for the prop catalogue's reuse split and the dressing call's parse contract — no test
// framework in this repo, so this is the one runnable check: `npx tsx
// src/dungeon/propCatalogue.selfcheck.ts` from packages/api. Pure, no storage or network: both
// functions are exported precisely so the branch that silently costs money (drawing a sprite that
// already exists) can be checked without paying for a real image generation.
import type { PropCategoryMap, PropSpec } from 'shared';
import { buildPropNounBlock, splitReusableProps } from './propCatalogue.ts';
import { parsePropPlan } from './propDressing.ts';

const catalogue: PropCategoryMap = {
  seating: { 'diner-booth': { path: 'props/modern/horror/diner-booth', description: 'a cracked vinyl booth', sizeXY: [1, 2] } },
  surface: { 'long-table': { path: 'props/modern/horror/long-table' } },
  machinery: { boiler: { path: 'props/modern/horror/boiler', description: 'a rust-streaked boiler', sizeXY: [1, 1] } },
};

const prop = (over: Partial<PropSpec> & Pick<PropSpec, 'noun' | 'category'>): PropSpec =>
  ({ description: `${over.noun} description`, sizeXY: [1, 1], ...over });

function main() {
  // A noun already drawn for this bucket is never drawn again.
  const hit = splitReusableProps([prop({ noun: 'diner-booth', category: 'seating' })], catalogue);
  if (hit.fresh.length !== 0) throw new Error('a noun already in the catalogue must not be regenerated');
  if (hit.reused.length !== 1) throw new Error('a catalogue hit must be reported as reused so its metadata can be backfilled');

  // Same noun, different category = a different entry. Categories are the catalogue's index, so a
  // lookup that ignored them would hand back art of an unrelated object.
  const wrongCategory = splitReusableProps([prop({ noun: 'diner-booth', category: 'surface' })], catalogue);
  if (wrongCategory.fresh.length !== 1) throw new Error('a noun must only reuse art filed under its own category');

  // Absent from the catalogue — drawn, never pointed at a sprite that does not exist.
  const absent = splitReusableProps([prop({ noun: 'helm-console', category: 'machinery' })], catalogue);
  if (absent.fresh.length !== 1) throw new Error('an unknown noun must be generated');
  if (absent.reused.length !== 0) throw new Error('an unknown noun must not be reported as reused');

  // The prompt block only ever offers the categories the rooms actually asked for — this filter is
  // what keeps the payload bounded as the catalogue grows.
  const filtered = buildPropNounBlock(catalogue, ['machinery']);
  if (!filtered.includes('boiler')) throw new Error('the requested category must be listed');
  if (filtered.includes('diner-booth')) throw new Error('a category nobody asked for must not be sent');

  // No categories = no filter, which is right for a caller with no per-room categories at all.
  const unfiltered = buildPropNounBlock(catalogue, []);
  if (!unfiltered.includes('diner-booth') || !unfiltered.includes('boiler')) throw new Error('an empty filter must list the whole bucket');

  // Nothing drawn for this bucket yet leaves the calling prompt exactly as it reads without a
  // catalogue, rather than injecting an empty, confusing "already have art" heading.
  if (buildPropNounBlock({}, ['seating']) !== '') throw new Error('an empty bucket must produce no block');
  if (buildPropNounBlock(catalogue, ['bedding']) !== '') throw new Error('categories with no nouns must produce no block');

  // A noun already in the catalogue keeps its RECORDED dimensions — one sprite is drawn at one
  // aspect ratio, so letting a later dungeon re-declare it 2x9 would render that sprite distorted.
  const plan = parsePropPlan({
    props: [{ prop: 'diner-booth', category: 'seating', description: 'a booth', sizeXY: [1, 2] }],
    rooms: [{ name: 'Diner', props: [{ prop: 'diner-booth', count: 6, zone: 'wall' }] }],
  }, catalogue);
  if (plan.props[0]?.sizeXY[0] !== 1 || plan.props[0]?.sizeXY[1] !== 2) throw new Error('catalogue dimensions must win over a re-declared size');
  if (plan.byRoom.get('Diner')?.[0]?.count !== 6) throw new Error('a room request must keep its count');

  // A room asking for a noun that was never declared has no description and no dimensions, so it
  // can neither be drawn nor sized — dropped rather than guessed at.
  const undeclared = parsePropPlan({
    props: [{ prop: 'crate', category: 'container', description: 'a crate', sizeXY: [1, 1] }],
    rooms: [{ name: 'Store', props: [{ prop: 'ghost-shelf', count: 2, zone: 'wall' }, { prop: 'crate', count: 4, zone: 'corner' }] }],
  }, catalogue);
  const store = undeclared.byRoom.get('Store') ?? [];
  if (store.length !== 1 || store[0]?.noun !== 'crate') throw new Error('a request naming an undeclared noun must be dropped');

  // A door, gate or portcullis is never a prop — the map draws every doorway itself.
  const gated = parsePropPlan({
    props: [{ prop: 'iron-gate', category: 'structure', description: 'a gate', sizeXY: [1, 2] }, { prop: 'rusted-portcullis', category: 'structure', description: 'a portcullis', sizeXY: [1, 2] }, { prop: 'floor-hatch', category: 'structure', description: 'a hatch', sizeXY: [1, 1] }],
    rooms: [{ name: 'Gate', props: [{ prop: 'iron-gate', count: 1, zone: 'wall' }, { prop: 'floor-hatch', count: 1, zone: 'floor' }] }],
  }, catalogue);
  if (gated.props.map(p => p.noun).join() !== 'floor-hatch') throw new Error('doorway props must be dropped, a floor hatch kept');

  // Out-of-enum values fall back rather than inventing a bucket or a placement the placer can't
  // read, and absurd dimensions are clamped rather than swallowing a room.
  const junk = parsePropPlan({
    props: [{ prop: 'Odd Thing', category: 'not-a-category', description: '', sizeXY: [2000, 1] }],
    rooms: [{ name: 'Room', props: [{ prop: 'odd-thing', count: 999, zone: 'sideways' }] }],
  }, catalogue);
  const odd = junk.props[0];
  if (odd?.noun !== 'odd-thing') throw new Error('a noun must be slugified');
  if (odd?.category !== 'decor') throw new Error('an unknown category must fall back to decor');
  if (odd?.description !== 'odd thing') throw new Error('a missing description must fall back to the noun');
  if (odd?.sizeXY[0] !== 6 || odd?.sizeXY[1] !== 1) throw new Error('dimensions must be clamped to a sane range');
  if (junk.byRoom.get('Room')?.[0]?.zone !== 'floor') throw new Error('an unknown zone must fall back to floor');

  // Cover: the model's tier is kept when valid, junk is dropped (the name guess stands in later),
  // and a recorded tier (or a pre-tier height word, converted) wins over a re-declared one, same as the recorded size does.
  const covers = parsePropPlan({
    props: [
      { prop: 'stone-statue', category: 'decor', description: 'a statue', sizeXY: [1, 1], cover: 'THREEQUARTERS' },
      { prop: 'wool-rug', category: 'decor', description: 'a rug', sizeXY: [2, 3], cover: 'none' },
      { prop: 'cargo-container', category: 'decor', description: 'a container', sizeXY: [2, 4], cover: 'total' },
      { prop: 'mystery', category: 'decor', description: 'a thing', sizeXY: [1, 1], cover: 'enormous' },
      { prop: 'tall-boiler', category: 'machinery', description: 'a boiler', sizeXY: [1, 1], cover: 'none' },
      { prop: 'old-barrel', category: 'machinery', description: 'a barrel', sizeXY: [1, 1], cover: 'total' },
    ],
    rooms: [],
  }, { ...catalogue, machinery: {
    'tall-boiler': { path: 'props/modern/horror/tall-boiler', sizeXY: [1, 1], cover: 'threeQuarters' },
    'old-barrel': { path: 'props/modern/horror/old-barrel', sizeXY: [1, 1], coverHeight: 'low' },
  } });
  const byNoun = Object.fromEntries(covers.props.map(p => [p.noun, p.cover]));
  if (byNoun['stone-statue'] !== 'threeQuarters') throw new Error('a valid cover (any case) must be kept');
  if (byNoun['wool-rug'] !== 'none') throw new Error('none is a real tier, not "missing"');
  if (byNoun['cargo-container'] !== 'total') throw new Error('total is a valid tier');
  if (byNoun['mystery'] !== undefined) throw new Error('an invalid cover must be dropped, not invented');
  if (byNoun['tall-boiler'] !== 'threeQuarters') throw new Error('a recorded cover must win over a re-declared one');
  if (byNoun['old-barrel'] !== 'half') throw new Error('a recorded pre-tier height word must convert and win over a re-declared one');

  console.log('propCatalogue selfcheck passed');
}

main();
