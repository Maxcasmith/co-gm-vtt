// pnpm exec tsx src/storyboard/storyboard.selfcheck.ts — the storyboard director's code parts: hidden names, the
// passes' engine checks, assembly (line sharing, paired shots, references) and drawing a film with a failing layer.
import assert from 'node:assert/strict';
import { filmViewRect } from 'shared';
import { hiddenNames, leakedNames, worldPack } from './sourcePack.ts';
import { splitLines } from './assemble.ts';
import { directStoryboard } from './pipeline.ts';
import { renderFilm } from './images.ts';
import { checkComposition } from './composition.ts';
import { STUB_PACK, stubStoryboardChat } from './stubDirector.ts';

// Hidden names: what the scene names and the public material doesn't.
assert.deepEqual(hiddenNames('Old Wenna waits at the Salt Gate. Scraping comes from below.', 'The town of Brack.'), ['Old Wenna', 'Salt Gate']);
const world = worldPack({ name: 'W', overview: 'A land.', currentState: 'Trouble.', town: { name: 'Brack', region: 'Low Fen' }, scene: { place: 'The Salt Gate', happens: 'Old Wenna waits.' } });
assert.deepEqual(world.hidden, ['The Salt Gate', 'Old Wenna']);
assert.deepEqual(leakedNames(world, 'He met old wenna there.'), ['Old Wenna']);

// Lines shared over a beat's shots; one line with two sentences still feeds two shots.
assert.deepEqual(splitLines(['a.', 'b.', 'c.'], 2), [['a.'], ['b.', 'c.']]);
assert.deepEqual(splitLines(['One. Two.'], 2), [['One.'], ['Two.']]);

// The view stays inside its canvas.
assert.deepEqual(filmViewRect('tall', { x: 50, y: 0, zoom: 100 }), { x: 0, y: 0, width: 1024, height: 576 });

// The whole director on canned replies: a clean film with one paired shot.
const d = await directStoryboard({ chat: stubStoryboardChat }, STUB_PACK);
assert.deepEqual(d.problems, { roadmap: [], cast: [], script: [], composition: [] });
assert.equal(d.film.shots.length, 5);
assert.equal(d.film.shots[4]!.pairOf, 's4');
assert.equal(d.film.assets.find(a => a.id === 's5-plate')!.reference, 's4-plate', 'the paired plate is drawn from the first');
assert.equal(d.film.shots.at(-1)!.transition.effect, 'fade-black');
// A pair's first shot holds in silence; the beat's words arrive with the change.
assert.deepEqual(d.film.shots[3]!.lines, []);
assert.equal(d.film.shots[4]!.lines.length, 2);
assert.deepEqual(d.film.shots[4]!.grade, { from: 'dread' });
assert.deepEqual(d.film.shots[0]!.effects, [{ kind: 'fog', strength: 'light' }]);
assert.equal(d.film.shots[1]!.effects, undefined);

// The composition check catches a tilt on a flat canvas and a pair that changes its framing.
const tilted = structuredClone(d.composition);
tilted.shots[0]!.camera = { from: { x: 50, y: 10, zoom: 100 }, to: { x: 50, y: 90, zoom: 100 }, easing: 'linear' };
tilted.shots[4]!.framing = 'close';
const problems = checkComposition(STUB_PACK, d.roadmap, d.cast, tilted);
assert.ok(problems.some(p => p.includes('tall canvas')), problems.join('\n'));
assert.ok(problems.some(p => p.includes('same canvas and framing')), problems.join('\n'));

// Drawing: a failed overlay is dropped from its shot; a failed plate fails the film.
const film = { ...d.film, assets: [...d.film.assets, { id: 'snow', role: 'overlay' as const, canvas: 'landscape' as const, transparent: true, prompt: 'snow' }] };
film.shots = film.shots.map((s, i) => i === 0 ? { ...s, layers: [...s.layers, { asset: 'snow', depth: 1.1 }] } : s);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const drawn = await renderFilm(film, async req => { if (req.prompt === 'snow') throw new Error('no'); return png; }, { save: async f => `/x/${f}`, portrait: null });
assert.equal(drawn.shots[0]!.layers.length, 1);
assert.ok(drawn.assets.every(a => a.url?.startsWith('/x/storyboard-')));
await assert.rejects(renderFilm(film, async () => { throw new Error('down'); }, { save: async f => f, portrait: null }), /plates could not be drawn/);

