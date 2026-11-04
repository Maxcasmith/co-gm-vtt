// Check for NPC face picking — `LLM_STUB=1 tsx src/npcFaces.selfcheck.ts` from packages/api. Pure: no storage, no image calls.
import assert from 'node:assert';
import { seededRandom, type EnemyStatBlock, type NpcFaceMap } from 'shared';
import { faceGenderOf, faceSpeciesOf, faceUrl, isFaceUrl, lookFromWords, lookOnTheSpot, pickFaces, withNpcFaces, worldNpcFace } from './npcFaces.ts';
import { processVdmResponse } from './tag-processor.ts';

const map: NpcFaceMap = {
  Dwarf: { Female: [{ id: 'a', createdAt: 0, faces: ['face_01.jpg', 'face_02.jpg'] }, { id: 'b', createdAt: 0, faces: ['face_07.jpg'] }] },
};
const roll = seededRandom('faces');

const three = pickFaces(map, 'Dwarf', 'Female', undefined, 3, roll);
assert.strictEqual(new Set(three).size, 3, 'no face repeats while the pool lasts');
assert(three.includes(faceUrl('Dwarf', 'Female', 'b', 'face_07.jpg')), 'faces come from every set');
assert(three.every(isFaceUrl));

const five = pickFaces(map, 'Dwarf', 'Female', undefined, 5, roll);
assert.strictEqual(five.length, 5, 'past the pool it starts over rather than coming up short');
assert.strictEqual(new Set(five.slice(0, 3)).size, 3);

assert.deepStrictEqual(pickFaces(map, 'Dwarf', 'Male', undefined, 2, roll), [], 'no set for that gender: no faces');
assert.deepStrictEqual(pickFaces(map, 'Elf', 'Female', 'High Elf', 1, roll), [], 'no set for that species: no faces');
// Friendly NPCs wear faces; attackers, the boss and anyone without a matching set keep the catalogue portrait.
const TEMPLATE = '/api/creatures/x/y/humanoid/medium/commoner/portrait_01.jpg';
const person = (over: Partial<EnemyStatBlock>) => ({ id: 'p', name: 'P', creatureType: 'Humanoid', species: 'Dwarf', gender: 'Female', meets: 'talks', portraitSrc: TEMPLATE, ...over }) as EnemyStatBlock;
const [a, b, attacker, boss, noSet, beast] = withNpcFaces([
  person({ id: 'a' }), person({ id: 'b' }), person({ id: 'attacker', meets: 'attacks' }), person({ id: 'boss', isBoss: true }),
  person({ id: 'noSet', gender: 'Male' }), person({ id: 'beast', creatureType: 'Beast' }),
], map, roll);
assert(isFaceUrl(a!.portraitSrc) && isFaceUrl(b!.portraitSrc), 'friendly people wear faces');
assert.notStrictEqual(a!.portraitSrc, b!.portraitSrc, 'no two alike in one dungeon');
for (const kept of [attacker, boss, noSet, beast]) assert.strictEqual(kept!.portraitSrc, TEMPLATE, `${kept!.id} keeps its portrait`);
// Lineages: a Drow wears only Drow faces; one with no lineage, or none matching a set, keeps its portrait.
const elves: NpcFaceMap = { Elf: { Male: [{ id: 'd', createdAt: 0, subspecies: 'Drow', faces: ['face_01.jpg'] }, { id: 'h', createdAt: 0, subspecies: 'High Elf', faces: ['face_01.jpg'] }] } };
const elf = (over: Partial<EnemyStatBlock>) => person({ species: 'Elf', gender: 'Male', ...over });
const [drow, high, plain, wood] = withNpcFaces([elf({ subspecies: 'Drow' }), elf({ subspecies: 'High Elf' }), elf({}), elf({ subspecies: 'Wood Elf' })], elves, roll);
assert.strictEqual(drow!.portraitSrc, faceUrl('Elf', 'Male', 'd', 'face_01.jpg'), 'a Drow wears a Drow face');
assert.strictEqual(high!.portraitSrc, faceUrl('Elf', 'Male', 'h', 'face_01.jpg'), 'a High Elf wears a High Elf face');
assert.strictEqual(plain!.portraitSrc, TEMPLATE, 'an elf with no lineage gets no face');
assert.strictEqual(wood!.portraitSrc, TEMPLATE, 'no Wood Elf set: no face, never another lineage');
// World NPCs: race and gender read off the profile; a lineage species needs its lineage named.
assert.deepStrictEqual(faceSpeciesOf('Human'), { species: 'Human' });
assert.deepStrictEqual(faceSpeciesOf('wood elf'), { species: 'Elf', subspecies: 'Wood Elf' });
assert.deepStrictEqual(faceSpeciesOf('Drow'), { species: 'Elf', subspecies: 'Drow' }, 'a lineage names its species');
assert.deepStrictEqual(faceSpeciesOf('Gold Dragonborn'), { species: 'Dragonborn', subspecies: 'Gold' });
assert.strictEqual(faceSpeciesOf('Elf'), undefined, 'no lineage named: no guessed face');
assert.strictEqual(faceSpeciesOf('Satyr'), undefined);
assert.strictEqual(faceGenderOf('**Race:** Human | **Gender:** Female | **Occupation:** x\nHe said'), 'Female', 'the field beats pronouns');
assert.strictEqual(faceGenderOf('He asks for quantities and his guards obey him.'), 'Male', 'an older profile falls back to pronouns');
assert.strictEqual(faceGenderOf('# Nobody'), undefined);
assert(worldNpcFace('**Race:** Dwarf | **Gender:** Female | **Occupation:** x', map, undefined, roll)?.includes('/Dwarf/Female/'), 'race and gender pick the set');
assert.strictEqual(worldNpcFace('**Race:** Dwarf | **Gender:** Male | **Occupation:** x', map, undefined, roll), undefined, 'no set for that gender');
assert.strictEqual(worldNpcFace('**Race:** Elf | **Gender:** Male', elves, undefined, roll), undefined);
assert.strictEqual(worldNpcFace('**Race:** Drow | **Gender:** Male', elves, undefined, roll), faceUrl('Elf', 'Male', 'd', 'face_01.jpg'));
const dwarf = '**Race:** Dwarf | **Gender:** Female';
const first = worldNpcFace(dwarf, map, new Set(), roll)!;
const second = worldNpcFace(dwarf, map, new Set([first]), roll)!;
assert.notStrictEqual(second, first, 'another NPC already wearing a face: pick a different one');
assert(worldNpcFace(dwarf, map, new Set(pickFaces(map, 'Dwarf', 'Female', undefined, 3, roll)), roll), 'pool used up: repeat rather than no face');
console.log('npcFaces selfcheck OK');

