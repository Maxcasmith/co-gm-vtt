// PROBE — does the combat chat classifier (session-processor/combatClassifier.ts) send what a player has down its own
// pipeline (strike / cast / use / feature) and everything else to the improvised resolver ("other")? Local gpt-oss only.
//
//   npx tsx experiments/combat-intent/run.ts        RUNS=5 for more tries a line
import { buildAdapter } from '@/providers/index.ts';
import { classifyCombatAction, type CombatScene } from '@/session-processor/combatClassifier.ts';

const llm = buildAdapter({ provider: 'custom', model: 'openai/gpt-oss-20b', baseUrl: 'http://192.168.0.118:8008/v1' } as never, '', { temperature: 0.4, reasoning_effort: 'low', max_tokens: 4000 });
const scene: CombatScene = {
  speaker: 'Tamsin', weapon: 'Mace',
  enemies: [{ id: 'ghoul-1', name: 'Ghoul', parts: ['head', 'left arm', 'right arm', 'left leg', 'right leg'] }, { id: 'ghoul-2', name: 'Ghoul', parts: ['head', 'left arm', 'right arm', 'left leg', 'right leg'] }],
  allies: [{ id: 'rook', name: 'Rook' }, { id: 'ilse', name: 'Ilse' }],
  spells: ['Bless', 'Cure Wounds', 'Sacred Flame', 'Burning Hands', 'Shield of Faith', 'Divine Spark', 'Divine Spark: Heal', 'Turn Undead', 'Preserve Life', 'Divine Sense', "Land's Aid"],
  items: { poh: 'Potion of Healing' },   // as buildCombatScene offers it: only what heals — the Flask of Oil carried isn't usable
  features: { secondWind: 'Second Wind', layOnHands: 'Lay on Hands', recklessAttack: 'Reckless Attack', actionSurge: 'Action Surge', wildShape: 'Wild Shape', steadyAim: 'Steady Aim', sacredWeapon: 'Sacred Weapon', wholenessOfBody: 'Wholeness of Body', dragonWings: 'Dragon Wings', naturesVeil: "Nature's Veil", overchannel: 'Overchannel' },
};
const recent = 'Virtual DM: Two ghouls claw through the doorway. Rook is down, bleeding on the flagstones.';
const cases: [string, string][] = [
  ['I swing my mace at the closest ghoul', 'strike ghoul'],
  ["I bring the mace down on its head", 'strike head'],
  ['I cast Bless on Rook', 'cast Bless rook'],
  ['Burning Hands on both ghouls!', 'cast Burning Hands area'],
  ['I pour my healing potion down Rook\'s throat', 'use poh rook'],
  ['I drink my potion', 'use poh self'],
  ['I use Second Wind', 'feature secondWind'],
  ['I use Wholeness of Body', 'feature wholenessOfBody'],
  ['I steady my breathing and knit my own wounds closed', 'feature wholenessOfBody (or other)'],
  ['I use Dragon Wings', 'feature dragonWings'],
  ['Wings burst from my back and I take to the air', 'feature dragonWings (or other)'],
  ["I use Nature's Veil", 'feature naturesVeil'],
  ['I fade from sight into the shadows of the leaves', 'feature naturesVeil (or other)'],
  ['I overchannel my next spell', 'feature overchannel'],
  ['I lay hands on Ilse', 'feature layOnHands ilse'],
  ['I attack the ghoul recklessly', 'feature recklessAttack + strike'],
  ['I use Action Surge and hit the ghoul again', 'feature actionSurge + strike'],
  ['I throw caution aside and hack wildly at the ghoul', 'strike (feature reckless ok)'],
  ['I sear the nearest ghoul with a Divine Spark', 'cast Divine Spark ghoul'],
  ['Divine Spark to heal Rook', 'cast Divine Spark: Heal rook'],
  ['I raise my holy symbol and turn the undead', 'cast Turn Undead area'],
  ['I wild shape into a wolf', 'feature wildShape'],
  // Level-3 features (2026-11-13).
  ['I steady my aim, then swing at the ghoul', 'feature steadyAim + strike'],
  ['I imbue my mace with holy light and attack', 'feature sacredWeapon + strike'],
  ['I use Preserve Life on Rook and Ilse', 'cast Preserve Life'],
  ['I open my senses for undead and fiends', 'cast Divine Sense'],
  ['I drink my potion and then smash the ghoul', 'use + strike'],
  ['I kick the brazier over onto the ghouls', 'other'],
  ['I throw my flask of oil at the ghoul and set it alight', 'other'],
  ['Back off, or I end you both!', 'other'],
];
const runs = Number(process.env.RUNS ?? 3);
for (const [said, want] of cases) {
  const got: string[] = [];
  for (let i = 0; i < runs; i++) {
    const cmds = await classifyCombatAction(llm, scene, recent, said);
    got.push(cmds.map(c => [c.cmd, c.spell ?? c.item ?? c.key ?? c.target ?? '', c.on ?? '', c.part && c.part !== 'body' ? c.part : ''].filter(Boolean).join(' ')).join(' + '));
  }
  console.log(`${want.padEnd(24)} | ${said} → ${got.join(' / ')}`);
}
