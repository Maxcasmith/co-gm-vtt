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

// Layered scenes: a reason to layer, figures that come in turn over an empty place, and few of them in a film.
{
  const { barePlates } = await import('./composition.ts');
  const { assemble } = await import('./assemble.ts');
  const figure = (id: string, appear: number, leave: number | null) => ({ id, role: 'subject' as const, shows: 'The keeper bent over the ladder rungs.', cast: ['keeper'], reuse: null, depth: 1.2, appear, leave });
  const scene = structuredClone(d.composition);
  const s2 = scene.shots[1]!;
  s2.layering = 'progression';
  s2.layers = [{ ...s2.layers[0]!, cast: ['keeper'] }, figure('s2-a', 0, 0.45), figure('s2-b', 0.4, null)];
  assert.ok(!checkComposition(STUB_PACK, d.roadmap, d.cast, scene).some(p => p.includes('Shot 2')), 'a good progression passes');
  const bare = barePlates(scene);
  assert.deepEqual(bare.shots[1]!.layers[0]!.cast, [], 'the plate under figures holds nobody');
  const film = assemble(STUB_PACK, d.roadmap, d.cast, d.script, bare);
  assert.deepEqual(film.shots[1]!.layers.map(l => [l.fadeIn?.at ?? 0, l.fadeOut?.at ?? null]), [[0, null], [0, 0.45], [0.4, null]]);
  assert.ok(film.assets.find(a => a.id === s2.layers[0]!.id)!.prompt.includes('no people or creatures'));
  const backwards = structuredClone(scene);
  backwards.shots[1]!.layers[2]!.appear = 0;
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, backwards).some(p => p.includes('rising "appear"')));
  const unexplained = structuredClone(scene);
  unexplained.shots[1]!.layering = 'none';
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, unexplained).some(p => p.includes('layering is "none"')));
  const lazy = structuredClone(d.composition);
  lazy.shots[0]!.layers[0]!.shows = 'scene';
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, lazy).some(p => p.includes('full sentence')));
  const busy = structuredClone(scene);
  for (const i of [0, 2]) { const s = busy.shots[i]!; s.layering = 'arrival'; s.layers = [s.layers[0]!, figure(`s${i + 1}-near`, 0.3, null)]; }
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, busy).some(p => p.includes('shots are layered')));
  console.log('storyboard selfcheck: layered scenes OK');
}

// Engine repairs on what 20b got wrong: too many layered shots, a reason with nothing to lay, fractions for percent,
// and every townsperson named in the NPC list being renamed (not just the unmet).
{
  const { tidyLayering, percentViews } = await import('./composition.ts');
  const figure = (id: string) => ({ id, role: 'subject' as const, shows: 'The keeper bent over the ladder rungs.', cast: ['keeper'], reuse: null, depth: 1.2, appear: 0, leave: null });
  const over = structuredClone(d.composition);
  over.shots.forEach((s, i) => { s.layering = i === 3 ? 'progression' : 'arrival'; s.layers = i === 0 ? [s.layers[0]!] : [s.layers[0]!, figure(`f${i}`)]; });
  const tidy = tidyLayering(over);
  assert.equal(tidy.shots[0]!.layering, 'none', 'nothing to lay');
  assert.equal(tidy.shots.filter(s => s.layering !== 'none').length, 2);
  assert.equal(tidy.shots[3]!.layering, 'progression', 'the progression is kept first');
  assert.ok(tidy.shots[4]!.layers.length === 1 && tidy.shots[4]!.layers[0]!.shows.includes('keeper') && tidy.shots[4]!.layers[0]!.cast.includes('keeper'), 'a folded figure goes into the plate');
  const frac = structuredClone(d.composition);
  frac.shots[0]!.camera = { from: { x: 0.5, y: 0.5, zoom: 100 }, to: { x: 0.5, y: 0.4, zoom: 110 }, easing: 'linear' };
  frac.shots[0]!.subjectAt = { x: 0.5, y: 0.5 };
  assert.deepEqual(percentViews(frac).shots[0]!.camera.to, { x: 50, y: 40, zoom: 110 });
  const { strangerRoles, tidyRoles } = await import('./sourcePack.ts');
  const pack = { ...STUB_PACK, unmet: ['Warden Dena Sar'] };
  assert.ok(!strangerRoles(pack, [{ name: 'Lord Ilyr', as: 'the lord' }, { name: 'Dena Sar', as: 'the warden' }]).some(r => r.name.includes('Ilyr')), 'a met or world figure keeps their name');
  assert.equal(tidyRoles('Ilyr’s the collector arrives.'), 'Ilyr’s collector arrives.');
  console.log('storyboard selfcheck: layering limit, percent views, roles OK');
}

