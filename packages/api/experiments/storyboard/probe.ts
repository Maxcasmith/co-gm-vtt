// From packages/api: pnpm exec tsx experiments/storyboard/probe.ts [fixture-name ...]
// Runs the storyboard director passes (text only, no images) on the local model and writes a report per run.
// Fixtures: saved games (a hero, a world, a crawl) plus invented backstories. None of them appear in any prompt.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { buildAdapter } from '@/providers/index.ts';
import { characterPack, dungeonPack, worldPack, type SourcePack } from '@/storyboard/sourcePack.ts';
import { directStoryboard, type Direction } from '@/storyboard/pipeline.ts';
import { wordCount } from '@/storyboard/runPass.ts';
import { archiveStoryboard } from '@/storyboard/archive.ts';

const model = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const provider = buildAdapter({ provider: 'custom', model, baseUrl: process.env.ADAPT_URL ?? 'http://localhost:8008/v1' }, '', {
  temperature: Number(process.env.ADAPT_TEMPERATURE ?? 0.6), reasoning_effort: 'medium', max_tokens: 12000,
});
const RUNS = Number(process.env.RUNS ?? 1);
const OUT = path.resolve('experiments/storyboard/reports');

const read = async (p: string) => JSON.parse(await readFile(p, 'utf8'));
const MOURNE = 'storage/campaigns/the-briar-courts-of-mourne';
const CRAWL = 'storage/backups/saved-adventure-the-tribe-must-die-2026-10-28';

async function fixtures(): Promise<Record<string, () => Promise<SourcePack>>> {
  return {
    cress: async () => {
      const c = await read(`${MOURNE}/party/5f962d35-9ea4-42d2-9ac5-b88e5660d536/character.json`);
      return characterPack(c, true);
    },
    lockkeeper: async () => characterPack({
      name: 'Odo Fenn', species: 'Halfling', class: 'Fighter', background: 'Guard', gender: 'Male',
      appearance: 'Short and broad, grey-streaked beard, a dented iron helm two sizes too big.',
      backstory: 'Odo kept the river lock at Dunmere for twenty years, the same as his mother before him. Every barge that passed paid a copper and a story, and Odo knew every captain by name. Last spring a captain he trusted paid him double to open the gates at night and look away. Odo took the coin. By morning the lower village was flooded and six houses were gone; the barge was never seen again. The council stripped him of the lock. Odo has spent the coin twice over paying for the rebuilding, and he has heard the same captain now runs cargo on the coast road. He wants to see the man stand in front of the people of Dunmere.',
    }, false),
    apprentice: async () => characterPack({
      name: 'Ysolde Marr', species: 'Elf', class: 'Wizard', background: 'Sage', gender: 'Female',
      appearance: 'Tall, ink-stained fingers, cropped black hair, a patched blue scholar\'s coat.',
      backstory: 'Ysolde copied maps in the archive at Callow Spire. She was not supposed to read them, only copy them. One map showed a valley that every other map left blank. When she asked her master about it, he burned the map in front of her and sent her to the lower stacks for a year. She made a second copy before he burned it. Her master died that winter. She left the archive with the copy sewn inside her coat, and she has not told anyone what she thinks is in that valley.',
    }, false),
    mourne: async () => {
      const st = await read(`${MOURNE}/worldgen.json`);
      const region = st.regions[0]; const town = region.settlements.find((s: { slug: string }) => s.slug === st.startSlug);
      return worldPack({
        name: st.world.name, overview: st.world.overview, currentState: st.world.currentState,
        town: { name: town.name, region: region.name, character: town.brief.character, draw: town.brief.draw, tension: town.brief.tension },
        seal: st.pass1.seal, scene: { place: "Saint Orra's Steps", happens: st.pass1.scene.happens },
      });
    },
    crawl: async () => {
      const st = await read(`${CRAWL}/crawlgen.json`);
      return dungeonPack({ title: 'The Tribe Must Die', synopsis: st.synopsis, goal: st.opening.map((o: { name: string; description: string }) => `${o.name}: ${o.description}`).join('\n'), lore: await readFile(`${CRAWL}/lore.md`, 'utf8') });
    },
  };
}

