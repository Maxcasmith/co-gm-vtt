// Layout-only probe (local model): skeleton → phases → floor plan → building layout, rendered as ASCII with the numbers
// that say whether a plan interlocks — the busiest room, rooms in a notch, straight runs. No rooms written, no roster.
// `npx tsx experiments/manifest-split/layoutProbe.ts` from packages/api.
import { readFileSync } from 'fs';
import { inRoom } from 'shared';
await import('@/session-processor/imagePrompts.ts'); // app import order, as compare.ts
const { writeSkeleton, writePhases } = await import('@/dungeon/manifestStages.ts');
const { writeFloorPlan } = await import('@/dungeon/floorPlanStage.ts');
const { generateBuildingLayout, MAX_LINKS } = await import('@/dungeon/buildingLayout.ts');
const { localAdapter } = await import('./local.ts');

const CB = 'storage/saved-adventures/castle-black';
const cbGen = JSON.parse(readFileSync(`${CB}/crawlgen.json`, 'utf8')) as { synopsis: string; chain?: { id: string; name: string; description: string }[] };
const CASES = [
  { name: 'Castle Black', story: cbGen.synopsis, lore: readFileSync(`${CB}/lore.md`, 'utf8'), opening: (cbGen.chain ?? []).slice(0, 1) },
  { name: 'The Sunken Shrine', story: 'A flooded temple held by a fish-folk cult that worships an aquatic horror.', opening: [] },
  { name: 'Gallowmere Keep', story: 'A bandit hillfort on the frontier, raiders holding the valley to ransom.', opening: [] },
];
const quiet = () => {};

await Promise.all(CASES.map(async c => {
  const t0 = Date.now();
  const ctx = { name: c.name, dungeonType: 'dungeon-crawl', story: c.story, ...(c.lore ? { lore: c.lore } : {}), opening: c.opening, partyLevel: 3, roomRange: [14, 20] as [number, number], crawl: true, timeBlock: '', genreBlock: '', themeFallback: 'use high_fantasy' };
  const skeleton = await writeSkeleton(ctx, localAdapter, quiet, quiet);
  if (!skeleton) return console.log(`== ${c.name}: no skeleton`);
  const phases = await writePhases(ctx, skeleton, localAdapter, quiet, quiet);
  const plan = await writeFloorPlan(ctx, skeleton, phases, localAdapter, quiet, quiet);
  if (!plan) return console.log(`== ${c.name}: no floor plan`);
  const out: string[] = [`== ${c.name} — ${plan.length} rooms, ${Math.round((Date.now() - t0) / 1000)}s`];
  const { cells, rooms } = generateBuildingLayout({ rooms: plan } as never);
  const planned = new Set(plan.flatMap(r => r.connectsTo.map(n => [r.name, n].sort().join('|'))));
  const loops = [...new Set(rooms.flatMap(r => (r.connectsTo ?? []).map(n => [r.name, n].sort().join('|'))))].filter(k => !planned.has(k));
  const busiest = [...rooms].sort((a, b) => (b.connectsTo?.length ?? 0) - (a.connectsTo?.length ?? 0))[0]!;
  const box = (r: typeof rooms[number], x: number, y: number) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
  const nested = rooms.filter(r => rooms.some(o => o !== r && o.notches && [[r.x, r.y], [r.x + r.width - 1, r.y], [r.x, r.y + r.height - 1], [r.x + r.width - 1, r.y + r.height - 1]].some(([x, y]) => box(o, x!, y!)))).length;
  const hallLinks = plan.filter(r => r.isHallway).map(r => r.connectsTo.length);
  out.push(`busiest: ${busiest.name} ${busiest.connectsTo?.length} links (max ${MAX_LINKS}) · hallways ${hallLinks.length} (links ${hallLinks.join(',') || '-'}) · shaped ${rooms.filter(r => r.shape).length}/${rooms.length} · in a notch ${nested} · loops added ${loops.length}${loops.length ? ` (${loops.map(k => k.replace('|', '–')).join(', ')})` : ''}`);
  const floors = [...new Set(rooms.map(r => r.floor ?? 0))];
  rooms.forEach((r, i) => out.push(`${String.fromCharCode(97 + i)} ${r.name}${r.floor ? ` [floor ${r.floor}]` : ''} ${r.shape ?? ''}${r.isHallway ? ' HALL' : ''} -> ${(r.connectsTo ?? []).join(', ')}`));
  const ys = cells.map((row, y) => row.some(v => v) ? y : -1).filter(y => y >= 0), xs = cells[0]!.map((_, x) => cells.some(row => row[x]) ? x : -1).filter(x => x >= 0);
  for (let y = Math.min(...ys) - 1; y <= Math.max(...ys) + 1; y++) {
    let s = '';
    for (let x = Math.min(...xs) - 1; x <= Math.max(...xs) + 1; x++) { const i = rooms.findIndex(r => inRoom(r, x, y)); s += !cells[y]?.[x] ? '#' : i >= 0 ? String.fromCharCode(97 + i) : '+'; }
    out.push(s);
  }
  console.log(out.join('\n') + `\n(floors: ${floors.join(', ')})\n`);
}));
process.exit(0);
