// PROBE — does the auto-build picker (src/characterBuildPick.ts) choose sensible, legal options per creation step?
// Local gpt-oss only. Lists mirror what client/src/character-creation/autoBuild.ts sends.
//
//   npx tsx experiments/character-build/run.ts
import { buildAdapter } from '@/providers/index.ts';
import { pickBuildOptions, type PickDecision } from '@/characterBuildPick.ts';
import { BACKGROUNDS, BACKGROUND_FEAT, CLASS_SKILLS, DIVINE_ORDERS, FIGHTING_STYLES, weaponMasteryOptions } from 'shared';

const llm = buildAdapter({ provider: 'custom', model: 'openai/gpt-oss-20b', baseUrl: 'http://192.168.0.118:8008/v1' } as never, '', { temperature: 0.4, reasoning_effort: 'low', max_tokens: 4000 });

const cases: { concept: string; build: string; decisions: PickDecision[] }[] = [
  {
    concept: 'A soft-spoken village healer who prays to a harvest goddess and patches up anyone who gets hurt.\n\nChosen direction: Cleric, Human.',
    build: 'Class: Cleric\nSpecies: Human',
    decisions: [
      { key: 'background', title: 'Background', count: 1, options: BACKGROUNDS.map(b => ({ name: b, description: `origin feat ${BACKGROUND_FEAT[b] ?? 'none'}` })) },
      { key: 'order', title: 'Divine Order', count: 1, options: DIVINE_ORDERS },
    ],
  },
  {
    concept: 'A sellsword who fights from horseback with a lance and a shield.\n\nChosen direction: Fighter, Human.',
    build: 'Class: Fighter\nSpecies: Human\nBackground: Soldier',
    decisions: [
      { key: 'fightingStyle', title: 'Fighting Style', count: 1, options: FIGHTING_STYLES.map(f => ({ name: f.name, description: f.description })) },
      { key: 'masteries', title: 'Weapon Mastery', count: 3, options: weaponMasteryOptions('Fighter') },
      { key: 'class', title: 'Fighter proficiencies', count: CLASS_SKILLS.Fighter!.count, options: CLASS_SKILLS.Fighter!.skills.map(name => ({ name })) },
    ],
  },
  {
    concept: 'A sneaky archer scout.\n\nChosen direction: Ranger, Elf.',
    build: 'Class: Ranger\nSpecies: Elf — Wood Elf',
    decisions: [
      { key: 'gear', upTo: true, count: 8, title: 'Starting gear — 200 gp to spend, most important first', options: [
        { name: 'Longbow', description: '50 gp — 1d8 piercing' }, { name: 'Arrows', description: '1 gp — 20 arrows' }, { name: 'Shortsword', description: '10 gp — 1d6 piercing, finesse, light' },
        { name: 'Leather Armor', description: '10 gp — AC 11 light armor' }, { name: 'Greataxe', description: '30 gp — 1d12 slashing, heavy' }, { name: 'Potion of Healing', description: '50 gp — heals 2d4+2' },
        { name: 'Lute', description: '35 gp — instrument' }, { name: 'Holy Symbol', description: '5 gp — cleric focus' },
      ] },
    ],
  },
];

for (const c of cases) {
  const t = Date.now();
  const picks = await pickBuildOptions(llm, c.concept, c.build, c.decisions);
  console.log(`${((Date.now() - t) / 1000).toFixed(1)}s`, c.concept.split('\n')[0]!.slice(0, 50), JSON.stringify(picks));
}