function report(name: string, run: number, d: Direction, ms: number): string {
  const lines = d.script.beats.flatMap(b => b.lines);
  const out = [
    `# ${name} #${run} — ${Math.round(ms / 1000)}s, ${wordCount(lines.join(' '))} words, ${d.film.shots.length} shots, revised: ${d.revised.join(', ') || 'none'}`,
    `Hidden: ${d.pack.hidden.join(', ') || '—'}`,
    `\n## Roadmap\nSpeaker: ${d.roadmap.speaker.who} (${d.roadmap.speaker.person}) — ${d.roadmap.speaker.stance}\nWant: ${d.roadmap.want}\nObstacle: ${d.roadmap.obstacle}\nStake: ${d.roadmap.stake}\nHandoff: ${d.roadmap.handoff}\nEcho: "${d.roadmap.echo.phrase}" (${d.roadmap.echo.firstMeaning} → ${d.roadmap.echo.lastMeaning})\nMotif: ${d.roadmap.motif}\nKeep open: ${d.roadmap.keepOpen.join('; ')}`,
    ...d.roadmap.beats.map((b, i) => `${i + 1}. [${b.purpose}] ${b.happens} (${b.feelingBefore} → ${b.feelingAfter})${b.link ? ` — link: ${b.link}` : ''}`),
    `\n## Cast\n${[...d.cast.people.map(p => `- ${p.name}${p.isHero ? ' (hero)' : ''}: ${p.traits}`), ...d.cast.things.map(t => `- ${t.name}: ${t.traits}`)].join('\n')}`,
    `\n## Film`,
    ...d.film.shots.map((s, i) => {
      const c = d.composition.shots[i]!;
      return `### ${i + 1}. ${s.beat} · ${s.canvas} ${c.framing}${s.pairOf ? ` · pair of ${s.pairOf}` : ''} · ${s.transition.effect}\n> ${s.lines.join(' ') || '(silent)'}\n\nSays: ${c.says}\nLight: ${c.light}\nCamera: (${s.camera.from.x},${s.camera.from.y},${s.camera.from.zoom}) → (${s.camera.to.x},${s.camera.to.y},${s.camera.to.zoom})\nGrade: ${s.grade ? `${s.grade.from}${s.grade.to ? ` → ${s.grade.to}` : ''}` : 'neutral'} · Atmosphere: ${s.effects?.map(e => `${e.kind} (${e.strength})`).join(', ') || '—'}\nLayers: ${c.layers.map(l => `${l.role}${l.reuse ? ` reuse ${l.reuse}` : ''} d${l.depth}${l.fade !== 'none' ? ` fade-${l.fade}` : ''}: ${l.shows}`).join(' | ')}`;
    }),
    `\n## Critic\nListener: who ${d.review.listening.who}; wants ${d.review.listening.wants}; stakes ${d.review.listening.stakes}; ends ${d.review.listening.whereItEnds}\nUnclear: ${d.review.listening.unclear.join(' | ') || '—'}\nScript ${d.review.verdict.script.pass ? 'PASS' : 'FAIL'}: ${d.review.verdict.script.notes.join(' | ')}\nPictures ${d.review.verdict.pictures.pass ? 'PASS' : 'FAIL'}: ${d.review.verdict.pictures.notes.join(' | ')}`,
    `\n## Engine checks still failing\n${Object.entries(d.problems).flatMap(([k, v]) => v.map(p => `- ${k}: ${p}`)).join('\n') || '—'}`,
  ];
  return out.join('\n');
}

const all = await fixtures();
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(all);
await mkdir(OUT, { recursive: true });
const sections: string[] = [];
for (const name of names) {
  const pack = await all[name]!();
  for (let run = 1; run <= RUNS; run++) {
    const start = Date.now();
    try {
      const d = await directStoryboard(provider, pack, { onProgress: (f, l) => console.log(`  ${name} #${run} ${Math.round(f * 100)}% ${l}`) });
      const text = report(name, run, d, Date.now() - start);
      console.log(text);
      sections.push(text);
      await writeFile(path.join(OUT, `${name}-${run}.json`), JSON.stringify(d, null, 2));
      await archiveStoryboard(d, { source: 'probe', model });
    } catch (err) {
      const text = `# ${name} #${run} — FAILED\n${err instanceof Error ? err.stack : String(err)}`;
      console.error(text);
      sections.push(text);
    }
  }
}
await writeFile(path.join(OUT, `report.${model.replace(/\W+/g, '_')}.md`), sections.join('\n\n---\n\n'));