// The plan: one tool and one move per beat, and the shots held to it.
{
  const { checkPlan, followPlan } = await import('./composition.ts');
  const { checkShotPlan, repairShotPlan } = await import('./shotPlan.ts');
  assert.deepEqual(checkShotPlan(d.roadmap, d.composition.plan), []);
  assert.deepEqual(checkPlan(d.roadmap, d.composition), []);
  const allHeld = structuredClone(d.composition);
  allHeld.plan.forEach(p => { p.tool = 'held'; });
  assert.ok(checkShotPlan(d.roadmap, allHeld.plan).some(p => p.includes('Every beat is "held"')));
  assert.ok(checkPlan(d.roadmap, allHeld).some(p => p.includes('has a paired shot but its plan says')));
  const stills = structuredClone(d.composition);
  stills.plan.forEach(p => { p.move = 'hold'; });
  assert.deepEqual(repairShotPlan(d.roadmap, stills.plan).map(p => p.move), ['drift-in', 'drift-in', 'hold', 'hold'], 'holds past the limit drift');
  const dreamy = structuredClone(d.composition.plan);
  dreamy.forEach(p => { p.join = 'dissolve'; });
  assert.ok(checkShotPlan(d.roadmap, dreamy).some(p => p.includes('Every beat dissolves')));
  const wrong = structuredClone(d.composition.plan);
  wrong[0]!.grade = 'warm'; wrong[0]!.gradeBefore = 'warm';
  assert.equal(repairShotPlan(d.roadmap, wrong)[0]!.grade, 'neutral', 'a grade its beat does not feel falls back');
  const reveal = structuredClone(d.composition);
  reveal.plan[0]!.tool = 'reveal';
  assert.ok(checkShotPlan(d.roadmap, reveal.plan).some(p => p.includes('its move is "pan" or "tilt"')));
  // A drift the plan names is made, and the beat's join becomes its transition.
  const flat = structuredClone(d.composition);
  flat.shots[0]!.camera = { from: { x: 40, y: 50, zoom: 120 }, to: { x: 40, y: 50, zoom: 120 }, easing: 'linear' };
  flat.plan[0]!.join = 'dissolve';
  const made = followPlan(flat).shots[0]!;
  assert.ok(made.camera.to.zoom > made.camera.from.zoom, 'drift-in made');
  assert.equal(made.transition, 'dissolve');
  assert.equal(followPlan(flat).shots[3]!.transition, 'state-dissolve', 'a pair keeps its state-dissolve');
  console.log('storyboard selfcheck: the plan OK');
}

// The plan's repairs on what 20b missed: an unmarked pair, figures without their planned layering, a pan on a
// landscape canvas, too many holds, a stop off its subject, and a "no bright sunlight" read as asking for it.
{
  const { followPlan } = await import('./composition.ts');
  const loose = structuredClone(d.composition);
  loose.shots[4]!.pairOf = null;
  assert.equal(followPlan(loose).shots[4]!.pairOf, 's4', 'the planned pair is marked');
  const arrive = structuredClone(d.composition);
  arrive.plan[1]!.tool = 'arrival';
  arrive.shots[1]!.layers.push({ id: 'walker', role: 'subject', shows: 'A traveller walks in at the far door.', cast: [], reuse: null, depth: 1.2, appear: 0.4, leave: null });
  assert.equal(followPlan(arrive).shots[1]!.layering, 'arrival');
  const pan = structuredClone(d.composition);
  pan.plan[0]!.move = 'pan';
  pan.shots[0]!.camera = { from: { x: 30, y: 50, zoom: 100 }, to: { x: 70, y: 50, zoom: 100 }, easing: 'linear' };
  assert.equal(followPlan(pan).shots[0]!.canvas, 'wide');
  const off = structuredClone(d.composition);
  off.shots[0]!.subjectAt = { x: 90, y: 90 };
  off.shots[0]!.camera = { from: { x: 20, y: 20, zoom: 150 }, to: { x: 20, y: 20, zoom: 160 }, easing: 'linear' };
  assert.ok(!checkComposition(STUB_PACK, d.roadmap, d.cast, followPlan(off)).some(p => p.includes('out of view')));
  const dark = structuredClone(d.composition);
  dark.look.light = 'low light, deep shadow, no bright sunlight or cheerful colours';
  assert.ok(!checkComposition({ ...STUB_PACK, genre: { setting: 'fantasy', tone: 'horror' } }, d.roadmap, d.cast, dark).some(p => p.includes('horror campaign')));
  console.log('storyboard selfcheck: plan repairs OK');
}

