// The roster stage (dungeon/rosterStage.ts) on the local model, then one room bought from it for a solo level 1 hero
// and for four level 5s — what the variants, roles, ranks, weights and kits come out as, and the bodies they make.
//   npx tsx experiments/encounter-build/roster.ts   (from packages/api; local LM Studio only, never the paid chain)
// It records new catalogue templates, as a real generation does — back up storage/creature-catalogue.json first if that matters.
process.env.LLM_STUB = '1';
import type { Character } from 'shared';
import { localAdapter } from '../manifest-split/local.ts';
// Through the manifest, as generation reaches it: creatureResolve.ts can't be the first of its import cycle to load.
await import('@/dungeon/manifest.ts');
const { writeRoster } = await import('@/dungeon/rosterStage.ts');
const { buyEncounter, groupNumbers, measureFight, roomTarget } = await import('@/dungeon/encounterBudget.ts');
const { measureParty, poolFor } = await import('@/dungeon/bossBudget.ts');
import type { Skeleton, StageContext } from '@/dungeon/manifestStages.ts';

const ctx: StageContext = { name: 'The Brine Pits', dungeonType: 'flooded salt mine', story: 'Smugglers have taken an abandoned salt mine and keep something in the deep shafts that the miners sealed away.', opening: [], partyLevel: 1, roomRange: [6, 9], crawl: true, timeBlock: '', genreBlock: '', themeFallback: 'use high_fantasy' };
const skeleton = { threads: [], things: [], leads: [], creatures: [{ id: 'chief', name: 'Captain Morrow', appearance: 'a weathered smuggler captain', side: 'The Brine Crew', isBoss: true }] } as unknown as Skeleton;

const roster = await writeRoster(ctx, skeleton, undefined, localAdapter, () => {}, s => console.log(`[stage] ${s}`));
if (!roster) { console.log('no roster'); process.exit(1); }
for (const v of roster) {
  console.log(`\n${v.id}: ${v.name} — ${v.creatureType} ${v.size}, ${v.rank}, side ${v.side}, roles ${v.roles.join('/')}, weights ${JSON.stringify(v.weights)}${v.temperament ? `, bargaining ${v.temperament.bargaining}` : ''}`);
  for (const [role, k] of Object.entries(v.kits)) console.log(`  ${role}: attacks ${k!.attacks.map(a => `${a.name} ${a.damage}${a.range ? ` ${a.range}ft` : ''}`).join(', ')}; free ${k!.actions.map(a => `${a.name} (${a.kind})`).join(', ') || '-'}; ladder ${k!.ladder.map(a => `${a.name} (${a.kind})`).join(', ') || '-'}`);
}

const hero = (level: number, i: number) => ({ id: `h${i}`, name: `Hero ${i}`, level, class: 'Fighter', stats: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 }, proficiencyBonus: 2 + Math.floor((level - 1) / 4), maxHp: 12 + 8 * (level - 1),
  inventory: [{ id: 'w', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['martial'], isFinesse: false, attackBonus: level >= 5 ? 1 : 0 }], equipment: { mainHand: 'w' }, spells: [] }) as unknown as Character;
const options = roster.flatMap(v => v.roles.map(role => ({ variant: v, role, ladder: v.kits[role]?.ladder.length ?? 0, free: v.kits[role]?.actions.length ?? 0 })));
for (const [size, level] of [[1, 1], [4, 5]] as const) for (const tier of ['moderate', 'deadly'] as const) {
  const chars = Array.from({ length: size }, (_, i) => hero(level, i)), p = measureParty(chars);
  const { groups } = buyEncounter(roomTarget(tier, 'room'), poolFor(chars.map(c => c.level ?? 1)), p, options, tier, size * 2 + 2);
  const f = measureFight(groups, options, p);
  console.log(`\n${size}× L${level} ${tier}: ${Math.round(f.share * 100)}% of their HP, ${f.rounds.toFixed(1)} rounds`);
  for (const g of groups) { const n = groupNumbers(g, options.find(o => o.variant.id === g.variant && o.role === g.role)!, p); console.log(`  ${g.count}× ${roster.find(v => v.id === g.variant)!.name} as ${g.role}: ${n.hp} HP, AC ${n.ac}, +${n.hit}, ${n.round.toFixed(1)} a turn, ${g.upgrades.actions} pieces`); }
}