// A painted checker behind a bust is cleared to real transparency; the bust (and a grey beard inside it) is kept.
{
  const { default: sharp } = await import('sharp');
  const { clearPaintedChecker } = await import('./npcFaces.ts');
  const checker = Array.from({ length: 64 }, (_, i) => `<rect x="${(i % 8) * 25}" y="${Math.floor(i / 8) * 25}" width="25" height="25" fill="${(i + Math.floor(i / 8)) % 2 ? '#cccccc' : '#ffffff'}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">${checker}<circle cx="100" cy="100" r="50" fill="#8a5a3c"/><rect x="85" y="110" width="30" height="20" fill="#d0d0d0"/></svg>`;
  const out = await clearPaintedChecker(await sharp(Buffer.from(svg)).png().toBuffer());
  const alphaAt = async (x: number, y: number) => (await sharp(out).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())[3];
  assert.strictEqual(await alphaAt(5, 5), 0, 'light checker square cleared');
  assert.strictEqual(await alphaAt(30, 5), 0, 'grey checker square cleared');
  assert.strictEqual(await alphaAt(100, 80), 255, 'the bust is kept');
  assert.strictEqual(await alphaAt(100, 120), 255, 'a grey beard inside the bust is kept — not connected to the edge');
  console.log('npcFaces checker selfcheck OK');
}

// Near-transparent residue at the edge (alpha 1-23 carrying a faint checker) is cleared too.
{
  const { default: sharp } = await import('sharp');
  const { clearPaintedChecker } = await import('./npcFaces.ts');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#806040" fill-opacity="0.06"/><circle cx="50" cy="50" r="25" fill="#8a5a3c"/></svg>`;
  const out = await clearPaintedChecker(await sharp(Buffer.from(svg)).png().toBuffer());
  assert.strictEqual((await sharp(out).extract({ left: 3, top: 3, width: 1, height: 1 }).raw().toBuffer())[3], 0, 'faint residue cleared');
  assert.strictEqual((await sharp(out).extract({ left: 50, top: 50, width: 1, height: 1 }).raw().toBuffer())[3], 255, 'the bust is kept');
  console.log('npcFaces residue selfcheck OK');
}

// White hair touching the edge of a properly transparent cell is kept — only residue goes, never light hair.
{
  const { default: sharp } = await import('sharp');
  const { clearPaintedChecker } = await import('./npcFaces.ts');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="0" y="20" width="40" height="60" fill="#e8e6e4"/><circle cx="55" cy="50" r="25" fill="#5a5470"/></svg>`;
  const out = await clearPaintedChecker(await sharp(Buffer.from(svg)).png().toBuffer());
  assert.strictEqual((await sharp(out).extract({ left: 1, top: 50, width: 1, height: 1 }).raw().toBuffer())[3], 255, 'white hair at the edge is kept');
  console.log('npcFaces hair selfcheck OK');
}

// A floating bust is seated: trimmed, centred, its flat chest cut on the bottom edge, nearly-solid pixels made solid.
{
  const { default: sharp } = await import('sharp');
  const { clearPaintedChecker, seatBust } = await import('./npcFaces.ts');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect x="60" y="40" width="80" height="90" fill="#8a5a3c" fill-opacity="0.96"/></svg>`;
  const out = await seatBust(await clearPaintedChecker(await sharp(Buffer.from(svg)).png().toBuffer()), 384);
  const a = async (x: number, y: number) => (await sharp(out).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())[3];
  assert.strictEqual((await sharp(out).metadata()).width, 384);
  assert.strictEqual(await a(192, 382), 255, 'the chest cut sits on the bottom edge, and is solid');
  assert.strictEqual(await a(192, 8), 0, 'a little headroom above the head');
  assert.strictEqual(await a(2, 382), 0, 'centred — empty beside a narrower bust');
  console.log('npcFaces seat selfcheck OK');
}

// A transparent 5×5 sheet whose magenta lines are partly semi-transparent (as the model draws them) still cuts into
// 25, and no magenta survives at a face's edge.
{
  const { default: sharp } = await import('sharp');
  const { requestGridCells } = await import('./dungeon/gridCut.ts');
  const { clearPaintedChecker } = await import('./npcFaces.ts');
  const lines = [1, 2, 3, 4].map(k => {
    const p = Math.round(k * 1024 / 5), op = k % 2 ? 1 : 0.45; // every other line at ~45% alpha
    return `<rect x="${p - 4}" y="0" width="8" height="1024" fill="#ff00ff" fill-opacity="${op}"/><rect x="0" y="${p - 4}" width="1024" height="8" fill="#ff00ff" fill-opacity="${op}"/>`;
  }).join('');
  const busts = Array.from({ length: 25 }, (_, i) => `<circle cx="${(i % 5) * 204.8 + 102}" cy="${Math.floor(i / 5) * 204.8 + 100}" r="60" fill="#3c5a2a"/>`).join('');
  const sheet = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">${busts}${lines}</svg>`)).png().toBuffer();
  const magentaLine = (r: number, g: number, b: number, a: number) => a >= 64 && r > 170 && b > 170 && g < 110;
  const tiles = await requestGridCells({ request: async () => sheet, grid: 5, needed: 25, isBackground: () => false, isLinePixel: magentaLine, sourceDir: 'npc-faces/_selfcheck', sourcePrefix: 'x', label: 'selfcheck' });
  const { getMediaStore } = await import('./storage/index.ts');
  await getMediaStore().deletePrefix('npc-faces/_selfcheck');
  assert.strictEqual(tiles?.length, 25, 'semi-transparent magenta lines still found');
  const { data } = await sharp(await clearPaintedChecker(tiles![7]!)).raw().toBuffer({ resolveWithObject: true });
  let magenta = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 48 && data[i]! > 170 && data[i + 2]! > 170 && data[i + 1]! < 110) magenta++;
  assert.strictEqual(magenta, 0, 'no magenta line left on a face');
  console.log('npcFaces magenta-grid selfcheck OK');
}

