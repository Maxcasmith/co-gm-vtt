// Reading minds (2024 Detect Thoughts, meta `thoughts`): three cast-time modes, the later ones as a Magic action while the
// spell is held (`sustainedActions`: no slot, the concentration kept). Sense Thoughts lists the thinking creatures — they
// know a language or are telepathic — within range, not through a wall or shut door (the senses system). Read Thoughts
// hands the DM a creature's surface thoughts to tell (it joins the concentration, which Probe Deeper needs); one that knows
// no language gives nothing. Probe Deeper is a Wisdom save: a failure gives the DM its reasoning, emotions and what looms
// large; a success ends the spell. Either way the target knows.
import type { CreatureType, Spell } from 'shared';
import { fightOf } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { feetApart } from '@/combat/runtime/proximity.ts';
import { senseNearby } from '@/combat/runtime/senses.ts';
import { rollSavingThrow, emitCombatRoll } from '@/combat/runtime/rolls.ts';
import { breakConcentration, concentrationLinkOf, linkConcentrationTarget } from '@/combat/runtime/concentration.ts';

export const THOUGHT_MODES = ['Sense Thoughts', 'Read Thoughts', 'Probe Deeper'] as const;
// shortcut: a creature with no languages recorded is judged by its type — these rarely speak; upgrade when every stat block lists its languages.
const MINDLESS: CreatureType[] = ['Beast', 'Ooze', 'Plant', 'Construct'];

/** Whether a creature has thoughts the spell can find: a hero, or a creature that knows a language or is telepathic. */
export function thinks(cid: string, id: string): boolean {
  const p = fightOf(cid, id)?.findParticipant(id);
  if (!p?.creature) return true;
  const langs = p.creature.languages;
  return langs ? langs.length > 0 : !MINDLESS.includes(p.creature.creatureType);
}

const modeOf = (picked: string | undefined) => THOUGHT_MODES.find(m => m === picked) ?? 'Sense Thoughts';

/** Why this activation is refused (before anything is spent). */
export async function thoughtsBlocker(cid: string, casterId: string, spell: Spell, picked: string | undefined, targetIds: string[]): Promise<string | undefined> {
  const t = spell.combat?.thoughts;
  if (!t) return undefined;
  const mode = modeOf(picked);
  if (mode === 'Sense Thoughts') return undefined;
  const target = targetIds.find(id => id !== casterId);
  if (!target) return `${mode} needs a creature to aim at.`;
  const away = feetApart(cid, casterId, target);
  if (away !== undefined && away > t.rangeFt) return `${mode} reaches ${t.rangeFt} ft — that creature is ${away} ft away.`;
  if (mode === 'Probe Deeper' && !(await concentrationLinkOf(cid, casterId, spell.name))?.targetIds.includes(target)) return 'Probe Deeper needs a mind you are already reading — use Read Thoughts first.';
  return undefined;
}

/** The activation (its cost paid, the concentration held by the caller). */
export async function resolveThoughts(cid: string, casterId: string, casterName: string, spell: Spell, picked: string | undefined, targetIds: string[], dc: number): Promise<void> {
  const t = spell.combat?.thoughts;
  if (!t) return;
  const say = (text: string) => postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [casterId]);
  const mode = modeOf(picked);
  if (mode === 'Sense Thoughts') {
    const sensed = senseNearby(cid, casterId, casterName, { ...spell, combat: { ...spell.combat!, senses: { rangeFt: t.rangeFt, thinking: true } } }) ?? [];
    await say(sensed.length ? `${spell.name}: you sense ${sensed.join('; ')}.` : `${spell.name}: you sense no thinking mind within ${t.rangeFt} feet.`);
    return;
  }
  const target = targetIds.find(id => id !== casterId)!;
  const name = fightOf(cid, target)?.findParticipant(target)?.name ?? target;
  if (mode === 'Read Thoughts') {
    if (!thinks(cid, target)) { await say(`${casterName} learns nothing from ${name} — it knows no language and isn't telepathic.`); return; }
    await linkConcentrationTarget(cid, casterId, spell.name, target);
    await say(`${casterName} reads ${name}'s surface thoughts. (DM: say what is most on ${name}'s mind right now.)`);
    return;
  }
  const { saved, breakdown } = await rollSavingThrow(cid, target, 'wis', dc, [], [], true);
  emitCombatRoll(cid, target, { actorName: name, label: `WIS save vs ${spell.name}`, dc, success: saved, breakdown });
  if (saved) {
    await breakConcentration(cid, casterId);
    await say(`${casterName} tries to probe deeper, but ${name} shuts them out — ${spell.name} ends, and ${name} knows.`);
    return;
  }
  await say(`${casterName} probes ${name}'s mind. (DM: reveal ${name}'s reasoning, emotions, and something that looms large in its mind — a worry, a love, a hate. ${name} knows it is being read.)`);
}
