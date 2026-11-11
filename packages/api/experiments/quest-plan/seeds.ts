// The quest seeds the quest-plan probe and the questline suites run (experiments/questlines/start.ts). Made up for
// these probes and resembling neither benchmark (benchmarks.md) — never copied into a prompt.
import type { PassInput } from '@/quests/plan.ts';
import type { QuestSize } from '@/quests/planTypes.ts';

export type Seed = Omit<PassInput, 'level' | 'shape' | 'goals' | 'questlineGoals'> & { level?: number };
export const SIZE: Record<string, QuestSize> = { 'a scene': 'small', 'a trail': 'medium', 'a dangerous place': 'large' };
export const SEEDS: Seed[] = [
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