console.log('storyboard selfcheck: OK');

// Deaths are drawn as stillness, so a refused "dead" picture never breaks a paired shot.
const { softenDeath } = await import('./assemble.ts');
assert.equal(softenDeath('The sister is now unmistakably dead beside a dead body.'), 'The sister is now lying still with eyes closed, as if asleep beside a still figure.');
assert.equal(softenDeath('The deadbolt holds.'), 'The deadbolt holds.');
console.log('storyboard selfcheck: deaths softened OK');

// Feelings are shown, never named: "I'm still frightened" is sent back, a concrete act is not.
const { checkScript } = await import('./script.ts');
const named = (line: string) => checkScript(STUB_PACK, d.roadmap, { beats: d.roadmap.beats.map(b => ({ beat: b.id, lines: [line] })) }).some(p => p.includes("don't name it"));
assert.ok(named("I'm still frightened."));
assert.ok(named('She felt so guilty.'));
assert.ok(!named('I left the lamp lit every night after that.'));
assert.ok(!named('She was alone in the house.'));
console.log('storyboard selfcheck: named feelings OK');

// Weather stays outdoors: rain over a bedroom is sent back, rain at an open window is not.
const wet = structuredClone(d.composition);
wet.shots[1]!.effects = [{ kind: 'rain', strength: 'light' }];
wet.shots[1]!.layers[0]!.shows = 'A small bedroom with the bed by the wall.';
assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, wet).some(p => p.includes('indoors')));
wet.shots[1]!.layers[0]!.shows = 'A small bedroom; rain beats on the open window.';
assert.ok(!checkComposition(STUB_PACK, d.roadmap, d.cast, wet).some(p => p.includes('indoors')));
console.log('storyboard selfcheck: indoor weather OK');

// A pair marked on the wrong shot is turned round; a feeling made the subject is sent back.
const { repairPairs } = await import('./composition.ts');
const flipped = structuredClone(d.composition);
flipped.shots[3]!.pairOf = 's5'; flipped.shots[4]!.pairOf = null;
const mended = repairPairs(flipped);
assert.equal(mended.shots[3]!.pairOf, null);
assert.equal(mended.shots[4]!.pairOf, 's4');
assert.ok(named('Unresolved guilt pushes me toward the road.'));
console.log('storyboard selfcheck: pairs and feelings OK');

// Grades have a purpose: cold only where the beat is sorrow, and no more than half the shots graded.
const chilled = structuredClone(d.composition);
chilled.shots[0]!.grade = { from: 'cold', to: null };
assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, chilled).some(p => p.includes('"cold"')), 'cold on a calm beat');
const sad = structuredClone(d.roadmap);
sad.beats[0]!.feelingAfter = 'grief at the loss';
assert.ok(!checkComposition(STUB_PACK, sad, d.cast, chilled).some(p => p.includes('"cold"')), 'cold on a sorrowful beat');
const everyShot = structuredClone(d.composition);
everyShot.shots.forEach(s => { s.grade = { from: 'dread', to: null }; });
assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, everyShot).some(p => p.includes('at most half')));
console.log('storyboard selfcheck: grades OK');

// A first-person board never talks about its hero by name; "I am <name>" is fine.
{
  const { characterPack } = await import('./sourcePack.ts');
  const heroPack = characterPack({ name: 'Wren Hale', backstory: 'Wren kept bees.' }, false);
  const firstRoadmap = { ...d.roadmap, speaker: { ...d.roadmap.speaker, person: 'first' as const } };
  const slips = (line: string) => checkScript(heroPack, firstRoadmap, { beats: d.roadmap.beats.map(b => ({ beat: b.id, lines: [line] })) }).some(p => p.includes('never about themself'));
  assert.ok(slips('Wren gave the healer a lock of hair.'));
  assert.ok(!slips('I am Wren, and I kept the hives.'));
  assert.ok(!slips('I gave the healer a lock of hair.'));
  console.log('storyboard selfcheck: first person OK');
}

// Round-1 faults: a made-up name, a pair that changes nothing, and weather the story never has.
{
  const { inventedNames } = await import('./script.ts');
  assert.deepEqual(inventedNames(STUB_PACK, ['I met Captain Marlowe at the dock.', 'The keeper rang the bell.']), ['Captain', 'Marlowe']);
  assert.deepEqual(inventedNames(STUB_PACK, ['Father kept the keeper waiting.']), []);
  const flat = structuredClone(d.composition);
  flat.shots[4]!.grade = { ...flat.shots[3]!.grade };
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, flat).some(p => p.includes("grade doesn't change")));
  console.log('storyboard selfcheck: names and pairs OK');
}

