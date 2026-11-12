// Talking a fight down, and creatures breaking on their own. The surrender DC is the game's sum:
// who the creature is (its temperament, CR, boss), how the fight is going for its side, how many
// times it's been asked — plus one bounded term the model gives, how good the argument was. The
// model never sets the DC. Whether a roll is needed at all depends on the speaker: a DC they can't
// miss yields outright, a DC they can't reach is refused outright.
import type { Character, EnemyStatBlock, Temperament } from 'shared';
import { BACKGROUND_SKILLS, characterClasses, jackOfAllTrades, statMod, SKILL_ABILITY } from 'shared';
import { PLAYERS_TEAM_ID, type Encounter, type Participant } from '../domain/encounter.ts';
import { fightDungeon } from '../state.ts';
import { saveDungeon, saveEncounter } from '../storage.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { postChat } from '../partyGroups.ts';
import { claimVictory } from './runtime/damage.ts';
import { syncFight } from './runtime/lifecycle.ts';
import { rollSavingThrow, rollSkillCheck } from './runtime/rolls.ts';
import { charmerIds } from './runtime/statusEffects.ts';
import { adv } from './dice.ts';
import { recordFact } from '../dungeon/facts.ts';
import type { ImprovisedActionResult } from '../session-processor/imagePrompts.ts';

export type Approach = 'Persuasion' | 'Intimidation' | 'Deception';
/** surrender: lay down arms. truce: fight beside the party against the other sides. flee: leave. */
export type ParleyAsk = 'surrender' | 'truce' | 'flee';
export type Lever = 'wealth' | 'safety' | 'cause' | 'threat' | 'lie';
export const APPROACHES: Approach[] = ['Persuasion', 'Intimidation', 'Deception'];
export const PARLEY_ASKS: ParleyAsk[] = ['surrender', 'truce', 'flee'];
export const LEVERS: Lever[] = ['wealth', 'safety', 'cause', 'threat', 'lie'];

/** How the fight stands for the side being talked to. */
export interface Situation {
  /** Share of its side already down or gone, 0-1. */
  sideLost: number;
  /** Its leader's HP share, 0-1. */
  hpShare: number;
  /** The party outnumbers it 2:1 or more. */
  outnumbered: boolean;
  /** Most of the party is under half HP. */
  partyBloodied: boolean;
  /** Its side had a boss or bigger leader who is now down. */
  leaderDown: boolean;
  /** …and that leader was the dungeon's boss: its side's nerve all but breaks (devotion dies with it). */
  bossDown?: boolean;
  /** Earlier parleys with this side this fight. */
  attempts: number;
}

export interface DcTerm { label: string; value: number }

/** Its own temperament, or one guessed from type and INT for blocks written before temperaments existed. */
export function temperamentOf(sb: EnemyStatBlock): Temperament {
  if (sb.temperament) return sb.temperament;
  const mindless = (sb.stats?.int ?? 10) <= 3 || sb.creatureType === 'Ooze' || sb.creatureType === 'Construct';
  if (mindless) return { bargaining: 0, bravery: 1, faith: 0, greed: 0, pride: 0, suspicion: 0 };
  const beast = sb.creatureType === 'Beast';
  return { bargaining: beast ? 0.2 : 0.5, bravery: 0.5, faith: sb.creatureType === 'Undead' ? 0.7 : 0.4, greed: beast ? 0 : 0.4, pride: 0.4, suspicion: 0.5 };
}

/**
 * What a creature's own nature adds to any attempt to talk it into something — shared by parley (surrenderDc) and
 * recruiting (recruit.ts recruitDc): how willing it is to deal at all, and how it takes threats, lies and coin.
 */
export function temperamentTerms(t: Temperament, approach: Approach, levers: Lever[]): DcTerm[] {
  const has = (l: Lever) => levers.includes(l);
  return [
    { label: 'unwilling to deal', value: Math.round((1 - t.bargaining) * 8) },
    { label: 'bravery vs threat', value: approach === 'Intimidation' || has('threat') ? Math.round(t.bravery * 6) - 2 : 0 },
    { label: 'pride vs threat', value: approach === 'Intimidation' || has('threat') ? Math.round(t.pride * 4) : 0 },
    { label: 'suspicion vs lie', value: approach === 'Deception' || has('lie') ? Math.round(t.suspicion * 6) : 0 },
    { label: 'greed', value: has('wealth') ? -Math.round(t.greed * 6) : 0 },
  ];
}

/**
 * The surrender DC for one side, from its leader. `quality` is the model's read of the argument,
 * -3 (insulting, nonsense) to +3 (a real reason to stop); `levers` are what the argument pulls on.
 * `reasonable` false = it cannot be talked to at all (bargaining 0).
 */
