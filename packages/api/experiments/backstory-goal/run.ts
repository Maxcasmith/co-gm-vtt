// Does the backstory lore sync give a hero a long-term goal with milestones, on the local model? Copies a campaign to a
// throwaway slug, drops the hero's goals there, runs the real syncCharacterToWorldLore, prints the goal it wrote.
//   npx tsx experiments/backstory-goal/run.ts <campaign> <character name> [runs=3]   (from packages/api)
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { CAMPAIGNS_DIR, STORAGE_DIR, listCharacters, readGoals, writeGoals } from '@/storage.ts';
import { syncCharacterToWorldLore } from '@/backstorySync.ts';
import { forceLocalOnly } from '../autoplay/localOnly.ts';

const [from, who, runs = '3'] = process.argv.slice(2);
if (!from || !who) throw new Error('usage: run.ts <campaign> <character name> [runs]');
console.log(`model: ${await forceLocalOnly()}`);
const SLUG = '__probe-backstory-goal__';
const skip = /\.(png|jpe?g)$|^sessions$|^chat\.json$/;

let ok = 0;
for (let i = 1; i <= Number(runs); i++) {
  await rm(path.join(STORAGE_DIR, CAMPAIGNS_DIR, SLUG), { recursive: true, force: true });
  await cp(path.join(STORAGE_DIR, CAMPAIGNS_DIR, from), path.join(STORAGE_DIR, CAMPAIGNS_DIR, SLUG), { recursive: true, filter: src => !skip.test(path.basename(src)) });
  try {
    const hero = (await listCharacters(SLUG)).find(c => c.name === who);
    if (!hero) throw new Error(`no character named ${who} in ${from}`);
    await writeGoals(SLUG, (await readGoals(SLUG)).filter(g => g.ownerId !== hero.id));
    await syncCharacterToWorldLore(SLUG, { ...hero, loreSyncedAt: undefined } as typeof hero);
    const goal = (await readGoals(SLUG)).find(g => g.ownerType === 'player' && g.ownerId === hero.id);
    const good = !!goal && goal.tier === 'long' && !!goal.builtIntoWorld && goal.milestones.length >= 3;
    if (good) ok++;
    console.log(`\n── run ${i}: ${good ? 'OK' : 'MISSING/THIN'}`);
    console.log(goal ? `${goal.description}\n${goal.milestones.map((m, n) => `  ${n + 1}. ${m.description}`).join('\n')}` : '(no goal written)');
  } finally {
    await rm(path.join(STORAGE_DIR, CAMPAIGNS_DIR, SLUG), { recursive: true, force: true });
  }
}
console.log(`\n${ok}/${runs} runs wrote a locked long-term goal with 3+ milestones`);