// Someone nobody knows, built on the spot: the words' species and gender when they say it, the rest picked from the
// sets there are, and the Race written back reads as the same face set.
assert.deepStrictEqual(lookFromWords('the old fruit seller', 'The old woman keeps both hands on the basket. She looks you over.'), { gender: 'Female' });
assert.deepStrictEqual(lookFromWords('Dwarven smith', 'He wipes his hands.'), { species: 'Dwarf', gender: 'Male' });
assert.deepStrictEqual(lookFromWords('the drow at the bar', ''), { species: 'Elf', subspecies: 'Drow' });
assert.deepStrictEqual(lookFromWords('the barkeep', 'The room is loud.'), {});
const pool: NpcFaceMap = { ...elves, Dwarf: map.Dwarf! };
assert.deepStrictEqual(lookOnTheSpot('Dwarven smith', 'she nods', pool, roll), { race: 'Dwarf', gender: 'Female' });
const drowLook = lookOnTheSpot('the drow at the bar', 'He waves.', pool, roll)!;
assert.deepStrictEqual(drowLook, { race: 'Drow Elf', gender: 'Male' });
assert(worldNpcFace(`# X\n**Race:** ${drowLook.race} | **Gender:** ${drowLook.gender}\n`, pool, new Set(), roll), 'a built look finds its face');
const elfMan = lookOnTheSpot('an elf', 'the man', pool, roll)!;
assert(worldNpcFace(`# X\n**Race:** ${elfMan.race} | **Gender:** ${elfMan.gender}\n`, pool, new Set(), roll), 'an elf with no lineage said gets one picked, and its face');
const anyone = lookOnTheSpot('the barkeep', '', pool, roll)!;
assert(worldNpcFace(`# X\n**Race:** ${anyone.race} | **Gender:** ${anyone.gender}\n`, pool, new Set(), roll), 'nothing said: any face set');
assert.strictEqual(lookOnTheSpot('x', '', {}, roll), undefined, 'no face sets at all: nothing built');
// The DM's colon form opens the talk too, and carries the reply.
const opened = (await processVdmResponse('The old woman looks up. [[CONVERSATION:ENTER:the old fruit seller]]', { complete: async () => '{}', stream: async () => {} } as never)).effects.find(e => e.type === 'conversation_enter');
assert.deepStrictEqual(opened, { type: 'conversation_enter', npcName: 'the old fruit seller', seen: 'The old woman looks up.' });
console.log('npcFaces on-the-spot look selfcheck OK');