export function surrenderDc(o: {
  leader: EnemyStatBlock; approach: Approach; ask: ParleyAsk; levers: Lever[]; quality: number; situation: Situation;
}): { dc: number; terms: DcTerm[]; reasonable: boolean } {
  const t = temperamentOf(o.leader);
  const s = o.situation;
  const has = (l: Lever) => o.levers.includes(l);
  const q = Math.max(-3, Math.min(3, Math.round(o.quality)));
  const terms: DcTerm[] = [
    { label: 'base', value: 10 },
    { label: 'CR', value: Math.min(8, Math.round((o.leader.cr ?? 0) / 2)) },
    { label: 'boss', value: o.leader.isBoss ? 4 : 0 },
    ...temperamentTerms(t, o.approach, o.levers),
    { label: 'faith', value: Math.round(t.faith * (o.ask === 'flee' ? 4 : 6)) },
    { label: 'ask', value: o.ask === 'truce' && !has('cause') ? 2 : o.ask === 'flee' ? -2 : 0 },
    { label: 'offered safety', value: has('safety') ? (s.sideLost >= 0.5 || s.hpShare < 0.5 ? -3 : -1) : 0 },
    { label: 'common cause', value: has('cause') ? -Math.round((1 - t.faith) * 3) : 0 },
    { label: 'argument', value: -2 * q },
    { label: 'side losses', value: -Math.round(s.sideLost * 8) },
    { label: 'wounds', value: s.hpShare < 0.25 ? -6 : s.hpShare < 0.5 ? -4 : 0 },
    { label: 'outnumbered', value: s.outnumbered ? -3 : 0 },
    { label: 'party bloodied', value: s.partyBloodied ? 4 : 0 },
    { label: s.bossDown ? 'boss down' : 'leader down', value: s.bossDown ? -6 : s.leaderDown ? -3 : 0 },
    { label: 'asked before', value: 2 * s.attempts },
  ].filter(x => x.value !== 0);
  const dc = Math.max(1, Math.min(40, terms.reduce((n, x) => n + x.value, 0)));
  return { dc, terms, reasonable: t.bargaining > 0 };
}

/** The lowest and highest total this speaker can roll on `skill` — Reliable Talent lifts the floor. Situational bonuses (Guidance) aren't counted. */
export function skillBounds(char: Character, skill: Approach): { mod: number; min: number; max: number } {
  const proficient = char.skillProficiencies.includes(skill) || (BACKGROUND_SKILLS[char.background] ?? []).includes(skill);
  const pb = char.proficiencyBonus ?? 2;
  const mod = statMod(char.stats[SKILL_ABILITY[skill]!]) + (proficient ? pb : 0) + (proficient && char.expertiseSkills?.includes(skill) ? pb : 0) + jackOfAllTrades(char, skill, proficient); // every Approach is a SKILL_ABILITY key
  const reliable = proficient && characterClasses(char).some(c => c.class === 'Rogue' && c.level >= 7);
  return { mod, min: mod + (reliable ? 10 : 1), max: mod + 20 };
}

/** No roll when it can't fail (yield) or can't succeed (refuse); otherwise roll. */
export function parleyVerdict(dc: number, reasonable: boolean, bounds: { min: number; max: number }): 'yield' | 'roll' | 'refuse' {
  if (!reasonable || dc > bounds.max) return 'refuse';
  return dc <= bounds.min ? 'yield' : 'roll';
}

/** The side `sideId` as it stands in `fight` — what surrenderDc and the morale check read. */
export function situationOf(fight: Encounter, sideId: string, attempts: number): { leader: Participant | undefined; situation: Situation } {
  const team = fight.teams.find(t => t.id === sideId);
  const yieldedFromSide = fight.yielded.filter(y => y.statBlock.side && team && y.statBlock.side.toLowerCase() === team.name.toLowerCase()).length;
  const members = team?.participants ?? [];
  const standing = members.filter(p => !p.isDead());
  const total = members.length + yieldedFromSide;
  const byCr = (ps: Participant[]) => [...ps].sort((a, b) => (b.creature?.cr ?? 0) - (a.creature?.cr ?? 0));
  const leader = byCr(standing)[0];
  const biggest = byCr(members)[0];
  const players = fight.players.filter(p => !p.isDead());
  const share = (p: Participant) => p.isPlayer ? p.currentHp / Math.max(1, p.maxHp) : (p.creature ? p.creature.currentHp / Math.max(1, p.creature.hp) : 1);
  return {
    leader,
    situation: {
      sideLost: total ? 1 - standing.length / total : 0,
      hpShare: leader ? share(leader) : 1,
      outnumbered: players.length >= 2 * Math.max(1, standing.length),
      partyBloodied: players.filter(p => p.isPlayer).length > 0 && players.filter(p => p.isPlayer && share(p) < 0.5).length * 2 > players.filter(p => p.isPlayer).length,
      leaderDown: !!biggest && biggest !== leader && biggest.isDead(),
      bossDown: !!biggest?.creature?.isBoss && biggest.isDead(),
      attempts,
    },
  };
}

