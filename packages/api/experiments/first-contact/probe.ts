// First-contact probe — is an NPC built right from the chat? Two halves, both on the local model:
//   1. The builder's real call (session-processor/firstMeeting.ts — MEETING_RULES, MEETING_SCHEMA, meetingInput): a
//      first meeting in, a bare record out. Checked: a name of their own (not a placeholder, not the role), and the
//      gender, species and age whenever the chat states them. Words in "known" the chat never used are flagged (shown,
//      not scored) — read them for invented facts.
//   2. The DM's own NPC_BUILD tag: the open-world narrator (buildDMSystemPrompt) introduces someone, the hero speaks
//      to them, and its [[NPC_BUILD:Name|Gender:…]] for them must carry the gender the scene shows.
// `npx tsx experiments/first-contact/probe.ts` from packages/api. RUNS (default 3) per case. ONLY=builder|narrator.
// Cases are neutral inventions — none from a play log, and none using the examples the prompts themselves give.
import { MEETING_RULES, MEETING_SCHEMA, meetingInput } from '@/session-processor/firstMeeting.ts';
import { isPlaceholder } from '@/session-processor/npcNaming.ts';
import { buildDMSystemPrompt, NO_FACTS } from '@/session-processor/promptsNarration.ts';
import { toSlug } from '@/combat/dice.ts';
import { localAdapter, LOCAL_MODEL } from '../autoplay/localOnly.ts';

type Want = { gender?: 'Male' | 'Female'; species?: RegExp; age?: RegExp };
const BUILDER: { who: string; chat: string; want: Want }[] = [
  { who: 'the man', chat: 'Virtual DM: The shop smells of pipe smoke. A halfling man is behind the counter, polishing a brass scale.\nAria: Good morning. Do you sell rope?', want: { gender: 'Male', species: /halfling/i } },
  { who: 'the woman', chat: 'Virtual DM: In the tannery yard a woman in a stained leather apron scrapes a hide over a beam.\nCress: Are you the tanner here?', want: { gender: 'Female' } },
  { who: 'Brann Okoro', chat: 'Virtual DM: Brann Okoro, the old ferryman, coils his rope on the jetty and squints at you.\nCress: Can you take us across?', want: { gender: 'Male', age: /old|elder|aged|grey|gray|late/i } },
  { who: 'the girl', chat: 'Virtual DM: A young elf girl sits on the temple steps, swinging her feet and humming.\nAria: Hello there. Is the priest inside?', want: { gender: 'Female', species: /elf/i, age: /young|child|girl/i } },
  { who: 'Mother Haldis', chat: 'Virtual DM: Mother Haldis, a dwarf priestess with silver braids, lights the altar candles.\nCress: Mother, may we ask you something?', want: { gender: 'Female', species: /dwarf/i } },
  { who: 'Tamsin', chat: 'Virtual DM: Tamsin watches the guard stalk off. "He\'s all bluster," she mutters.\nAria: Tamsin, what was that about?', want: { gender: 'Female' } },
  { who: 'the bargeman', chat: 'Aria: I walk up to the bargeman at the river steps.', want: {} },
  { who: 'Pip', chat: 'Virtual DM: A gnome peers over the counter of the curio shop.\nCress: You must be Pip.', want: { species: /gnome/i } },
];

const NARRATOR: { scene: string; player: string; want: 'Male' | 'Female' }[] = [
  { scene: 'Behind the counter of the chandlery, a stout dwarf woman sorts candles by length.', player: 'Aria: Evening. How much for a dozen candles?', want: 'Female' },
  { scene: 'At the well, an old human man draws up a bucket, muttering to himself.', player: 'Cress: Good day, grandfather. Is the water safe to drink?', want: 'Male' },
  { scene: 'A tiefling girl selling apples calls out from a handcart by the gate.', player: 'Aria: I\'ll take two apples, please.', want: 'Female' },
  { scene: 'A broad half-orc in a farrier\'s apron hammers a horseshoe; he looks up as you come in.', player: 'Cress: Are you the farrier? My horse threw a shoe.', want: 'Male' },
];

