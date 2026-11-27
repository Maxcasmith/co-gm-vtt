// The landmark prompt (src/pointOfInterest.ts buildPoiSeedPrompt) on the campaign's own world-seed model — the provider
// world generation's seedPois call uses (worldGenProviders(config).seed), through the game's adapter. Prints the
// workflow's models, then each run's landmarks, for a human read of how bold they are. Fixture held out from the prompt.
//
//   npx tsx experiments/poi/seed-model.ts        Env: RUNS (2). Calls the configured provider — costs a little.
// 2026-11-27 (worldSeed: gpt-6.1-sol, medium): 8/8 usable over 2 runs, 1 quest each — bold, one-of-a-kind and tied to
// the region's own lore (a river standing in an arch, a turning island of moor, a giant's frozen footprint). The
// timid results in content.ts were 20b's, not the prompt's.
import { getConfig } from '@/storage.ts';
import { getWorkflowForFeature, hasFeatureProvider } from '@/providers/index.ts';
import { worldGenProviders } from '@/worldGenCore.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';
import { buildPoiSeedPrompt, readPoiSeeds } from '@/pointOfInterest.ts';

const RUNS = Number(process.env.RUNS ?? 2);
const ANCHORS = ['Tarrow Ford', 'Elm Reach', 'The Sunken Abbey'];
const WORLD = 'A cold northern kingdom of river valleys and moorland; its lords quarrel over tolls on the rivers. Old gods are said to sleep under the hills.';
const LORE = 'The Ashen Dales: wet moorland cut by three rivers. Drovers move sheep between the fords; peat cutters work the high bogs. The old abbey drowned in a flood two generations ago.';

const config = await getConfig();
const feature = hasFeatureProvider(config, 'worldSeed') ? 'worldSeed' : 'worldGeneration';
console.log(`seed model (${feature}): ${JSON.stringify(getWorkflowForFeature(config, feature)?.models)}\n`);
const seed = worldGenProviders(config).seed;
for (let n = 0; n < RUNS; n++) {
  const raw = await seed.chat('', [{ role: 'user', content: buildPoiSeedPrompt(WORLD, 'The Ashen Dales', LORE, ANCHORS, 4) }]);
  let got: unknown = null;
  try { got = parseLlmJson(raw); } catch { /* shown as 0 below */ }
  const seeds = readPoiSeeds(got, ANCHORS, () => 'north');
  console.log(`run ${n + 1}: ${seeds.length}/4 usable, ${seeds.filter(s => s.quest).length} with a quest`);
  for (const s of seeds) console.log(`  - ${s.name} (${s.leagues} leagues ${s.direction} of ${s.near})${s.quest ? ` [quest: ${s.quest.name}]` : ''}\n    ${s.description}${s.trouble ? `\n    trouble: ${s.trouble}` : ''}`);
  console.log('');
}