/**
 * The morale triggers newly true for this creature (bloodied, half its side down, its leader down) —
 * each is tested once per creature. The fearless and the bound (bravery or faith 0.9+) never test;
 * a beast that can't be talked to can still bolt.
 */
export function moraleTriggers(p: Participant, situation: Situation): string[] {
  const t = p.creature ? temperamentOf(p.creature.toStatBlock()) : undefined;
  // The fearless never test; the devoted don't either — until the boss they were devoted to falls. A boss never does:
  // it holds to the end, and only its finale (combat/finishHim.ts) can see it flee.
  if (!t || p.creature?.isBoss || t.bravery >= 0.9 || (t.faith >= 0.9 && !situation.bossDown)) return [];
  const share = p.creature ? p.creature.currentHp / Math.max(1, p.creature.hp) : 1;
  const now = [share < 0.5 && 'bloodied', situation.sideLost >= 0.5 && 'half side down', situation.leaderDown && 'leader down'].filter((x): x is string => !!x);
  return now.filter(x => !p.moraleTested.includes(x));
}

/** The DC its Wisdom roll must meet to hold its nerve. */
export function moraleDc(t: Temperament, situation: Situation, hpShare: number): number {
  // A fallen boss is the worst blow a side can take, and faith in it no longer steadies anyone.
  const leader = situation.bossDown ? 8 : situation.leaderDown ? 3 : 0;
  return 8 + Math.round((1 - t.bravery) * 8) + Math.round(situation.sideLost * 4) + (hpShare < 0.25 ? 3 : 0) + leader - (situation.bossDown ? 0 : Math.round(t.faith * 4));
}

/** Who a parley is aimed at: the named side, else the only enemy side. */
export function parleySide(fight: Encounter, named: string | undefined): { id: string; name: string } | undefined {
  const sides = fight.teams.filter(t => t.id !== PLAYERS_TEAM_ID && t.participants.some(p => !p.isDead()));
  const key = named?.trim().toLowerCase();
  const hit = key ? sides.find(t => t.name.toLowerCase() === key || t.participants.some(p => p.name.toLowerCase() === key || p.id === named)) : undefined;
  const side = hit ?? (sides.length === 1 ? sides[0] : undefined);
  return side && { id: side.id, name: side.name };
}

// ── Runtime: applying an outcome to a live fight ─────────────────────────────

/** The members of `side` that agreed: a mindless one (bargaining 0) among them fights on regardless. */
export function willing(fight: Encounter, sideId: string): Participant[] {
  return (fight.teams.find(t => t.id === sideId)?.participants ?? [])
    .filter(p => !p.isDead() && p.creature && temperamentOf(p.creature.toStatBlock()).bargaining > 0);
}

/** Another side besides `sideId` still fighting the party — a truce needs a common enemy. */
export const otherEnemySide = (fight: Encounter, sideId: string) =>
  fight.teams.some(t => t.id !== PLAYERS_TEAM_ID && t.id !== sideId && t.participants.some(p => !p.isDead()));

/** Takes `members` out of the fight (or onto the party's side for a truce), fixes the map and turn order, and ends the fight if nobody's left. */
export function applyParley(cid: string, fight: Encounter, side: { id: string; name: string }, ask: ParleyAsk, members: Participant[]): void {
  // A truce with no one else to fight is a surrender.
  const how = ask === 'truce' && !otherEnemySide(fight, side.id) ? 'surrender' : ask;
  if (how === 'truce') fight.truce(members, side);
  else for (const p of members) leaveFight(cid, fight, p, how === 'flee' ? 'fled' : 'surrendered');
  syncFight(fight);
  void saveEncounter(cid, fight);
  if (fight.allEnemiesOut()) claimVictory(cid, fight);
}

/** One creature out of the fight alive; a fleeing one leaves the map too. */
export function leaveFight(cid: string, fight: Encounter, p: Participant, how: 'surrendered' | 'fled'): void {
  fight.yieldParticipant(p, how);
  const map = fightDungeon(cid, fight);
  if (map?.entities.some(e => e.id === p.id)) void recordFact(cid, map, { kind: 'creature_stance', entityId: p.id, stance: how });
  if (how !== 'fled' || !map) return;
  map.entities = map.entities.filter(e => e.id !== p.id);
  if (map.positions) delete map.positions[p.id];
  void saveDungeon(cid, map);
  broadcastDungeon(cid, map);
}

