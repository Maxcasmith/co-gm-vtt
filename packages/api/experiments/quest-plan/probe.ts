// PROBE — the quest planner's two passes (src/quests/plan.ts writePasses: the truth, then the parts written from it)
// on the local model, over neutral seeds of every size, with and without a twist. Read the plans against
// experiments/quest-plan/benchmarks.md. The engine's checks run as in the game: each pass gets one retry naming its gaps.
// Seeds are made up for this probe and resemble neither benchmark.
//   npx tsx experiments/quest-plan/probe.ts [seed-index…]   (from packages/api)   RUNS=2 for repeats; EFFORT=low|medium; TAG=x names the report
process.env.LLM_STUB = '1';
import { writeFileSync } from 'node:fs';
import { buildAdapter } from '@/providers/index.ts';
import { writePasses, type PassInput } from '@/quests/plan.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://192.168.0.118:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 1);
const base = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.8, reasoning_effort: process.env.EFFORT ?? 'low', max_tokens: 6000 });
let calls = 0;
const llm = { ...base, stream: async (p: string, on: (t: string) => void) => { calls++; return base.stream(p, on); } };

type Seed = Omit<PassInput, 'level'> & { level?: number };
const SEEDS: Seed[] = [
  {
    quest: { name: 'The Missing Survey Team', description: 'The mine foreman wants to know what happened to the four surveyors who went into the hills a week ago.' },
    giver: '# Foreman Brannoc\n**Role:** foreman of the Copperhead mine | **Personality:** blunt, guilty-looking, chews his beard\n**Motivation:** keep the mine open — the owners will close it if the new seam isn\'t found.\n',
    town: '# Ironreach\nA mining town of slate roofs and slag heaps. The copper seam is failing; half the shafts are shut.\n', townName: 'Ironreach',
    known: ['The Lamp and Pick (a place)', 'The Assay Office (a place)', 'widow torrin (a person)'],
    sites: [{ name: 'Whistle Gorge', brief: 'A narrow gorge where the wind howls through old tunnels.' }, { name: 'The Dwarfholt Shaft', brief: 'A sealed dwarven mine entrance, older than the town.' }],
    size: 'large', twist: true,
  },
  {
    quest: { name: 'Bad Water', description: 'The apothecary says people who drink from the square\'s well are falling sick, and wants to know why.' },
    giver: '# Mistress Ilsabet\n**Role:** apothecary | **Personality:** precise, impatient, kind to children\n**Motivation:** stop the sickness before it reaches the orphanage.\n',
    town: '# Marrowgate\nA crowded market town on a trade road. Two guilds — the dyers and the brewers — feud over water rights.\n', townName: 'Marrowgate',
    known: ['The Dyers\' Hall (a place)', 'The Brewhouse (a place)', 'The Orphanage of St Ama (a place)', 'master dyer pell (a person)'],
    sites: [], size: 'medium', twist: true,
  },
  {
    quest: { name: 'Torn Nets', description: 'An old fisher wants to know who keeps cutting her nets at night.', reward: { text: '8 sp', coin: { denom: 'silver', amount: 8 } } },
    giver: '# Old Wenna\n**Role:** fisher | **Personality:** sharp-tongued, proud\n',
    town: '# Saltby\nA fishing village of tarred huts on a shingle beach.\n', townName: 'Saltby', known: ['The Net Shed (a place)'], sites: [], size: 'small', twist: false,
  },
  {
    quest: { name: 'The Stolen Relic', description: 'The abbot wants the saint\'s finger-bone back before the pilgrims arrive for the feast.' },
    giver: '# Abbot Cedric\n**Role:** abbot of Saint Hollin\'s | **Personality:** gentle, evasive about money\n**Secret:** the abbey is deep in debt.\n',
    town: '# Hollin\'s Rest\nA pilgrim town around a hilltop abbey. Inns, relic-sellers, and beggars.\n', townName: 'Hollin\'s Rest',
    known: ['The Pilgrim\'s Cup (a place)', 'The Abbey Library (a place)', 'brother anselm (a person)'],
    sites: [{ name: 'The Drowned Chapel', brief: 'A chapel half sunk in a marsh, abandoned a century ago.' }, { name: 'Saint\'s Cave', brief: 'The cave where the saint lived as a hermit.' }],
    size: 'large', twist: true,
  },
  {
    quest: { name: 'The Scarecrow Walks', description: 'Farmers say a scarecrow has been seen walking the fields at night. Someone posted a reward for the truth.', reward: { text: '15 sp', coin: { denom: 'silver', amount: 15 } } },
    giver: '# Farmer Hobbe\n**Role:** tenant farmer | **Personality:** superstitious, stubborn\n',
    town: '# Barleycombe\nA farming hamlet. The harvest is late and the lord\'s steward is pressing for rent.\n', townName: 'Barleycombe',
    known: ['The Tithe Barn (a place)', 'steward marlow (a person)'], sites: [], size: 'medium', twist: false,
  },
  {
    quest: { name: 'Deserters', description: 'The fort captain wants the five soldiers who deserted last week brought back, alive if possible.' },
    giver: '# Captain Aldra Voss\n**Role:** commander of Fort Harrow | **Personality:** hard, fair, tired\n**Motivation:** keep the border held with too few soldiers.\n',
    town: '# Fort Harrow\nA timber fort on a cold border river, short of men and food.\n', townName: 'Fort Harrow',
    known: ['The Mess Hall (a place)', 'The Stockade (a place)', 'sergeant kell (a person)'],
    sites: [{ name: 'Redwater Ford', brief: 'A shallow crossing where smugglers camp.' }, { name: 'The Broken Tower', brief: 'A ruined watchtower on a hill across the river.' }],
    size: 'large', twist: false,
  },
  {
    // A clerical seed: its "wants" must still be the part only the party can do, never the giver's own bookwork.
    quest: { name: 'The Short Tolls', description: 'The bridge-warden wants to know why the toll chest comes up lighter than the tally every week.' },
    giver: '# Warden Osric Lane\n**Role:** keeper of the Kingsbridge toll | **Personality:** fussy, honest, frightened of the magistrate\n',
    town: '# Kingsbridge\nA market town at a stone bridge; the toll pays for the bridge\'s upkeep and the magistrate audits it at midsummer.\n', townName: 'Kingsbridge',
    known: ['The Toll House (a place)', 'The Ferryman\'s Rest (a place)', 'clerk dunstan (a person)'], sites: [], size: 'medium', twist: true,
  },
  // Shape seeds (2026-11-09): quests that read as escort, recover and defend, so each shape's rules get exercised.
  {
    quest: { name: 'The Healer\'s Crossing', description: 'The herbwife needs her apprentice and a chest of fever-cures brought safely over the marsh road to a quarantined village.' },
    giver: '# Mother Hesk\n**Role:** herbwife of Fenwick | **Personality:** brisk, anxious, sharp-tongued\n**Motivation:** the fever will kill the village before the roads dry.\n',
    town: '# Fenwick\nA reed-thatched village on stilts at the edge of a great marsh.\n', townName: 'Fenwick',
    known: ['The Drying Sheds (a place)', 'apprentice tamsin (a person)'], sites: [], size: 'medium', twist: false,
  },
  {
    quest: { name: 'The Stolen Bell', description: 'The temple\'s silver bell was taken from its tower in the night, and the priest wants it back before the feast.' },
    giver: '# Father Ambrose\n**Role:** priest of the Lantern Chapel | **Personality:** gentle, stubborn, poor\n',
    town: '# Hollin\nA hill town of goat farms and one stone chapel.\n', townName: 'Hollin',
    known: ['The Lantern Chapel (a place)', 'The Goat and Thistle (a place)'],
    sites: [{ name: 'Crowfoot Caves', brief: 'Limestone caves above the goat pastures.' }], size: 'large', twist: true,
  },
  {
    quest: { name: 'Before the Raiders Come', description: 'Scouts saw raiders burning farms two valleys over; the headwoman asks the party to help the village hold when they arrive.' },
    giver: '# Headwoman Ysolde\n**Role:** headwoman of Brackmoor | **Personality:** calm, practical, grieving a son\n',
    town: '# Brackmoor\nA walled farming village with a single gate and a millpond.\n', townName: 'Brackmoor',
    known: ['The Gatehouse (a place)', 'The Millpond (a place)', 'smith gerran (a person)'], sites: [], size: 'small', twist: false,
  },
];

