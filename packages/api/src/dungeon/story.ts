// The story pass (Planning VDM, docs/ADAPTIVE-DUNGEON.md): once a dungeon is placed, write the story beneath its
// threads — the central force, how this world works (truths, linked), who wants what (forces), the natures of the
// things that matter (assets), which truths each thread rests on, and authored triggers ("when this happens, that
// acts") the engine fires itself. Everything names things placed in THIS dungeon; the engine resolves names to ids.
// One streamed call per generated dungeon (Planning VDM calls stream). A failure leaves the dungeon story-less —
// threads, the Director and facts all work without one; only adaptation needs it.
import type { DirectorCommand, Dungeon, DungeonStory, FactCondition, StoryAsset, StoryForce, StoryTruth } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { focused } from '../utils/llmJson.ts';
import { toSlug } from '../combat/dice.ts';
import { toToolkit } from '../session-processor/adaptation.ts';
import { logDebug, logError } from '../logger.ts';

type Raw = {
  core?: string;
  truths?: { id?: string; statement?: string; links?: string[]; known?: boolean }[];
  forces?: { id?: string; name?: string; wants?: string; acts?: string; where?: string; truths?: string[]; entity?: string }[];
  assets?: { id?: string; name?: string; nature?: string; truths?: string[]; entity?: string; where?: string }[];
  threads?: { id?: string; truths?: string[]; ask?: string }[];
  triggers?: { id?: string; note?: string; setback?: boolean; when?: { fact?: string; name?: string; item?: string }; then?: { cmd: string; who?: string; where?: string; to?: string; state?: string; text?: string; light?: string; air?: string }[] }[];
};

/** The commands a trigger may give — the story pass's and the setback call's. */
export const TRIGGER_COMMANDS = `Trigger commands — exactly these shapes, nothing else:
  {"cmd": "SPAWN", "who": "a creature held back above", "where": "room"}
  {"cmd": "MOVE", "who": "creature", "to": "room"}
  {"cmd": "DOOR", "where": "room the door opens onto", "state": "open|closed|locked|sealed"}
  {"cmd": "DETAIL", "where": "room", "text": "what is now different there, one sentence"}
  {"cmd": "STANCE", "who": "creature", "state": "hostile|surrendered"}
  {"cmd": "ROOM", "where": "room", "light": "dark|dim|bright", "air": "fog|embers|motes|clear"} — the SETBACK only: how the room now looks
  {"cmd": "EXIT", "where": "room", "text": "the new way out, one sentence"} — the SETBACK only: a way out of the dungeon opens there
A state not listed, or a DETAIL with no room, is thrown away.`;
/** What a setback is, for the story pass and the setback call alike — general to any dungeon (Max, 2026-10-30: never
 * assume it is an attack). */
const SETBACK_RULE = 'a reversal right after the party gets what they came for (or a real step toward it), that changes how the place plays from then on: the same rooms, played another way. It may change which ways are open or shut, who is where and whose side they are on, how rooms look, or where the way out is — it need not bring anyone to fight. Its commands are only DOOR, SPAWN, MOVE, STANCE, ROOM and EXIT, and it uses two or more of them. Write no way around it: its note says what has changed and why, in this story\'s terms, and the players find their own way through.';
/** A setback is a change in how the place plays — never one thing. */
const SETBACK_THIN = 'The SETBACK changes only one thing — give it two or more commands that name real things above, so the place plays another way from then on.';
/** Only a setback changes how rooms look or opens a way out. */
const SETBACK_ONLY = new Set(['ROOM', 'EXIT']);
const TRIGGER_SHAPE = `{"id": "kebab", "note": "when X happens, Y acts", "setback": false, "when": {"fact": "item_held|item_gone|creature_dead|npc_left|entity_discovered|room_entered|door_opened|door_closed", "name": "EXACT creature/loot/room/door name", "item": "item_held/item_gone: a word or two naming the item"}, "then": [ONE OF THE COMMANDS BELOW]}`;