/**
 * After a hit or a death: every other creature on `sideId` facing a new morale trigger rolls a
 * Wisdom save against its morale DC, and flees on a failure. Not the creature whose turn it is —
 * leaving mid-turn would skip the turn order; it tests on the next trigger.
 */
export async function checkMorale(cid: string, fight: Encounter, sideId: string): Promise<void> {
  if (fight.ended) return;
  const { situation } = situationOf(fight, sideId, 0);
  const fled: string[] = [];
  for (const p of [...(fight.teams.find(t => t.id === sideId)?.participants ?? [])]) {
    if (p.isDead() || !p.creature || p === fight.currentActor) continue;
    const triggers = moraleTriggers(p, situation);
    if (!triggers.length) continue;
    p.moraleTested.push(...triggers);
    const dc = moraleDc(temperamentOf(p.creature.toStatBlock()), situation, p.creature.currentHp / Math.max(1, p.creature.hp));
    const save = await rollSavingThrow(cid, p.id, 'wis', dc);
    console.log(`[morale] ${p.name} (${triggers.join(', ')}): WIS ${save.total} vs DC ${dc} — ${save.saved ? 'holds' : 'flees'}`);
    if (save.saved) continue;
    leaveFight(cid, fight, p, 'fled');
    fled.push(p.name);
  }
  if (!fled.length) return;
  await postChat(cid, { text: `${fled.join(', ')} break${fled.length === 1 ? 's' : ''} and flee${fled.length === 1 ? 's' : ''} the fight.`, senderName: 'System', timestamp: Date.now() }, fight.players.filter(p => p.isPlayer).map(p => p.name));
  syncFight(fight);
  void saveEncounter(cid, fight);
  if (fight.allEnemiesOut()) claimVictory(cid, fight);
}

/**
 * A player's parley on their turn (the improvised action resolver read it; the action is already
 * spent). The game sums the DC, then the speaker's own bounds decide: yield outright, roll, or
 * refuse outright. The side's own line is posted either way.
 */
export async function resolveParley(cid: string, fight: Encounter, char: Character, read: ImprovisedActionResult, audience: string[]): Promise<void> {
  const say = (text: string, senderName = 'Virtual DM', extra: object = {}) => postChat(cid, { text, senderName, timestamp: Date.now(), ...extra }, audience);
  const side = parleySide(fight, read.side);
  if (!side) { await say('Nobody there answers — say who you are talking to.', 'System'); return; }
  const approach = APPROACHES.find(a => a.toLowerCase() === read.approach?.toLowerCase()) ?? 'Persuasion';
  const ask = PARLEY_ASKS.find(a => a === read.ask) ?? 'surrender';
  const levers = (read.levers ?? []).filter((l): l is Lever => (LEVERS as string[]).includes(l));
  const attempts = fight.parleyAttempts.get(side.id) ?? 0;
  fight.parleyAttempts.set(side.id, attempts + 1);
  const { leader, situation } = situationOf(fight, side.id, attempts);
  if (!leader?.creature) return;
  const { dc, terms, reasonable } = surrenderDc({ leader: leader.creature.toStatBlock(), approach, ask, levers, quality: Number(read.quality) || 0, situation });
  const bounds = skillBounds(char, approach);
  const members = willing(fight, side.id);
  const verdict = members.length ? parleyVerdict(dc, reasonable, bounds) : 'refuse';
  console.log(`[parley] ${char.name} → ${side.name} (${approach}, ${ask}, ${levers.join('/') || 'no levers'}): DC ${dc} = ${terms.map(t => `${t.label} ${t.value >= 0 ? '+' : ''}${t.value}`).join(', ')}; can roll ${bounds.min}-${bounds.max} → ${verdict}`);
  const refuse = read.refuseLine?.trim() || `${leader.name} answers with steel.`;
  if (verdict === 'refuse') { await say(refuse); return; }
  if (verdict === 'roll') {
    // 2024 PHB Charmed: the charmer has Advantage on ability checks to interact with the charmed creature socially.
    const roll = await rollSkillCheck(cid, char.id, approach, dc, charmerIds(cid, leader.id).includes(char.id) ? [adv(`${leader.name} is Charmed`)] : []);
    await say(`${char.name} rolls ${approach}: ${roll.total} vs DC ${dc} — ${roll.succeeded ? 'SUCCESS' : 'FAILS'}.`, 'System', roll.breakdown ? { breakdown: roll.breakdown } : {});
    if (!roll.succeeded) { await say(refuse); return; }
  }
  await say(read.yieldLine?.trim() || `${leader.name} lowers their weapon.`);
  applyParley(cid, fight, side, ask, members);
}
