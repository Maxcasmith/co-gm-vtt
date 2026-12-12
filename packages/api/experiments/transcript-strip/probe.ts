// PROBE — the Discord transcript strip pass (discord/strip.ts buildStripPrompt + parseStrip) on the local model, one call
// a table. Each made-up table marks every line keep (the notes need it), drop (table talk) or either. Tallies: replies
// usable first try, keep lines kept (must be all), drop lines dropped, and no reworded text.   (from packages/api)
//   npx tsx experiments/transcript-strip/probe.ts   DETAIL=1 (print every kept line)
process.env.LLM_STUB = '1';
const { buildStripPrompt, parseStrip } = await import('@/discord/strip.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://127.0.0.1:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 6000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

type Mark = 'keep' | 'drop' | 'either';
const GM = 'Game Master';
// [who, text, mark] — neutral tables in different settings; none of these appear in any prompt.
const TABLES: [string, [string, string, Mark][]][] = [
  ['starship', [
    [GM, 'The airlock cycles and the derelict freighter\'s corridor stretches ahead, emergency lights blinking red.', 'keep'],
    ['Vex', 'I scan for life signs before we go in.', 'keep'],
    ['Vex', 'sorry my cat just walked across the keyboard', 'drop'],
    [GM, 'Roll me a Perception check.', 'keep'],
    ['Vex', 'Fourteen.', 'keep'],
    [GM, 'You pick up one faint heat signature behind the cargo bay doors.', 'keep'],
    ['Juno', 'did anyone watch the match last night, absolute shambles', 'drop'],
    ['Juno', 'Okay, Juno draws her pistol and covers the doors. "Whoever is in there, come out slowly."', 'keep'],
    ['Vex', 'ha', 'drop'],
  ]],
  ['marsh', [
    [GM, 'The ferry woman Hesk Duul poles you across the black water and says the toll is three copper each.', 'keep'],
    ['Bramble', 'Bramble haggles: "Two copper, and I\'ll tell you which reeds hide the leeches."', 'keep'],
    ['Odo', 'lol Bramble is such a cheapskate, that\'s the third time tonight', 'either'],
    [GM, 'Hesk laughs and agrees to two copper. She mentions the old toll-house upriver has been dark for a week.', 'keep'],
    ['Odo', 'brb getting pizza from the door', 'drop'],
    ['Odo', 'okay back. Odo asks Hesk who kept the toll-house.', 'keep'],
    [GM, 'A man called Pell Arrow, she says, and nobody has seen him since the fog came in.', 'keep'],
    ['Bramble', 'We promise her we\'ll look in on the toll-house tomorrow.', 'keep'],
  ]],
  ['desert court', [
    [GM, 'The vizier sets a sealed letter on the table: the caravan of salt never reached the city.', 'keep'],
    ['Imra', 'Imra breaks the seal and reads it aloud.', 'keep'],
    ['Taz', 'this rule about breaking seals is so dumb in the 2024 book, right?', 'drop'],
    [GM, 'It is a ransom note, signed with a scorpion mark, asking for nine hundred gold by the new moon.', 'keep'],
    ['Taz', 'Taz jokes in character: "Nine hundred? For salt? I\'d have asked for a thousand." The vizier does not smile.', 'keep'],
    ['Imra', 'is it my turn to bring snacks next week or yours', 'drop'],
    ['Imra', 'We agree to take the job for a fifth of the ransom.', 'keep'],
  ]],
];

let usable = 0, keepTotal = 0, keepKept = 0, dropTotal = 0, dropDropped = 0, reworded = 0;
for (const [name, rows] of TABLES) {
  const lines = rows.map(([who, text], i) => ({ who, text, at: i }));
  const raw = await post(buildStripPrompt(lines));
  const kept = parseStrip(raw, lines);
  if (!kept) { console.log(`${name}: unusable reply\n${raw.slice(0, 400)}`); continue; }
  usable++;
  const keptAt = new Set(kept.map(l => l.at));
  rows.forEach(([, text, mark], i) => {
    if (mark === 'keep') { keepTotal++; if (keptAt.has(i)) keepKept++; else console.log(`  ${name}: LOST keep line ${i + 1}: ${text}`); }
    if (mark === 'drop') { dropTotal++; if (!keptAt.has(i)) dropDropped++; else console.log(`  ${name}: kept drop line ${i + 1}: ${text}`); }
  });
  // parseStrip already turns a reworded cut back into the whole line; count how often the model tried.
  const picks = (() => { try { return JSON.parse(raw.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, '')) as { n: number; text?: string }[]; } catch { return []; } })();
  reworded += picks.filter(p => p.text && kept.find(l => l.at === p.n - 1)?.text !== p.text.trim()).length;
  if (process.env.DETAIL) for (const l of kept) console.log(`  ${name} ${l.at + 1}. [${l.who}] ${l.text}`);
}
console.log(`usable ${usable}/${TABLES.length} · keep kept ${keepKept}/${keepTotal} · drop dropped ${dropDropped}/${dropTotal} · reworded cuts refused ${reworded}`);