// Round-2 faults: a wrong grade falls back to neutral, a phrase in three beats is sent back, "These" is no name.
{
  const { neutralWrongGrades } = await import('./composition.ts');
  const { repeatedPhrases } = await import('./script.ts');
  const warmed = structuredClone(d.composition);
  warmed.shots[0]!.grade = { from: 'warm', to: null };
  assert.deepEqual(neutralWrongGrades(warmed, d.roadmap).shots[0]!.grade, { from: 'neutral', to: null });
  assert.deepEqual(repeatedPhrases(['Another caravan is lost.', 'If we wait, another caravan is lost.', 'Before another caravan is lost, go.'], 'zz'), ['another caravan is', 'caravan is lost']);
  assert.deepEqual(repeatedPhrases(['The keeper rang.', 'The bell rang.', 'The keeper slept.'], 'zz'), []);
  assert.ok(!hiddenNames('These walls fell. - **These** are old.', 'Brack').includes('These'));
  console.log('storyboard selfcheck: grades fall back, repeats, common words OK');
}

// Round-3 faults: no orders to the players, and the goal's task list stays out of the material.
{
  const { dungeonPack } = await import('./sourcePack.ts');
  const ordered = (line: string) => checkScript(STUB_PACK, d.roadmap, { beats: d.roadmap.beats.map(b => ({ beat: b.id, lines: [line] })) }).some(p => p.includes('Never tell the players'));
  assert.ok(ordered('You stand at the gate. Step inside and find their quarters.'));
  assert.ok(!ordered('You stand at the gate, and the smoke finds you first.'));
  const crawl = dungeonPack({ title: 'T', synopsis: 'Raids.', goal: 'The Last Raid:\n- Locate the tribe.\n- Begin the hunt.' });
  assert.equal(crawl.sections.find(s => s.label === 'Why the party goes in')?.text, 'The Last Raid');
  console.log('storyboard selfcheck: no orders, no task lists OK');
}

// The last line lands with conviction: short, certain, no "if" and no question.
{
  const heroRoadmap = { ...d.roadmap, speaker: { ...d.roadmap.speaker, person: 'first' as const } };
  const lastLine = (line: string) => checkScript(STUB_PACK, heroRoadmap, { beats: d.roadmap.beats.map((b, i) => ({ beat: b.id, lines: [i === d.roadmap.beats.length - 1 ? line : 'The keeper rang the bell.'] })) }).some(p => p.includes('line of conviction'));
  assert.ok(lastLine('If my father is still alive, I could still lose him.'));
  assert.ok(lastLine('Will anyone come back up?'));
  assert.ok(!lastLine('Somewhere, someone is still paying in hair. I am going to find them.'));
  // A campaign or crawl board turns to the players instead.
  const partyLast = (line: string) => checkScript(STUB_PACK, d.roadmap, { beats: d.roadmap.beats.map((b, i) => ({ beat: b.id, lines: [i === d.roadmap.beats.length - 1 ? line : 'The keeper rang the bell.'] })) }).some(p => p.includes('turning to the arriving players'));
  assert.ok(partyLast('The town warden will not abandon the crypts.'));
  assert.ok(!partyLast('If no one stands with the town tonight, its crypts will be empty by morning.'));
  assert.ok(!partyLast('What will you do?'));
  console.log('storyboard selfcheck: strong last line OK');
}

// Push-ins and pull-backs only on a pair; the second picks up where the first stopped.
{
  const { repairPairs: mend } = await import('./composition.ts');
  const pushed = structuredClone(d.composition);
  pushed.shots[3]!.camera = { from: { x: 50, y: 50, zoom: 100 }, to: { x: 50, y: 50, zoom: 240 }, easing: 'ease-in-out' };
  pushed.shots[4]!.camera = { from: { x: 10, y: 10, zoom: 100 }, to: { x: 50, y: 50, zoom: 100 }, easing: 'ease-in-out' };
  const mendedPush = mend(pushed);
  assert.deepEqual(mendedPush.shots[4]!.camera.from, { x: 50, y: 50, zoom: 240 });
  assert.ok(!checkComposition(STUB_PACK, d.roadmap, d.cast, mendedPush).some(p => p.includes('pushes in')), 'a pair may push in');
  const lone = structuredClone(d.composition);
  lone.shots[0]!.camera = { from: { x: 50, y: 50, zoom: 100 }, to: { x: 50, y: 50, zoom: 220 }, easing: 'linear' };
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, lone).some(p => p.includes('pushes in')), 'a lone shot may not');
  console.log('storyboard selfcheck: push-in on pairs OK');
}

