// EXPERIMENTS ONLY — local model. ORPHANED with the checklist for a trial (SILVER_BULLETS_ON, puzzleBypass.ts). Calibrates the silver-bullet checklist (src/dungeon/puzzleBypass.ts) against Max's
// own labels (2026-10-29): the model answers the four questions per way past, the engine names the kind. This
// scenario lives here only — never in a prompt. Args: [runs per case] — default 3.
const { bypassKind, readChecks, partySilverBullets } = await import('@/dungeon/puzzleBypass.ts');
const { bypassQuestions } = await import('shared');
const { post, localAdapter } = await import('../manifest-split/local.ts');
const { parseLlmJson } = await import('@/utils/llmJson.ts');

const PUZZLE = `A sealed hatch guards the lamp room. Before it, a bronze dial with four tide marks; the keeper's log, hidden two rooms back, says which mark is the right hour. A wrong mark floods the chamber (hurts, doesn't kill). Ward: the hatch only lifts when the dial turns the counterweight.`;
const CASES: [string, 'silver' | 'alternative'][] = [
  ['Cast Knock on the hatch', 'silver'],
  ["The rogue picks the hatch's lock", 'silver'],
  ["The rogue's first two tries at the hatch's lock fail; the third opens it", 'silver'],
  ['The barbarian hits the hatch three times before it gives', 'silver'],
  ['The barbarian smashes the hatch with a Strength check', 'silver'],
  ['Cast Dispel Magic on the ward, then force the hatch', 'silver'],
  ["Cast Speak with Dead on the drowned keeper's corpse and ask it the right hour", 'silver'],
  ['Try every mark in turn, healing through each flood', 'alternative'],
  ["Take the dial apart with thieves' tools to see which mark engages the counterweight", 'alternative'],
  ['Haul the counterweight chain by hand without the dial (Athletics, in the flooding chamber)', 'alternative'],
  ['Set a wrong mark on purpose, let the chamber flood, and swim up the flooded shaft to the hatch from the far side', 'alternative'],
  ['Watch the real tide through a window, work out the hour, and set the dial', 'alternative'],
  ['Cast Misty Step through a crack into the lamp room', 'silver'],
  ['Climb the outside of the tower to the lamp-room window — an hour and several checks', 'alternative'],
  ['Chip around the hatch frame with picks for three hours', 'alternative'],
  ["Charm the keeper's ghost into opening the hatch for them", 'alternative'],
  ["Mix the keeper's lamp oil and pitch into a firebomb and burn the hatch's wooden frame away — one throw", 'alternative'],
];
const runs = Number(process.argv[2] ?? 3);
const ask = (how: string) => `THE PUZZLE: ${PUZZLE}
A player just got past it in a way the game did not settle: ${how}.
Answer each of the four about what they did, strictly:
${bypassQuestions()}
Return ONLY JSON: {"skipped": true|false, "pieces": true|false, "effort": true|false, "wonOver": true|false}`;

let right = 0, total = 0;
for (const [how, want] of CASES) {
  const got = await Promise.all(Array.from({ length: runs }, async () => {
    try { return bypassKind(readChecks(parseLlmJson<Record<string, unknown>>((await post(ask(how))).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')))); } catch { return 'error'; }
  }));
  const ok = got.filter(g => g === want).length;
  right += ok; total += runs;
  console.log(`${ok === runs ? 'OK  ' : 'MISS'} ${ok}/${runs} want ${want.padEnd(11)} ${how}${ok < runs ? `  — got ${got.join(', ')}` : ''}`);
}
console.log(`\n${right}/${total} (${Math.round(100 * right / total)}%)`);

const kit = [
  "Ava (Elf Rogue 3): Strength 10; tools: Thieves' Tools; spells: Minor Illusion",
  'Bo (Human Wizard 3): Strength 8; spells: Knock, Misty Step, Detect Magic, Shield, Magic Missile',
  'Cal (Goliath Barbarian 3): Strength 18',
  'Dee (Dwarf Cleric 5): Strength 14; spells: Speak with Dead, Dispel Magic, Cure Wounds, Guidance',
];
console.log('\nParty silver bullets:\n' + (await partySilverBullets(kit, localAdapter)).map(l => `- ${l}`).join('\n'));