/** What is in the dungeon, as the story calls are shown it. */
export function inventory(d: Dungeon): string {
  const creatures = d.entities.filter(e => e.type === 'creature').map(e => `${e.name}${e.statBlock?.side ? ` (side: ${e.statBlock.side})` : ''}${e.statBlock?.isBoss ? ' [boss]' : ''}`);
  const held = (d.pendingSpawns ?? []).map(p => `${p.statBlock.name} (held back until the story calls them)`);
  return `Rooms: ${d.rooms.map(r => r.name).join(' | ')}
Creatures: ${[...new Set([...creatures, ...held])].join('; ')}
Loot: ${d.entities.filter(e => e.type === 'loot').map(e => `${e.name}: ${(e.contents ?? []).join('; ')}`).join(' | ')}
Doors: ${d.entities.filter(e => e.type === 'door').map(e => e.name).join('; ')}`;
}

/** One setback, when the story pass wrote none: a member with that one job. */
function setbackPrompt(d: Dungeon, scenario: string, story: DungeonStory): string {
  return `You are the story architect of a tabletop dungeon that has already been laid out. Its story is written; it lacks one thing — a SETBACK.

The scenario:
${scenario}

The story beneath it: ${story.core}
Truths: ${story.truths.map(t => t.statement).join(' | ')}

The dungeon "${d.name}":
${inventory(d)}

YOUR JOB: one SETBACK trigger — ${SETBACK_RULE}

Return ONLY JSON: {"trigger": ${TRIGGER_SHAPE.replace('"setback": false', '"setback": true')}}

${TRIGGER_COMMANDS}`;
}

export function storyPrompt(d: Dungeon, scenario: string, lore?: string): string {
  const creatures = d.entities.filter(e => e.type === 'creature').map(e => `${e.name}${e.statBlock?.side ? ` (side: ${e.statBlock.side})` : ''}${e.statBlock?.isBoss ? ' [boss]' : ''}`);
  const held = (d.pendingSpawns ?? []).map(p => `${p.statBlock.name} (held back until the story calls them)`);
  const loot = d.entities.filter(e => e.type === 'loot').map(e => `${e.name}: ${(e.contents ?? []).join('; ')}`);
  const traps = d.entities.filter(e => e.type === 'trap').map(e => e.name);
  // The boss's weakness (dungeon/bossKit.ts) becomes a hidden truth someone here can tell of — how the party hears of it.
  const boss = [...d.entities.map(e => e.statBlock), ...(d.pendingSpawns ?? []).map(p => p.statBlock)].find(sb => sb?.isBoss && sb.weakness);
  const weakness = boss?.weakness ? `\nThe boss's weakness — a hidden truth: ${boss.name}: ${boss.weakness.lore} Make it one of the truths (known: false), and give it to a force here who knows it and could let it slip (a captive, a servant, a rival).\n` : '';
  return `You are the story architect of a tabletop dungeon that has already been laid out. Write the STORY BENEATH IT — not events, not steps: what is true here, who wants what, what the important things ARE. A game master will use this to make the dungeon react to anything the players do, in any order.

The scenario:
${scenario}
${lore ? `\nThe lore this place stands on (established): ${lore}\nAdapt the truths, forces and assets from it where they fit, by its names; never contradict it.\n` : ''}
The dungeon "${d.name}":
Rooms: ${d.rooms.map(r => `${r.name}${r.description ? ` — ${r.description}` : ''}`).join(' | ')}
Creatures: ${[...new Set([...creatures, ...held])].join('; ')}
Loot: ${loot.join(' | ')}
Traps: ${traps.join('; ')}
Doors: ${d.entities.filter(e => e.type === 'door').map(e => e.name).join('; ')}
Strands (the questions the story asks): ${(d.questlines ?? []).map(t => `${t.id} — ${t.name}: ${t.premise} Stakes: ${t.stakes}`).join(' | ')}
${weakness}
Return ONLY one JSON object:
{
  "core": "2-3 sentences: the one central force here and the situation it has made. This never changes.",
  "truths": [{"id": "kebab", "statement": "one sentence: how this world works — a hidden mechanism, a weakness, a bond, a cost", "links": ["ids of the truths, forces and assets it touches"], "known": false}],
  "forces": [{"id": "kebab", "name": "...", "wants": "...", "acts": "how they act on it — and WHEN they act (what makes them move)", "where": "a room", "truths": ["truth ids"], "entity": "EXACT creature name above, or empty"}],
  "assets": [{"id": "kebab", "name": "...", "nature": "what it IS — its substance and meaning, never what it unlocks", "truths": ["truth ids"], "entity": "EXACT loot or trap name above, or empty", "where": "a room"}],
  "threads": [{"id": "thread id above", "truths": ["the truth ids it rests on"]}],
  "triggers": [${TRIGGER_SHAPE}]
}

${TRIGGER_COMMANDS}

Rules:
- 4-8 truths, each linked to at least two things. Truths should CHAIN: the threads must touch the same truths, so what players do in one strand changes another.
- Every creature that matters is a force; every key item, relic or record is an asset. Natures are physical and meaningful ("silver blessed by the dawn's priests; it holds their light"), so a transformed thing keeps its nature.
- Triggers are for what a force's own description says it does when something specific happens (a master rises when his anchor breaks; guards are sent when a relic is taken). 2-5 of them, each naming real things above. A trigger never kills or ends the game.
- Exactly one trigger is the SETBACK ("setback": true): ${SETBACK_RULE}`;
}

