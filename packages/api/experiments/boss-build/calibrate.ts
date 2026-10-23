// CALIBRATION — the boss budget (dungeon/bossBudget.ts) on real characters, and 20b following what was bought.
//   npx tsx experiments/boss-build/calibrate.ts              the maths: levels 1-20, party sizes 1-6, no model
//   LLM=1 N=4 npx tsx experiments/boss-build/calibrate.ts    plus 20b on the local model building N bosses
// (from packages/api). The party is every character stored in a campaign plus one wizard made here (the stored ones have
// no caster), scaled to each level on what combat reads today — level, proficiency, average HP a level, +2 to their best
// score at 4/8/12/16/19, +1/+2/+3 weapons by tier. Not the level-up flow: combat runs level 1 features only, so a sheet's
// higher-level picks change nothing it measures.
process.env.LLM_STUB = '1';
import { globSync, readFileSync } from 'fs';
import type { Character, EnemyStatBlock } from 'shared';
import { HIT_DICE, statMod } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
const { buy, checklist, expectFight, measureParty, poolFor, toNumbers } = await import('@/dungeon/bossBudget.ts');

// Real players' characters only — a selfcheck's campaign (__selfcheck-…__) holds fixture heroes.
const stored = globSync('storage/campaigns/*/party/*/character.json').filter(f => !f.includes('/__')).map(f => JSON.parse(readFileSync(f, 'utf8')) as Character);
const wizard = {
  id: 'cal-wizard', name: 'Calibration Wizard', level: 1, class: 'Wizard', stats: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, proficiencyBonus: 2, maxHp: 8,
  inventory: [{ id: 'qs', type: 'weapon', name: 'Quarterstaff', damage: '1d6', damageType: 'Bludgeoning', range: 5, properties: ['simple'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'qs' }, spells: ['Fire Bolt'],
} as unknown as Character;
const roster = [...stored, wizard];
console.log(`Party: ${roster.map(c => `${c.name} (${c.class} ${c.level})`).join(', ')}`);

const ASI = [4, 8, 12, 16, 19];
/** A sheet scaled to level L on what combat reads. */
function at(c: Character, L: number): Character {
  const from = c.level ?? 1;
  const best = (Object.keys(c.stats) as (keyof Character['stats'])[]).reduce((a, b) => (c.stats[b] > c.stats[a] ? b : a));
  const stats = { ...c.stats, [best]: Math.min(20, c.stats[best] + 2 * ASI.filter(l => l > from && l <= L).length) };
  const perLevel = Math.floor((HIT_DICE[c.class] ?? 8) / 2) + 1 + statMod(stats.con);
  const classes = c.classes?.length ? c.classes.map((k, i) => (i === 0 ? { ...k, level: k.level + (L - from) } : k)) : [{ class: c.class, level: L }];
  const magic = +(L >= 5) + +(L >= 11) + +(L >= 17);
  return {
    ...c, level: L, classes, stats, proficiencyBonus: 2 + Math.floor((L - 1) / 4), maxHp: (c.maxHp ?? 10) + perLevel * (L - from),
    inventory: (c.inventory ?? []).map(i => (i.type === 'weapon' ? { ...i, attackBonus: magic } : i)),
    turnsTaken: 0, turnDamage: 0, // calibrate on the sheet, not on how they happened to roll
  } as Character;
}

// ── The maths ──
for (const size of [4, 1, 2, 3, 5, 6]) {
  let total = 0, prev: Parameters<typeof checklist>[5];
  const fails: string[] = [];
  for (let L = 1; L <= 20; L++) {
    const party = Array.from({ length: size }, (_, i) => at(roster[i % roster.length]!, L));
    const p = measureParty(party);
    const pool = poolFor(party.map(c => c.level));
    const got = buy(pool, size);
    const b = toNumbers(got, p);
    const checks = checklist(L, pool, got, b, p, prev);
    const f = expectFight(b, p);
    total += checks.filter(c => c[1]).length;
    const missed = checks.filter(c => !c[1]).map(c => c[0]);
    if (missed.length) fails.push(`L${L}: ${missed.join('; ')} (${f.rounds.toFixed(1)} rds, ${Math.round(f.share * 100)}%)`);
    if (size === Number(process.env.DETAIL)) console.log(`  L${L} party hp ${Math.round(p.hp)} ac ${p.ac.toFixed(1)} +${p.hit.toFixed(1)} dpr ${p.dpr.toFixed(1)} | boss HP ${b.hp} AC ${b.ac} +${b.hit} DC ${b.dc} ${b.round.toFixed(1)}x${b.attacks} act ${got.action} bf ${got.setpiece} sb ${got.setback} leg ${got.legendary} lres ${got.lres} lair ${got.lair} | ${f.rounds.toFixed(1)} rds ${Math.round(f.share * 100)}%`);
    prev = { numbers: b, got };
  }
  console.log(`SIZE ${size}: ${total}/300${fails.length ? `\n    ${fails.join('\n    ')}` : ''}`);
}

// ── 20b following what was bought ──
if (process.env.LLM) {
  const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
  const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
  const post = async (content: string) => {
    const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: 12000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
    return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  };
  const provider = { stream: async (p: string, on: (t: string) => void) => { const x = await post(p); on(x); return x; }, complete: post } as unknown as StoryProviderAdapter;
  const { fillBoss, writeBossKit } = await import('@/dungeon/bossKit.ts');
  const stats = { str: 16, dex: 14, con: 16, int: 12, wis: 12, cha: 14 };
  // Each fought in a room of its own, as the background build gives it (roomKey's shape).
  const ROOMS = ['Flooded Nave: stone, enclosed; in it: pew ×4, broken font, bell rope; also: knee-deep black water',
    'Ash Forge: brick, enclosed; in it: anvil, quench trough, coal heap, bellows', 'Thorn Thicket: earth, open air; in it: fallen oak, bramble wall ×3',
    'Hall of Mirrors: marble, windowed; in it: mirror ×6, chandelier, velvet curtain ×2'];
  const POOL: [EnemyStatBlock, string][] = [
    [{ id: 'b1', name: 'The Drowned Abbot', cr: 3, hp: 60, ac: 14, speed: 30, stats, isBoss: true, role: 'Boss', creatureType: 'Undead', size: 'Medium', attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }] },
      'A flooded monastery whose last abbot still says the drowned mass.'],
    [{ id: 'b2', name: 'Krell the Ashmonger', cr: 3, hp: 60, ac: 14, speed: 30, stats, isBoss: true, role: 'Boss', creatureType: 'Humanoid', size: 'Medium', attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }] },
      'A fire-cult smith who sells weapons quenched in ash to the bandit clans.'],
    [{ id: 'b3', name: 'The Thornback Matriarch', cr: 3, hp: 60, ac: 14, speed: 30, stats, isBoss: true, role: 'Boss', creatureType: 'Beast', size: 'Large', attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }] },
      'A great boar sow who rules a thicket and gores anyone who cuts its wood.'],
    [{ id: 'b4', name: 'Velisande of the Glass', cr: 3, hp: 60, ac: 14, speed: 30, stats, isBoss: true, role: 'Boss', creatureType: 'Fey', size: 'Medium', attacks: [{ name: 'Slam', bonus: 5, damage: '2d6+3' }] },
      'A fey duchess who keeps stolen reflections in a hall of mirrors.'],
  ];
  const LEVELS = [3, 5, 10, 15];
  let ownAttacks = 0, piecesRight = 0, setbacksRight = 0, fellBack = 0, lairRight = 0, n = 0;
  const started = Date.now();
  for (let i = 0; i < Number(process.env.N ?? 4); i++) {
    const [boss, story] = POOL[i % POOL.length]!;
    const L = LEVELS[i % LEVELS.length]!;
    const party = roster.slice(0, 4).map(c => at(c, L));
    const t0 = Date.now();
    // MILESTONE=1: built at generation for the party two levels down (lair bought, its room not laid out yet), clues
    // from that build, then the fight's milestone fills it for the party as they arrive, in its room.
    const milestone = !!process.env.MILESTONE;
    const gen = milestone ? await writeBossKit(boss, story, roster.slice(0, 4).map(c => at(c, Math.max(1, L - 2))), provider, () => {}, ['Chapter House', 'Cellar'], undefined, undefined, true) : undefined;
    if (gen) {
      console.log(`\n[${gen.boss.name} | generated for L${Math.max(1, L - 2)} | ${Math.round((Date.now() - t0) / 1000)}s] behaviour: ${gen.boss.behaviour?.replace(/\s+/g, ' ')}`);
      console.log(`  set pieces ${(gen.boss.battlefieldActions ?? []).map(a => a.name).join(', ') || 'none'} | setbacks ${(gen.boss.setbacks ?? []).map(x => x.name).join(', ') || 'none'}`);
      for (const c of gen.clues) console.log(`  clue (${c.room}): ${c.text}`);
    }
    const t1 = Date.now();
    const k = gen ? await fillBoss(gen.boss, party, provider, () => {}, ROOMS[i % ROOMS.length]) : (await writeBossKit(boss, story, party, provider, () => {}, [], undefined, ROOMS[i % ROOMS.length])).boss;
    if (gen) console.log(`  milestone fill ${Math.round((Date.now() - t1) / 1000)}s`);
    n++;
    const want = toNumbers(k.build!.bought as never, k.build!.party); // what it bought, its weakness's refund included
    const own = k.attacks.some(a => a.name !== 'Slam');
    if (own) ownAttacks++;
    if ((k.battlefieldActions?.length ?? 0) === want.setPieces) piecesRight++;
    if ((k.setbacks?.length ?? 0) === want.setbacks && (k.movesets?.length ?? 0) === want.setbacks) setbacksRight++;
    if (k.setbacks?.some(s => s.name === 'Fury' || /frenzy/i.test(s.line))) fellBack++;
    console.log(`\n[${k.name} | L${L} party | ${Math.round((Date.now() - t0) / 1000)}s] CR ${k.cr} HP ${k.hp}/${want.hp} AC ${k.ac} x${k.multiattack} refund ${k.build?.refund}`);
    console.log(`  attacks ${k.attacks.map(a => `${a.name} ${a.damage}`).join(', ')} (want ~${Math.round(want.round / want.attacks)} each)`);
    console.log(`  actions ${(k.actions ?? []).map(a => `${a.name}${a.kind === 'aoe' ? ` ${a.damage}` : ''}`).join(', ') || 'none'} (bought ${want.actions})`);
    console.log(`  set pieces ${(k.battlefieldActions ?? []).map(a => `${a.name} ${a.damage}`).join(', ') || 'none'} (bought ${want.setPieces}, ~${Math.round(want.setPieceDamage)})`);
    console.log(`  setbacks ${(k.setbacks ?? []).map(s => `${s.name} [${s.commands.map(c => `${c.when}:${Object.keys(c.effect).join('+')}`).join(', ')}]`).join('; ') || 'none'} / movesets ${k.movesets?.length ?? 0} (bought ${want.setbacks}) | resist ${k.damageResistances?.join(',') || '-'} | weak ${k.weakness?.kind ?? '-'}`);
    console.log(`  legendary ${k.legendaryActions ?? 0}/${want.legendary} resist ${k.legendaryResistance ?? 0}/${want.legendaryResistance} | lair ${(k.lairActions ?? []).map(a => `${a.name} ${a.damage} — "${a.telegraph}"`).join('; ') || 'none'} (bought ${want.lairActions}, ~${Math.round(want.lairDamage)})`);
    if ((k.lairActions?.length ?? 0) === want.lairActions) lairRight++;
  }
  console.log(`\n20b: ${n} bosses in ${Math.round((Date.now() - started) / 1000)}s — own attacks ${ownAttacks}/${n}, set pieces as bought ${piecesRight}/${n}, setbacks+movesets as bought ${setbacksRight}/${n}, fallback setbacks ${fellBack}/${n}, lair actions as bought ${lairRight}/${n}`);
}
process.exit(0);
