// A player who offers one of their own spells for something in the world ("I can make water for you") gets it played by
// its rules: the narrator sees the spell's text and the caster's slots left, appended last (prompt cache tier 4), only
// on a turn whose message points at one of their spells. The narrator has no spell list otherwise (Max, 2026-11-06: an
// offer of a water spell was argued away with made-up limits because the narrator never saw what the spell does).
import { canCastRituals, ownedFeatureSpells, ritualTimeSecs, spellSlotTable, spellSlotsLeft, type Character, type ChatPayload, type Spell } from 'shared';
import { spellFor } from '@/routes/spells.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { logError } from '@/logger.ts';

const MINOR = new Set(['of', 'or', 'and', 'the', 'a', 'an', 'to', 'with', 'on', 'in']);
const stem = (w: string) => w.replace(/'s$/, '').replace(/s$/, '');
const wordsOf = (s: string) => (s.toLowerCase().match(/[a-z']+/g) ?? []).map(stem);

/** Spells of theirs the message points at: a one-word name said outright, else two of its words ("create … water"). */
export function spellsMentioned(said: string, character: Character): Spell[] {
  const heard = new Set(wordsOf(said));
  const names = [...new Set([...(character.spells ?? []), ...ownedFeatureSpells(character).map(s => s.name)])];
  return names.filter(name => {
    const key = wordsOf(name).filter(w => !MINOR.has(w));
    const hits = key.filter(w => heard.has(w)).length;
    return key.length === 1 ? hits === 1 : hits >= 2;
  }).map(n => spellFor(character, n)).filter((s): s is Spell => !!s);
}

/** The latest player message's speaker and the spells of theirs it points at, or undefined when it points at none. */
function mentioned(log: ChatPayload[], party: Character[]): { who: Character; spells: Spell[] } | undefined {
  const last = [...log].reverse().find(m => party.some(c => c.name === m.senderName));
  const who = last && party.find(c => c.name === last.senderName);
  const spells = last && who ? spellsMentioned(last.text, who) : [];
  return who && spells.length ? { who, spells } : undefined;
}

/** The block for the latest player message, or undefined when it points at none of their spells. */
export function spellNote(log: ChatPayload[], party: Character[]): string | undefined {
  const m = mentioned(log, party);
  if (!m) return undefined;
  const { who, spells } = m;
  // The game's own numbers for planning a long job (HERO_ABILITIES_DOC): slots per Long Rest and left, and the ritual way
  // when they have it — no slot, its casting time plus 10 minutes.
  const { slots, pact } = spellSlotsLeft(who);
  const table = spellSlotTable(who);
  const count = (ns: number[], p: number) => ns.map((n, i) => n ? `${n} of level ${i + 1}` : '').filter(Boolean).concat(p ? [`${p} pact`] : []).join(', ') || 'none';
  const ritual = (s: Spell) => s.isRitual && canCastRituals(who) ? ` Can be cast as a Ritual: no slot, ${ritualTimeSecs(s) / 60} minutes a casting.` : '';
  return `${who.name}'s latest message points at their own spells — their rules, to play it by:\n${spells.map(s =>
    `- ${s.name} (${s.level ? `level ${s.level}` : 'cantrip — no slot, as often as they like'}${s.isRitual ? ', ritual' : ''}; ${s.castingTime}; range ${s.range}; ${s.duration}): ${s.text.replace(/\s+/g, ' ').trim()}${s.atHigherLevels ? ` ${s.atHigherLevels.replace(/\s+/g, ' ').trim()}` : ''}${ritual(s)}`).join('\n')}\n${who.name}'s spell slots: ${count(table.slots, table.pact?.count ?? 0)} each Long Rest; ${count(slots, pact)} left now.`;
}

// A long job (Max, 2026-11-06): when the hero means to use one of these spells on something that takes more than one
// casting, the DM answers out of character with the sums before anything happens — the per-casting amount and the job's
// size from one small call, every other number from the engine (slots each Long Rest, castings, days, ritual hours).
// The narrator was asked to do it and mostly didn't, so the game writes the note itself.
const PLAN_RULES = `A player in a tabletop RPG has just mentioned one of their own spells. From the recent chat and the spell's rules, decide:
- using: true when they mean to use or offer the spell for some job now (to make, fill, move, mend, light, clear ... something); false for a question about it, a passing mention, or casting it on a creature in a fight.
- spell: which of the listed spells.
- perCasting: how much one casting does toward that job, as a number, from the rules text (at its lowest level).
- unit: the unit of perCasting and jobAmount, in a word or two.
- job: the job, in a few words, as the player would say it.
- jobAmount: how much the job needs in that unit, from the chat; estimate when the chat gives it in other terms.
- estimated: true when jobAmount is your estimate rather than said outright.
Answer as JSON.`;

const PLAN_SCHEMA = (names: string[]) => ({
  type: 'object',
  properties: {
    using: { type: 'boolean' }, spell: { type: 'string', enum: names }, perCasting: { type: 'number' }, unit: { type: 'string' },
    job: { type: 'string' }, jobAmount: { type: 'number' }, estimated: { type: 'boolean' },
  },
  required: ['using', 'spell', 'perCasting', 'unit', 'job', 'jobAmount', 'estimated'],
  additionalProperties: false,
});

interface Plan { using: boolean; spell: string; perCasting: number; unit: string; job: string; jobAmount: number; estimated: boolean }

/** The out-of-character note for a job the hero's spell needs more than one casting for, or undefined (no spell, not a
 * job, one casting covers it, or the call failed — the narrator plays it). */
export async function longJobNote(log: ChatPayload[], party: Character[], provider: StoryProviderAdapter): Promise<string | undefined> {
  const m = mentioned(log, party);
  if (!m) return undefined;
  try {
    const chat = log.slice(-4).map(x => `${x.senderName}: ${x.text.replace(/\[\[[^\]]*\]\]/g, '').trim()}`).join('\n');
    const rules = m.spells.map(s => `- ${s.name}: ${s.text.replace(/\s+/g, ' ').trim()} ${s.atHigherLevels.replace(/\s+/g, ' ').trim()}`).join('\n');
    const raw = await provider.chat(PLAN_RULES, [{ role: 'user', content: `## Spells\n${rules}\n\n## Recent chat\n${chat}` }], { name: 'spell_plan', schema: PLAN_SCHEMA(m.spells.map(s => s.name)) });
    const p = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Plan;
    const spell = m.spells.find(s => s.name === p.spell);
    if (!p.using || !spell || !(p.perCasting > 0) || !(p.jobAmount > p.perCasting)) return undefined;
    return planNote(m.who, spell, p);
  } catch (err) {
    logError('spellMention:longJobNote', err);
    return undefined;
  }
}

/** The note itself — every number but the two amounts is the engine's. Exported for the selfcheck. */
export function planNote(who: Character, spell: Spell, p: Pick<Plan, 'perCasting' | 'unit' | 'job' | 'jobAmount' | 'estimated'>): string {
  const castings = Math.ceil(p.jobAmount / p.perCasting);
  const amount = `${p.estimated ? 'about ' : ''}${p.jobAmount} ${p.unit}`;
  const head = `(Out of character: if you mean ${spell.name}, one casting gives ${p.perCasting} ${p.unit}. The job (${p.job}) needs ${amount}, so ${castings} castings`;
  const hours = Math.ceil(castings * ritualTimeSecs(spell) / 3600);
  const ritual = spell.isRitual && canCastRituals(who) ? ` As rituals they need no slots: ${castings} × ${ritualTimeSecs(spell) / 60} minutes, about ${hours} hour${hours === 1 ? '' : 's'}.` : '';
  if (!spell.level) return `${head} — it's a cantrip, so no slots: as often as you like.${ritual} Do you want to go ahead?)`;
  // ponytail: counts every slot of the spell's level or higher as one casting at its lowest level — an upcast's bigger
  // amount isn't reckoned; read the "additional per level" text if that ever matters.
  const table = spellSlotTable(who);
  const each = table.slots.slice(spell.level - 1).reduce((a, n) => a + n, 0) + ((table.pact?.level ?? 0) >= spell.level ? table.pact!.count : 0);
  if (!each) return `${head}, and you have no slots that can cast it.${ritual} Do you want to go ahead?)`;
  const days = Math.ceil(castings / each);
  return `${head}: ${castings} spell slots. You get ${each} each Long Rest, so that's ${days} day${days === 1 ? '' : 's'} of casting.${ritual} Do you want to go ahead?)`;
}