// A horror campaign keeps its light dark; townsfolk the party hasn't met are called by role.
{
  const horror = { ...STUB_PACK, genre: { setting: 'fantasy' as const, tone: 'horror' as const }, unmet: ['Mara Venn'] };
  const sunny = structuredClone(d.composition);
  sunny.shots[0]!.light = 'Soft golden sunlight across the fields';
  assert.ok(checkComposition(horror, d.roadmap, d.cast, sunny).some(p => p.includes('horror campaign')));
  assert.ok(!checkComposition(STUB_PACK, d.roadmap, d.cast, sunny).some(p => p.includes('campaign: its light')), 'a standard campaign may be sunny');
  const named = structuredClone(d.composition);
  named.shots[0]!.says = 'Mara Venn bars the gate.';
  assert.ok(checkComposition(horror, d.roadmap, d.cast, named).some(p => p.includes("hasn't met")));
  console.log('storyboard selfcheck: dark tone and strangers OK');
}

// A pair whose second shot kept the first's grade gets the one its beat calls for.
{
  const { gradePairs } = await import('./composition.ts');
  const same = structuredClone(d.composition);
  same.shots[4]!.grade = { ...same.shots[3]!.grade };
  const sadRoadmap = structuredClone(d.roadmap);
  sadRoadmap.beats.find(b => b.id === same.shots[4]!.beat)!.feelingAfter = 'grief';
  assert.equal(gradePairs(same, sadRoadmap).shots[4]!.grade.from, 'cold');
  const calm = structuredClone(d.roadmap);
  for (const b of calm.beats) { b.happens = 'x'; b.feelingBefore = 'x'; b.feelingAfter = 'x'; }
  assert.equal(gradePairs(same, calm).shots[4]!.pairOf, null, 'no fitting grade: no longer a pair');
  console.log('storyboard selfcheck: pair grades OK');
}

// Engine repairs: a pair matches its first shot, an unpaired push is eased, and a death with no cold gets it.
{
  const { repairPairs: mend2, sorrowCold } = await import('./composition.ts');
  const loose = structuredClone(d.composition);
  loose.shots[4]!.framing = 'close'; loose.shots[3]!.transition = 'cut';
  loose.shots[0]!.camera = { from: { x: 50, y: 50, zoom: 100 }, to: { x: 50, y: 50, zoom: 230 }, easing: 'linear' };
  const fixed = mend2(loose);
  assert.equal(fixed.shots[4]!.framing, fixed.shots[3]!.framing);
  assert.equal(fixed.shots[3]!.transition, 'state-dissolve');
  assert.deepEqual([fixed.shots[0]!.camera.from.zoom, fixed.shots[0]!.camera.to.zoom], [100, 115]);
  const grieving = structuredClone(d.roadmap);
  grieving.beats[1]!.happens = 'Her brother is found dead at the mill.';
  const plain = structuredClone(d.composition);
  plain.shots.forEach(s => { s.grade = { from: 'neutral', to: null }; });
  assert.equal(sorrowCold(plain, grieving).shots[1]!.grade.from, 'cold');
  console.log('storyboard selfcheck: engine repairs OK');
}

// A role swapped in for a name never doubles up with the role already written beside it.
{
  const { tidyRoles } = await import('./sourcePack.ts');
  assert.equal(tidyRoles('In Bellwold, collector the collector brought wagons.'), 'In Bellwold, the collector brought wagons.');
  assert.equal(tidyRoles('The collector, Ilyr’s collector, arrives.'), 'Ilyr’s collector arrives.');
  assert.equal(tidyRoles('the warden and the collector'), 'the warden and the collector');
  const { artDirection } = await import('./style.ts');
  assert.ok(artDirection({ setting: 'fantasy', tone: 'horror' }, false).includes('watercolour'));
  assert.ok(!artDirection({ setting: 'fantasy', tone: 'horror' }, true).includes('watercolour'), 'a portrait sets its own medium');
  console.log('storyboard selfcheck: roles and art direction OK');
}