/** The model's answer → a story with real ids: forces and assets bound to their entities, triggers' conditions and
 * commands resolved by name. Anything naming nothing real is dropped. */
export function parseStory(d: Dungeon, raw: Raw): DungeonStory | null {
  if (!raw.core?.trim()) return null;
  const id = (s?: string) => toSlug(s ?? '');
  const entityId = (name?: string) => { const n = name?.trim().toLowerCase(); return n ? (d.entities.find(e => e.name.toLowerCase() === n)?.id ?? d.pendingSpawns?.find(p => p.statBlock.name.toLowerCase() === n)?.statBlock.id) : undefined; };
  const truths: StoryTruth[] = (raw.truths ?? []).flatMap(t => t.statement?.trim() ? [{ id: id(t.id) || id(t.statement).slice(0, 40), statement: t.statement.trim(), links: (t.links ?? []).map(id), known: t.known === true }] : []);
  const forces: StoryForce[] = (raw.forces ?? []).flatMap(f => f.name?.trim() ? [{ id: id(f.id) || id(f.name), name: f.name.trim(), wants: f.wants ?? '', acts: f.acts ?? '', where: f.where ?? '', home: f.where ?? '', truths: (f.truths ?? []).map(id), ...(entityId(f.entity) ? { entityId: entityId(f.entity)! } : {}) }] : []);
  const assets: StoryAsset[] = (raw.assets ?? []).flatMap(a => a.name?.trim() && a.nature?.trim() ? [{ id: id(a.id) || id(a.name), name: a.name.trim(), nature: a.nature.trim(), truths: (a.truths ?? []).map(id), ...(entityId(a.entity) ? { entityId: entityId(a.entity)! } : {}), ...(a.where ? { holder: a.where, home: a.where } : {}) }] : []);
  const story: DungeonStory = { core: raw.core.trim(), truths, forces, assets, triggers: [], changes: [] };
  for (const t of raw.threads ?? []) {
    // 20b writes "thread_rescue" for "rescue".
    const thread = d.questlines?.find(x => x.id === t.id) ?? d.questlines?.find(x => id(t.id).replace(/^thread-/, '') === x.id);
    if (thread) thread.truths = (t.truths ?? []).map(id).filter(x => truths.some(tr => tr.id === x));
  }
  for (const t of raw.triggers ?? []) {
    const when = triggerCondition(d, t.when);
    const then: DirectorCommand[] = toToolkit(d, story, [], (t.then ?? []).filter(c => t.setback === true || !SETBACK_ONLY.has(c.cmd)).map(c => ({ ...c })));
    if (when && then.length) story.triggers.push({ id: id(t.id) || `trigger-${story.triggers.length + 1}`, note: t.note ?? '', when, then, ...(t.setback === true ? { setback: true as const } : {}) });
  }
  return story;
}

export function triggerCondition(d: Dungeon, w?: { fact?: string; name?: string; item?: string }): FactCondition | undefined {
  const name = w?.name?.trim().toLowerCase();
  switch (w?.fact) {
    case 'item_held': case 'item_gone': { const item = w.item?.trim() || w.name?.trim(); return item ? { fact: w.fact, item } : undefined; }
    case 'room_entered': { const r = d.rooms.find(x => x.name.toLowerCase() === name); return r && { fact: 'room_entered', roomId: r.id }; }
    case 'door_opened': case 'door_closed': {
      const door = d.entities.find(e => e.type === 'door' && e.name.toLowerCase() === name);
      return door && { fact: 'door_state', doorId: door.id, state: w.fact === 'door_opened' ? 'open' : 'closed' };
    }
    case 'creature_dead': case 'npc_left': case 'entity_discovered': {
      const ids = [...d.entities.filter(e => e.name.toLowerCase() === name).map(e => e.id), ...(d.pendingSpawns ?? []).filter(p => p.statBlock.name.toLowerCase() === name).map(p => p.statBlock.id)];
      const fact = w.fact;
      return ids.length > 1 ? { any: ids.map(entityId => ({ fact, entityId })) } : ids[0] ? { fact, entityId: ids[0] } : undefined;
    }
    default: return undefined;
  }
}