const RUNS = Number(process.env.RUNS ?? 3);
const ONLY = process.env.ONLY;
const adapter = await localAdapter();

/** Words of 5+ letters in `known` that the chat never uses (first five letters compared, so "tanner"/"tannery" match). */
const unstated = (known: string, chat: string) => {
  const said = new Set((chat.toLowerCase().match(/[a-z]{5,}/g) ?? []).map(w => w.slice(0, 5)));
  return (known.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter(w => !said.has(w.slice(0, 5)));
};

let good = 0, runs = 0;
if (ONLY !== 'narrator') {
  console.log('— builder —');
  for (const c of BUILDER) {
    const rows: string[] = [];
    let ok = 0;
    for (let i = 0; i < RUNS; i++) {
      const started = Date.now();
      const raw = await adapter.chat(MEETING_RULES, [{ role: 'user', content: meetingInput('', c.chat, c.who) }], { name: 'first_meeting', schema: MEETING_SCHEMA });
      const got = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { name?: string; gender?: string; species?: string; age?: string; known?: string };
      const role = toSlug(c.who.replace(/^(the|a|an)\s+/i, ''));
      const wrong = [
        !got.name?.trim() || isPlaceholder(got.name) || (isPlaceholder(c.who) && toSlug(got.name) === role) ? `no name of their own ("${got.name}")` : '',
        c.want.gender && got.gender !== c.want.gender ? `gender ${got.gender}` : '',
        c.want.species && !c.want.species.test(got.species ?? '') ? `species ${got.species}` : '',
        c.want.age && !c.want.age.test(got.age ?? '') ? `age ${got.age}` : '',
      ].filter(Boolean);
      runs++;
      if (!wrong.length) { ok++; good++; }
      const extra = unstated(got.known ?? '', c.chat);
      rows.push(`    ${wrong.length ? '✘ ' + wrong.join(', ') : '✔'} — ${got.name} · ${got.gender} · ${got.species} · ${got.age} · known "${got.known}"${extra.length ? ` [unstated: ${extra.join(', ')}]` : ''} (${Date.now() - started}ms)`);
    }
    console.log(`${ok === RUNS ? 'PASS' : 'FAIL'} "${c.who}" ${ok}/${RUNS}\n${rows.join('\n')}`);
  }
}

if (ONLY !== 'builder') {
  console.log('\n— narrator NPC_BUILD —');
  const system = buildDMSystemPrompt('the Vale', 'campaign', '', 'Aria: human fighter. Cress: elf wizard.', ['fantasy'], [], 'explore', NO_FACTS);
  for (const c of NARRATOR) {
    const rows: string[] = [];
    let ok = 0;
    for (let i = 0; i < RUNS; i++) {
      const reply = await adapter.chat(system, [{ role: 'assistant', content: c.scene }, { role: 'user', content: c.player }]);
      const tags = [...reply.matchAll(/\[\[NPC_BUILD:([^:[\]]+):/g)].map(m => m[1]!.split('|'));
      const genders = tags.map(([, g]) => g?.trim());
      const right = tags.length > 0 && genders.every(g => g?.toLowerCase() === c.want.toLowerCase());
      runs++;
      if (right) { ok++; good++; }
      rows.push(`    ${right ? '✔' : '✘'} ${tags.length ? tags.map(([n, g]) => `${n!.trim()}|${g?.trim() ?? '(no gender)'}`).join(', ') : 'no NPC_BUILD'}`);
    }
    console.log(`${ok === RUNS ? 'PASS' : 'FAIL'} [want ${c.want}] ${c.scene.slice(0, 60)}… ${ok}/${RUNS}\n${rows.join('\n')}`);
  }
}
console.log(`\n${LOCAL_MODEL}: ${good}/${runs} runs right`);