// A jump in time fades to black before it; weather the plan gives a beat stays out of its indoor shots.
{
  const { repairShotPlan } = await import('./shotPlan.ts');
  const { followPlan } = await import('./composition.ts');
  const later = structuredClone(d.roadmap);
  later.beats[2]!.happens = 'Years passed, and the shaft was sealed.';
  assert.equal(repairShotPlan(later, d.composition.plan)[1]!.join, 'fade-black');
  assert.equal(repairShotPlan(d.roadmap, d.composition.plan)[1]!.join, 'cut', 'no jump, no fade');
  const inside = structuredClone(d.composition);
  inside.plan[0]!.effects = ['snow', 'flicker'];
  inside.shots[0]!.says = 'The keeper sits in the cellar by one lamp.';
  assert.deepEqual(followPlan(inside).shots[0]!.effects.map(e => e.kind), ['flicker']);
  console.log('storyboard selfcheck: time jumps and indoor weather OK');
}

// A pair whose after is left neutral takes the grade its after-feeling calls for.
{
  const { repairShotPlan } = await import('./shotPlan.ts');
  const sad = structuredClone(d.roadmap);
  sad.beats[3]!.feelingAfter = 'grief';
  const flat = structuredClone(d.composition.plan);
  flat[3]!.grade = 'neutral'; flat[3]!.gradeBefore = 'neutral';
  assert.equal(repairShotPlan(sad, flat)[3]!.grade, 'cold');
  console.log('storyboard selfcheck: pair after-grade OK');
}

// A planned pan the shot didn't make is made, on a wide canvas, ending on the subject.
{
  const { followPlan, checkPlan } = await import('./composition.ts');
  const pan = structuredClone(d.composition);
  pan.plan[0]!.move = 'pan';
  pan.shots[0]!.subjectAt = { x: 70, y: 50 };
  const made = followPlan(pan);
  assert.equal(made.shots[0]!.canvas, 'wide');
  assert.deepEqual([made.shots[0]!.camera.from.x, made.shots[0]!.camera.to.x], [15, 70]);
  assert.ok(!checkPlan(d.roadmap, made).some(p => p.includes('makes a')));
  console.log('storyboard selfcheck: planned pans made OK');
}

// A pair with no push is given one; a plan subject must be named in its beat.
{
  const { repairPairs } = await import('./composition.ts');
  const { checkShotPlan } = await import('./shotPlan.ts');
  const still = structuredClone(d.composition);
  for (const i of [3, 4]) still.shots[i]!.camera = { from: { x: 50, y: 50, zoom: 100 }, to: { x: 50, y: 50, zoom: 100 }, easing: 'linear' };
  const pushed = repairPairs(still);
  assert.ok(pushed.shots[3]!.camera.to.zoom >= 200 && pushed.shots[4]!.camera.from.zoom === pushed.shots[3]!.camera.to.zoom && pushed.shots[4]!.camera.to.zoom === 100);
  const vague = structuredClone(d.composition.plan);
  vague[0]!.subject = 'the protagonist';
  assert.ok(checkShotPlan(d.roadmap, vague).some(p => p.includes("isn't in the beat")));
  console.log('storyboard selfcheck: pair push and plan subject OK');
}

// A world or dungeon board never pictures the party.
{
  const shown = structuredClone(d.composition);
  shown.shots[0]!.layers[0]!.shows = 'The party stands before the shaft at dusk.';
  assert.ok(checkComposition(STUB_PACK, d.roadmap, d.cast, shown).some(p => p.includes('pictures the party')));
  console.log('storyboard selfcheck: party never pictured OK');
}

// A pair mark on the first shot naming an id that isn't there moves to the second shot of that beat.
{
  const { repairPairs } = await import('./composition.ts');
  const odd = structuredClone(d.composition);
  odd.shots[3]!.pairOf = 'b4-second'; odd.shots[4]!.pairOf = null;
  const fixed = repairPairs(odd);
  assert.deepEqual([fixed.shots[3]!.pairOf, fixed.shots[4]!.pairOf], [null, 's4']);
  console.log('storyboard selfcheck: misplaced pair mark OK');
}

// An arrival whose figure never comes or goes is given its entrance.
{
  const { followPlan } = await import('./composition.ts');
  const still = structuredClone(d.composition);
  still.plan[1]!.tool = 'arrival';
  still.shots[1]!.layering = 'arrival';
  still.shots[1]!.layers.push({ id: 'walker', role: 'subject', shows: 'A traveller stands at the far door.', cast: [], reuse: null, depth: 1.2, appear: 0, leave: null });
  assert.equal(followPlan(still).shots[1]!.layers.at(-1)!.appear, 0.3);
  console.log('storyboard selfcheck: arrival entrance OK');
}