/** Writes `dungeon.story` (streamed). Returns whether it did. A story with no setback trigger, no trigger that brings or
 * moves a creature, or whose threads share no truth, is asked for once more naming that (20b left both out of a probe run, 2026-10-23); still short, it is kept. */
export async function writeDungeonStory(d: Dungeon, scenario: string, provider: StoryProviderAdapter, onToken: (t: string) => void = () => {}, lore?: string): Promise<boolean> {
  try {
    let best: DungeonStory | null = null;
    const story = await focused('story', provider, onToken, storyPrompt(d, scenario, lore), raw => {
      const got = parseStory(d, raw as Raw);
      if (!got) return 'Write the "core" and the rest of the story.';
      best = got;
      const sets = (d.questlines ?? []).map(t => new Set(t.truths ?? []));
      const gaps = [
        got.triggers.some(t => t.setback && t.then.length < 2) && SETBACK_THIN,
        !got.triggers.some(t => t.setback) && 'No trigger is the SETBACK ("setback": true) — add one that names real things above, using only DOOR, SPAWN, MOVE, STANCE, ROOM and EXIT.',
        sets.length > 1 && !sets.some((a, i) => sets.some((b, j) => j > i && [...a].some(x => b.has(x)))) && 'No two threads rest on the same truth — the threads must touch the same truths, so what the party does in one changes another.',
        !got.triggers.some(t => t.then.some(c => c.cmd === 'SPAWN' || c.cmd === 'MOVE')) && 'No trigger brings in or moves a creature — the forces here act: add one where a force\'s own description says it comes or goes (SPAWN a creature held back, or MOVE one above).',
      ].filter(Boolean);
      return gaps.length ? gaps.join(' ') : got;
    }) ?? best;
    if (!story) return false;
    if (!story.triggers.some(t => t.setback)) {
      const one = await focused('story setback', provider, onToken, setbackPrompt(d, scenario, story), raw => {
        const t = (raw as { trigger?: NonNullable<Raw['triggers']>[number] }).trigger ?? {};
        // Say which half names nothing, so the retry can fix that half.
        const when = triggerCondition(d, t.when);
        const then = toToolkit(d, story, [], (t.then ?? []).map(c => ({ ...c })));
        const gaps = [
          !when && `Its "when" (${JSON.stringify(t.when ?? {})}) names nothing here — use a fact from the list and an EXACT room, creature, loot or door name above.`,
          then.length === 1 && SETBACK_THIN,
          !then.length && `Its commands (${JSON.stringify(t.then ?? [])}) do nothing here — DOOR "where" is a room a door above opens onto; SPAWN "who" is a creature held back; MOVE and STANCE "who" is a creature above; ROOM and EXIT "where" is a room above.`,
        ].filter(Boolean);
        return gaps.length ? gaps.join(' ') : { id: toSlug(t.id ?? '') || 'setback', note: t.note ?? '', when: when!, then, setback: true as const };
      }, 2, raw => {
        // A setback that still changes only one thing beats none at all.
        const t = (raw as { trigger?: NonNullable<Raw['triggers']>[number] }).trigger ?? {};
        const when = triggerCondition(d, t.when), then = toToolkit(d, story, [], (t.then ?? []).map(c => ({ ...c })));
        return when && then.length ? { id: toSlug(t.id ?? '') || 'setback', note: t.note ?? '', when, then, setback: true as const } : null;
      });
      if (one) story.triggers.push({ ...one, id: story.triggers.some(t => t.id === one.id) ? `${one.id}-setback` : one.id });
    }
    d.story = story;
    logDebug(`[story] ${d.name}: ${story.truths.length} truths, ${story.forces.length} forces, ${story.assets.length} assets, ${story.triggers.length} triggers`);
    return true;
  } catch (err) {
    logError('dungeon/story:writeDungeonStory', err);
    return false;
  }
}