const pick = process.argv.slice(2).map(Number);
const out: string[] = [`# Quest plan probe — ${MODEL} (effort ${process.env.EFFORT ?? 'low'})\n`];
for (const [i, seed] of SEEDS.entries()) {
  if (pick.length && !pick.includes(i)) continue;
  for (let run = 1; run <= RUNS; run++) {
    const before = calls, started = Date.now();
    const got = await writePasses(llm, { level: 3, ...seed }).catch(err => { console.error(err); return null; });
    const head = `## ${i}. ${seed.quest.name} — ${got?.premise.shape ?? '?'}, ${seed.size}${seed.twist ? ' + twist' : ''} #${run} (${calls - before} calls, ${Math.round((Date.now() - started) / 1000)}s)`;
    if (!got) { out.push(`${head}\n**FAILED** — unusable after retries\n`); console.log(`${head} FAILED`); continue; }
    const { premise: p, phases: f } = got;
    const text = [head,
      `**Truth:** ${p.truth}`, p.giverBelieves && `**Giver believes:** ${p.giverBelieves}`, `**Stakes:** ${p.stakes}`, `**Wants:** ${p.wants}`, `**Offer:** ${p.offer.amount} ${p.offer.denom} (can pay ${p.canPay.amount} ${p.canPay.denom})`,
      p.site && `**Site:** ${p.site.name} — ${p.site.brief}`, p.villain && `**Villain:** ${p.villain.name} — ${p.villain.what}${p.villain.canFight ? '' : ' (won\'t fight)'}`,
      `**Hook:** ${f.hook}`,
      ...f.leads.map(l => `- **${l.kind}:** ${l.who}, at ${l.where}${l.inTown ? '' : ` (${l.hint})`} — ${l.tells}`),
      f.setback?.twist && `**Twist (${f.setback.twistWho}):** ${f.setback.twist}\n**Clue first:** ${f.setback.clue}`,
      f.setback && `**Choice:** ${f.setback.choice.question}\n${f.setback.choice.options.map(o => `  - ${o.choice} — costs: ${o.cost}`).join('\n')}`,
      `**Becomes:** ${f.resolution.next.name} — ${f.resolution.next.description}`, `**Remembered:** ${f.resolution.remembered}`,
      `**Loose end:** ${f.resolution.looseEnd.name} — ${f.resolution.looseEnd.description}${f.resolution.looseEnd.needsVillainFree ? ' (if the villain goes free)' : ''}`,
    ].filter(Boolean).join('\n');
    out.push(`${text}\n`);
    console.log(`\n${text}`);
  }
}
const file = new URL(`./report.${MODEL.replace(/\W+/g, '_')}${process.env.TAG ? `.${process.env.TAG}` : ''}.md`, import.meta.url);
writeFileSync(file, out.join('\n'));
console.log(`\n→ ${file.pathname}`);
