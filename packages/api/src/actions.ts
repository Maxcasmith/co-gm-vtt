// Two-pass DM, the engine's half: runs the classifier's commands (session-processor/actionClassifier.ts) through
// the paths the game already has, by id, and says in plain words what it did — the DM narrates from that
// ("Game results", prompts.ts). Everything else in the turn is still the DM's, as tags.
import type { BoardView, ChatPayload, CheckRequest, Dungeon } from 'shared';
import { formatClockTime, stripDmTags, trackOf, trackTown } from 'shared';
import { getFeatureProvider, getFeatureProviderOr, type StoryProviderAdapter } from './providers/index.ts';
import { SELF_WAIT, boardReadLine, selfWaitUntil, buildClassifierScene, classifyAction, namesPlace, recentChat, waitTarget, type ActionCommand, type ClassifierScene } from './session-processor/actionClassifier.ts';
import { nextFire } from './storyEvents/engine.ts';
import { getWorldTimeSecs } from './combat/runtime/environment.ts';
import type { TagEffect } from './tag-processor.ts';
import { FIXES_TIME, coinPickup, structureItems } from './tag-processor.ts';
import { applyEffects, claimTurnTime, resolveSpellCast, triesToLeaveSealedTown } from './effects.ts';
import { findSpell } from './routes/spells.ts';
import { getConfig, listCharacters, readEntity, readManifest, readQuestsById, readWorldMap, removePartyAlly, saveDungeon } from './storage.ts';
import { toSlug } from './combat/dice.ts';
import { resolvePlayerItemUse } from './socketHandlers/inventory.ts';
import { recordFact, sameItem, takeFromLoot } from './dungeon/facts.ts';
import { stampKeys, stampDocuments, openWithCarriedKey } from './dungeon/runtime.ts';
import { answerPuzzle, hintPuzzle, revealVote } from './dungeon/puzzle.ts';
import { roomAt } from './dungeon/index.ts';
import { dropObstacleCheck, forcesWith, holdObstacleCheck } from './dungeon/obstacle.ts';
import { offerHelp } from './help.ts';
import { allyWaits, attemptRecruit } from './recruit.ts';
import type { Approach } from './combat/parley.ts';
import { NON_PLAYER_SENDERS, audienceTracks, getPartyGroups, groupTrack, readChatContext, sceneFor, type ChatAudience } from './partyGroups.ts';
import { io, occupantsOf, playerSocketIds } from './state.ts';
import { exitBlockedFor, leaveVote } from './dungeon/exitRoute.ts';
import { enter, explore, frontageNote, placeOfKind } from './establishments/place.ts';
import { townDirectionsFor, travelTarget } from './townDirections.ts';
import { logDebug } from './logger.ts';
import { startShopping } from './shops/trade.ts';
import { readBoard } from './missives.ts';
import { firstMeeting } from './session-processor/firstMeeting.ts';
import { isPlaceholder } from './session-processor/npcNaming.ts';

/** The game's half of a two-pass turn: who acted, what they did, what came of it. */
export interface TwoPassTurn { speaker: string; scene: ClassifierScene; commands: ActionCommand[]; outcome: ActionOutcome }

/** The player lines since the DM last spoke, when they are one player's — several players or a roll result in
 * the turn leave it to the DM, as before. */
export function playerTurn(log: ChatPayload[]): { speaker: string; said: string; before: ChatPayload[] } | null {
  const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
  let i = log.length;
  while (i > 0 && !isDm(log[i - 1]!)) i--;
  // A game notice (a cast, a pickup, lost concentration) isn't the player's turn; a roll result is (it carries its
  // breakdown) and goes to the DM. Castle Black 2026-10-19: "Gia casts Light." sent the pantry search past two-pass.
  const turn = log.slice(i).filter(m => m.senderName !== 'System' || m.breakdown);
  const speakers = new Set(turn.map(m => m.senderName));
  if (!turn.length || speakers.size !== 1 || turn.some(m => NON_PLAYER_SENDERS.has(m.senderName))) return null;
  return { speaker: turn[0]!.senderName, said: turn.map(m => m.text).join(' '), before: log.slice(0, i) };
}

/** Pass one: classify the turn's line and, when it's a physical action, run it. A note = the DM handles the turn,
 * told what the classifier saw; null = the DM handles it as always. */
export async function twoPassAction(cid: string, audience: ChatAudience, dungeon?: Dungeon): Promise<TwoPassTurn | { speaker: string; note: string; question?: true } | null> {
  const turn = playerTurn(await readChatContext(cid, audience));
  if (!turn) return null;
  const config = await getConfig();
  const dm = getFeatureProvider(config, 'dmChatResponse');
  let scene = await buildClassifierScene(cid, turn.speaker, audience, dungeon);
  // Backup for the DM's CONVERSATION:LEAVE: taking leave of the one talked with, or settling in to wait on one's own
  // till a time, ends the talk before the line is read — mid-talk a wait is never the speaker's, so "I shall await your
  // return at 10 p.m." never waited (autoplay 2026-11-25).
  if (scene.talkingWith && !scene.nearby && !dungeon && partsFromTalk(turn.said)) {
    await applyEffects(cid, [{ type: 'conversation_leave' }], audience);
    scene = await buildClassifierScene(cid, turn.speaker, audience, dungeon);
  }
  const { act, commands, note, question } = await classifyAction(getFeatureProviderOr(config, 'actionClassifier', dm), scene, recentChat(turn.before), turn.said);
  logDebug(`[two-pass] ${turn.speaker}: "${turn.said.slice(0, 80)}" → ${act ? JSON.stringify(commands) : note ? `other (${note.slice(0, 40)}…)` : 'other'}`);
  if (note) {
    // A question in town may be "what's around here?": the doors come along, rolled, so the DM doesn't invent them.
    const doors = question && scene.town ? await frontageNote(cid, await audienceTracks(cid, audience)) : null;
    return { speaker: turn.speaker, note: doors ? `${note}\n${doors}` : note, ...(question ? { question } : {}) };
  }
  if (!act) return null;
  const outcome = await runActions(cid, audience, scene, commands, getFeatureProviderOr(config, 'tagEffectProcessing', dm), dungeon);
  return { speaker: turn.speaker, scene, commands, outcome };
}

const TAKES_LEAVE = /\b(?:good-?bye|farewell|bye for now|see you (?:later|then|tonight|soon|there|at)|until then|safe travels|(?:take|taking) (?:my|our) leave)\b/i;
/** A line that takes leave of the one talked with, or has the speaker waiting on their own till a set time. */
export function partsFromTalk(said: string): boolean {
  return TAKES_LEAVE.test(said) || said.split(/(?<=[.!?])\s+/).some(s => SELF_WAIT.test(s) && FIXES_TIME.test(s)) || selfWaitUntil(said) === 'event';
}

/** The narration's tags for what the game already did — the speaker's own action, by kind — are ignored;
 * everything else (an NPC's reply, the DM's own decisions) applies. */
export function dropRepeats(turn: TwoPassTurn, effects: TagEffect[], checkRequests: CheckRequest[]): { effects: TagEffect[]; checkRequests: CheckRequest[] } {
  const me = turn.speaker.trim().toLowerCase(), is = (name: string) => name.trim().toLowerCase() === me;
  const did = new Set(turn.commands.map(c => c.cmd));
  const given = turn.commands.filter(c => c.cmd === 'give').map(c => (turn.scene.carries[c.item!] ?? '').replace(/ ×\d+$/, '').toLowerCase());
  const repeats = (e: TagEffect): boolean =>
    ((did.has('take') || did.has('grab')) && (e.type === 'inventory_add' || e.type === 'currency_add') && is(e.player))
    || (did.has('break') && e.type === 'item_remove' && is(e.holder))
    || (did.has('give') && ((e.type === 'item_remove' && is(e.holder)) || (e.type === 'inventory_add' && e.items.some(i => given.includes(i.name.toLowerCase())))))
    // The narrator's ITEM_REMOVE for the potion the game already spent is the same potion (autoplay 2026-11-24: one sip took two).
    || (did.has('use') && ((e.type === 'item_used' && is(e.characterName)) || (e.type === 'item_remove' && is(e.holder)) || (e.type === 'spell_cast' && is(e.player))))
    || (did.has('cast') && e.type === 'spell_cast' && is(e.player))
    || (did.has('travel') && (e.type === 'travel' || e.type === 'leave' || e.type === 'dungeon_gen'))
    || (did.has('leave') && (e.type === 'leave' || e.type === 'dungeon_exit'))
    || (did.has('accept') && (e.type === 'quest_add' || e.type === 'missive_take'))
    || (did.has('talk') && e.type === 'conversation_enter');
  return {
    effects: effects.filter(e => !repeats(e)),
    checkRequests: did.has('check') || did.has('recruit') || did.has('help') ? checkRequests.filter(r => !is(r.player)) : checkRequests,
  };
}

/** A known NPC addressed by name whose home ("Found at") is another place than the group's — or null when they could
 * be here (no notes, no home, or home is here or inside here). */
async function awayNpc(cid: string, said: string, audience: ChatAudience, dungeon?: Dungeon): Promise<{ name: string; at: string } | null> {
  const slug = toSlug(said.replace(/^the\s+/i, ''));
  // Stood by the GM where the group can see them (coGm/npcTokens.ts).
  if (dungeon?.entities.some(e => e.type === 'npc' && e.npc === slug && e.discovered)) return null;
  const md = await readEntity(cid, 'npc', slug, ['profile']);
  const home = md?.match(/\*\*Found at:\*\*\s*\[\[([^\]]+)\]\]/)?.[1];
  const manifest = await readManifest(cid);
  if (!md || !home || !manifest) return null;
  const at = (await sceneFor(cid, manifest, await audienceTracks(cid, audience))).currentLocation;
  const map = await readWorldMap(cid);
  if (!at || home === at || map?.locations[home]?.parent === at) return null;
  return { name: md.match(/^# (.+)$/m)?.[1]?.trim() ?? said, at: map?.locations[home]?.name ?? home };
}

/** Things picked up, built into items as a pickup is. A coin line the parse missed comes back from the model as
 * "Gold Pieces ×17" (Castle Black pit) — that goes to the purse too. */
async function pickupEffects(player: string, names: string[], structurer: StoryProviderAdapter): Promise<TagEffect[]> {
  if (!names.length) return [];
  const effects: TagEffect[] = [];
  const items = (await structureItems('PICKED_UP_ITEM', names, structurer)).filter(i => {
    const coins = coinPickup(`${i.quantity ?? 1} ${i.name}`);
    if (coins) effects.push({ type: 'currency_add', player, ...coins });
    return !coins;
  });
  if (items.length) effects.push({ type: 'inventory_add', player, items });
  return effects;
}

export interface ActionOutcome {
  /** Roll buttons to show the speaker. */
  checkRequests: CheckRequest[];
  /** What the game did, one line each, for the DM's "Game results". */
  results: string[];
  /** One plain sentence posted in place of the narration if the DM comes back empty (session-processor narrate). */
  fallback: string;
  /** A line the game posts instead of a turn — the DM is never called: an out-of-character answer (townDirections
   * travelTarget), or the missive board, shown to the reader in its overlay. */
  ooc?: string;
}

export async function runActions(
  cid: string, audience: ChatAudience, scene: ClassifierScene, commands: ActionCommand[],
  structurer: StoryProviderAdapter, dungeon?: Dungeon,
): Promise<ActionOutcome> {
  const { speaker } = scene;
  const name = (id = '') => scene.here.find(t => t.id === id)?.name ?? scene.carries[id] ?? id;
  const out: ActionOutcome = { checkRequests: [], results: [], fallback: '' };
  const say = (line: string) => { if (!out.fallback) out.fallback = line; };
  const chars = await listCharacters(cid);
  const me = chars.find(c => c.name.trim().toLowerCase() === speaker.trim().toLowerCase());

  // A grab of what a container here holds is a take from it, so the loot's own item (and the story fact it carries) moves:
  // Castle Black 2026-10-19, "I take the fresh candle" made a new "Fresh Ritual Candle" while Elsbeth's candle — the one
  // the quest waited on — stayed in its container.
  const heldHere = (thing: string) => {
    const noun = thing.toLowerCase().match(/[a-z]+$/)?.[0];
    const hits = noun ? scene.here.filter(t => t.kind === 'container' && t.contents?.length && new RegExp(`\\b${noun}s?\\b`).test(`${t.name} ${t.contents.join(' ')}`.toLowerCase())) : [];
    return hits.length === 1 ? hits[0]!.id : undefined;
  };
  const steps = commands.map(c => c.cmd === 'grab' && heldHere(c.thing ?? '') ? { cmd: 'take', from: heldHere(c.thing!)! } : c);

  for (const c of steps) {
    // Steps run in order and stop at the first roll: "heave the portcullis, then go through" can't walk through
    // before the Athletics roll is back. What's left is the DM's, once the roll is in.
    if (out.checkRequests.length) { out.results.push(`stopped at the roll: the rest of what ${speaker} said waits on it — narrate none of it as done`); break; }
    if (c.cmd === 'read' && scene.here.some(t => t.id === c.target && t.kind === 'board')) {
      // The board overlay opens for the reader with the notices (stocked now if bare); chat gets one line, no narration.
      const sid = me && playerSocketIds.get(me.id);
      let board: BoardView | null = null;
      try {
        board = await readBoard(cid, await audienceTracks(cid, audience), (await readManifest(cid))?.worldTimeSecs ?? 43200, () => { if (sid) io.to(sid).emit('board:loading'); });
      } catch (err) { if (sid) io.to(sid).emit('board:close'); throw err; }
      if (board && sid) io.to(sid).emit('board:open', board);
      const n = board?.missives.length ?? 0;
      out.ooc = boardReadLine(n);
      break;
    }
    if (c.cmd === 'wait') {
      // The game keeps the time: up to what they named, or to the first world event due here before then
      // (storyEvents/engine.ts) — never past it. Waiting for something that isn't coming is an hour, then nothing came.
      const now = await getWorldTimeSecs(cid);
      const target = waitTarget(c.until!, now) ?? now + 3600;
      const tracks = await audienceTracks(cid, audience) ?? [await groupTrack(cid, null)];
      const stop = await nextFire(cid, tracks, now, target);
      const forEvent = c.until!.trim().toLowerCase() === 'event';
      const end = stop ?? (forEvent ? now + 3600 : target);
      await claimTurnTime(cid, end - now, 'measured');
      out.results.push(stop !== null
        ? `${speaker} waited until ${formatClockTime(end)} — then something began: narrate only the wait up to that moment, the game hands you what comes next`
        : forEvent ? `${speaker} waited an hour, until ${formatClockTime(end)}, and nothing came — narrate the wait and the quiet` : `${speaker} waited until ${formatClockTime(end)} — narrate the time passing`);
      say(`${speaker} waits until ${formatClockTime(end)}.`);
      break;
    }
    if (c.cmd === 'check') {
      out.checkRequests.push({ player: speaker, skill: c.skill!, type: 'check' });
      // At a barred way the game settles the roll and the map (dungeon/obstacle.ts).
      // Only a skill that could force it — an Investigation aimed at the doors is a look, not an attempt.
      const obstacle = scene.here.some(t => t.id === c.target && t.kind === 'obstacle') ? dungeon?.entities.find(e => e.id === c.target && forcesWith(e, c.skill!)) : undefined;
      if (obstacle) holdObstacleCheck(cid, dungeon!, obstacle, speaker, c.skill!, await readChatContext(cid, audience), structurer);
      else dropObstacleCheck(cid, speaker);
      say(c.target && c.target !== 'area' ? `${speaker} turns to ${name(c.target)}.` : `${speaker} sets to it.`);
      out.results.push(`showed ${speaker} a ${c.skill} check button${c.target && c.target !== 'area' ? ` for ${name(c.target)}` : ''}. Write only the setup — what they do and the build-up — and stop; the result comes from the roll`);
    } else if (c.cmd === 'help') {
      // Advantage on the helped one's next check, if the helper is trained in its skill — settled at the roll (help.ts).
      const helped = name(c.to);
      offerHelp(cid, speaker, helped);
      out.results.push(`${speaker} is helping ${helped}: ${helped}'s next check has Advantage if ${speaker} is trained in its skill. Write only ${speaker} lending a hand — no roll for ${speaker}`);
      say(`${speaker} lends ${helped} a hand.`);
    } else if (c.cmd === 'answer' || c.cmd === 'hint' || c.cmd === 'reveal') {
      // The dungeon's puzzle: the game settles it (dungeon/puzzle.ts), the narrator tells what it posted.
      if (!dungeon) continue;
      out.results.push(c.cmd === 'answer' ? await answerPuzzle(cid, dungeon, speaker, [c.answer ?? ''], audience)
        : c.cmd === 'hint' ? await hintPuzzle(cid, dungeon, speaker)
        : revealVote(cid, dungeon, speaker, audience));
    } else if (c.cmd === 'open') {
      const lock = dungeon?.entities.find(e => e.id === c.target && e.type === 'loot' && e.locked);
      if (lock && !await openWithCarriedKey(cid, dungeon!, lock, speaker)) { out.results.push(lock.puzzleLock && !lock.requiresKeyId ? `${name(c.target)} is held shut by the puzzle here — it opens when that part is solved` : lock.arcaneLock ? `${name(c.target)} is held shut by magic — no key, pick or force opens it` : `${name(c.target)} is locked and stays shut — its key, a lockpick or force would open it`); continue; }
      if (lock) await saveDungeon(cid, dungeon!);
      out.results.push(`opened ${name(c.target)}`);
      say(`${speaker} opens ${name(c.target)}.`);
    } else if (c.cmd === 'take') {
      // A dungeon loot's contents: coins to the purse, the rest built into items as a pickup is; then it's empty.
      const loot = dungeon?.entities.find(e => e.id === c.from && e.type === 'loot');
      const contents = loot?.contents ?? [];
      if (loot?.locked && !await openWithCarriedKey(cid, dungeon!, loot, speaker)) { out.results.push(loot.puzzleLock && !loot.requiresKeyId ? `${name(c.from)} is held shut by the puzzle here — nothing comes out until that part is solved` : loot.arcaneLock ? `${name(c.from)} is held shut by magic — nothing comes out of it` : `${name(c.from)} is locked — nothing comes out of it until its key, a lockpick or force opens it`); continue; }
      if (!loot || !contents.length) { out.results.push(`found nothing to take in ${name(c.from)}`); continue; }
      const effects: TagEffect[] = [];
      const itemNames: string[] = [];
      for (const thing of contents) {
        const coins = coinPickup(thing);
        if (coins) effects.push({ type: 'currency_add', player: speaker, ...coins });
        else itemNames.push(thing);
      }
      effects.push(...await pickupEffects(speaker, itemNames, structurer));
      // A key's loot: what comes out of it is that door's key.
      for (const e of effects) if (e.type === 'inventory_add') stampDocuments(dungeon!, stampKeys(dungeon!, e.items, loot));
      // Emptied first: the pickup's own loot match (facts.ts noteItemsHeld) must not take from a neighbouring container.
      loot.contents = [];
      await applyEffects(cid, effects, audience);
      await recordFact(cid, dungeon!, { kind: 'loot_taken', lootId: loot.id, by: speaker });
      await saveDungeon(cid, dungeon!);
      out.results.push(`moved what was in ${loot.name} (${contents.join('; ')}) into ${speaker}'s inventory`);
      say(`${speaker} takes what was in ${loot.name}.`);
    } else if (c.cmd === 'grab') {
      // Anything loose the player wants, worthless or not — people pick up everything (Castle Black pantry jar).
      await applyEffects(cid, await pickupEffects(speaker, [c.thing!], structurer), audience);
      out.results.push(`put ${c.thing} into ${speaker}'s inventory`);
      say(`${speaker} takes ${c.thing}.`);
    } else if (c.cmd === 'break') {
      // Gone from the game the turn it happens, so a story waiting on it moves then: Castle Black 2026-10-19, the Count's
      // onyx anchor smashed in its coffin recorded nothing until "so that's the pendant smashed then?".
      const owned = me?.inventory?.find(i => sameItem(c.thing!, i.name));
      if (owned) await applyEffects(cid, [{ type: 'item_remove', holder: speaker, itemName: owned.name, quantity: 1 }], audience);
      else if (dungeon) {
        const at = dungeon.positions?.[speaker];
        const room = at && roomAt(dungeon, at.gx, at.gy);
        if (room && takeFromLoot(dungeon, room, c.thing!)) await saveDungeon(cid, dungeon);
        await recordFact(cid, dungeon, { kind: 'item_gone', item: c.thing!, from: speaker });
      }
      out.results.push(`destroyed ${owned?.name ?? c.thing} — it is gone`);
      say(`${speaker} breaks ${owned?.name ?? c.thing}.`);
    } else if (c.cmd === 'give') {
      // The giver's own item object moves — it isn't rebuilt from its name.
      const item = me?.inventory?.find(i => i.id === c.item);
      if (!item) { out.results.push(`found no ${name(c.item)} on ${speaker} to hand over`); continue; }
      const receiver = chars.find(ch => ch.id === c.to)?.name ?? name(c.to);
      await applyEffects(cid, [
        { type: 'item_remove', holder: speaker, itemName: item.name, quantity: 1 },
        { type: 'inventory_add', player: receiver, items: [{ ...item, quantity: 1 }] },
      ], audience);
      out.results.push(`moved one ${item.name} from ${speaker} to ${receiver}`);
      say(`${speaker} hands ${item.name} to ${receiver}.`);
    } else if (c.cmd === 'use') {
      if (!me || !me.inventory?.some(i => i.id === c.item)) { out.results.push(`found no ${name(c.item)} on ${speaker}`); continue; }
      const on = c.on && c.on !== 'self' ? name(c.on) : undefined;
      const refused = await resolvePlayerItemUse(cid, { characterId: me.id, characterName: me.name, itemId: c.item!, targetName: on });
      if (refused) {
        out.results.push(`${speaker} could not use ${name(c.item)}: ${refused} Write ${speaker} reaching for it and it not happening for that reason — nothing used`);
        say(`${speaker} can't use ${name(c.item)}.`);
        continue;
      }
      out.results.push(`used ${name(c.item)} ${on ? `on ${on}` : `for ${speaker}`}`);
      say(`${speaker} uses ${name(c.item)}${on ? ` on ${on}` : ''}.`);
    } else if (c.cmd === 'cast') {
      // The DM's CAST_SPELL path (effects.ts resolveSpellCast), run before the narration: a cast the game refuses is never
      // written as done (Castle Black 2026-10-19: "needs a free hand" came after the DM had narrated False Life).
      const on = c.on && c.on !== 'self' ? name(c.on) : undefined;
      const r = await resolveSpellCast(cid, speaker, c.spell!, on);
      if (!r.ok) {
        out.results.push(`${speaker} could not cast ${c.spell}: ${r.reason ?? 'the game refused it'} Write ${speaker} reaching for the spell and it not happening for that reason — no effect, nothing spent`);
        say(`${speaker} can't cast ${c.spell}.`);
        continue;
      }
      if (r.alreadyActive) {
        out.results.push(`${c.spell} is still active on ${on ?? speaker} from the earlier casting — not cast again, nothing spent. Narrate it as already in effect`);
        say(`${c.spell} is still active.`);
        continue;
      }
      const applied = !!findSpell(c.spell!)?.combat?.explorationCastable;
      out.results.push(`${speaker} cast ${c.spell}${on ? ` on ${on}` : ''}${applied ? ' — the game applied its effect' : ''}. Narrate the casting and only what the spell itself does`);
      say(`${speaker} casts ${c.spell}.`);
    } else if (c.cmd === 'dismiss') {
      // The player's word, not the Director's a turn later: Castle Black 2026-10-19, "wait here" to Elsbeth at the gate
      // left her in the party, and the Director's PARTY_LEAVE then set her down in the Great Hall beside Gia.
      const at = dungeon?.positions?.[speaker];
      const stayed = dungeon && at ? await allyWaits(cid, dungeon, c.ally!, at) : null;
      if (!stayed) await removePartyAlly(cid, c.ally!);
      out.results.push(stayed ? `${name(c.ally)} parted from the party and stays here, where ${speaker} left them` : `${name(c.ally)} left the party`);
      say(`${name(c.ally)} stays behind.`);
    } else if (c.cmd === 'leave' && dungeon) {
      // Checked before the prose (Max, 2026-10-20): the narrator never writes them out of a place they can't leave. Clear,
      // the party votes first (exitRoute.ts leaveVote) — a Yes walks them out, and effects.ts checks the way again then.
      const tracks = await audienceTracks(cid, audience);
      const groups = await getPartyGroups(cid);
      const blocked = exitBlockedFor(dungeon, occupantsOf(cid, dungeon.id).filter(n => !tracks || tracks.includes(trackOf(groups, n))));
      const vote = blocked ? '' : leaveVote(cid, audience, () => applyEffects(cid, [{ type: 'dungeon_exit', voted: true }], audience));
      out.results.push(blocked
        ? `${speaker}'s group could not leave ${dungeon.name}: ${blocked}. Write them setting off for the way out and that stopping them — no, but: show what they could do about it. They are still inside: no [[DUNGEON_EXIT]]`
        : `the way out of ${dungeon.name} is clear, and ${vote}. Write ${speaker} calling to leave, nothing more — no one goes anywhere yet: no [[DUNGEON_EXIT]]`);
      say(blocked ? `The way out is barred: ${blocked}.` : `${speaker} wants to leave.`);
    } else if (c.cmd === 'leave') {
      // Out of the town itself, the game's own [[LEAVE]]: before this the classifier had no way out of a town and sent
      // "heading to the peat banks west of the causeway" into the Waystation 19/20 (Morhollow, experiments/town-explore).
      const tracks = await audienceTracks(cid, audience);
      const map = await readWorldMap(cid);
      const town = map && trackTown(map, await groupTrack(cid, tracks));
      const townName = (town && map.locations[town]?.name) ?? 'town';
      const effects: TagEffect[] = [{ type: 'leave', locationName: townName }];
      // The starting town stays shut until the world is built (worldGen.ts): say so rather than walk them out.
      if (!town || await triesToLeaveSealedTown(cid, effects, audience)) {
        out.results.push(`${speaker}'s group could not leave ${townName}: its gates are not open to them yet. Write them turned back at the gate — they are still inside: no [[LEAVE]]`);
        say(`The way out of ${townName} is shut.`);
        continue;
      }
      // The party votes first, as on leaving a dungeon — a Yes walks them out through effects.ts.
      const vote = leaveVote(cid, audience, () => applyEffects(cid, [{ type: 'leave', locationName: townName, voted: true }], audience), { kind: 'town-leave', name: townName });
      out.results.push(`the way out of ${townName} is open, and ${vote}. Write ${speaker} calling to leave, nothing more — no one goes anywhere yet: no [[LEAVE]]`);
      say(`${speaker} wants to leave ${townName}.`);
    } else if (c.cmd === 'travel' && c.into) {
      // Somewhere or someone by name: a known place or home is where they go; a name the game never gave them stops the
      // turn out of character rather than rolling a house for it (Max 2026-11-20).
      const named = await travelTarget(cid, await audienceTracks(cid, audience), c.into);
      if (named && 'ooc' in named) { out.ooc = named.ooc; break; }
      if (named && 'street' in named) {
        const tracks = await audienceTracks(cid, audience);
        out.results.push((await townDirectionsFor(cid, tracks, speaker, named.street)).line);
        say(`${speaker} heads for ${named.street}.`);
        continue;
      }
      if (named) {
        await applyEffects(cid, [{ type: 'travel', locationName: named.go }], audience);
        out.results.push(`moved the party to ${named.go}`);
        say(`${speaker} sets off for ${named.go}.`);
        continue;
      }
      // A building of the town nobody listed: found or rolled on the establishment tables, then travelled into.
      const door = await enter(cid, await audienceTracks(cid, audience), c.into);
      if (!door) { out.results.push(`${speaker} is not in a town — narrate what is plainly there`); continue; }
      await applyEffects(cid, [{ type: 'travel', locationName: door.name }], audience);
      out.results.push(`moved the party into ${door.name}. ${door.line}`);
      say(`${speaker} steps inside.`);
    } else if (c.cmd === 'travel') {
      await applyEffects(cid, [{ type: 'travel', locationName: name(c.to) }], audience);
      out.results.push(`moved the party to ${name(c.to)}`);
      say(`${speaker} sets off for ${name(c.to)}.`);
    } else if (c.cmd === 'directions') {
      // The way there, from the town map — the narrator voices it, never makes it up (townDirections.ts).
      const tracks = await audienceTracks(cid, audience);
      let way = await townDirectionsFor(cid, tracks, speaker, c.to!);
      // A kind of place ("is there a smithy?"): the town's one of that kind, found or rolled, and the real way to it.
      const kind = way.kind && await placeOfKind(cid, tracks, c.to!);
      if (kind) way = await townDirectionsFor(cid, tracks, speaker, kind);
      if (way.light) await applyEffects(cid, [{ type: 'rumor', locationName: way.light }], audience);
      out.results.push(way.kind ? await frontageNote(cid, tracks) ?? `${speaker} asked where to find ${c.to} — answer from what is plainly there` : way.line);
      say(`${speaker} asks the way.`);
    } else if (c.cmd === 'explore') {
      // The buildings around the group's place, rolled on the establishment tables the first time anyone looks.
      out.results.push(await explore(cid, await audienceTracks(cid, audience)));
      say(`${speaker} looks around.`);
    } else if (c.cmd === 'accept') {
      const offer = c.offer!;
      if (offer.startsWith('notice:')) {
        // A posted notice: the poster, their address and the quest come into being (missives.ts takeMissive).
        const poster = name(offer).replace(/^notice by /, '').split(':')[0]!.trim();
        await applyEffects(cid, [{ type: 'missive_take', poster, id: `${offer.slice('notice:'.length)}-notice`, name: `${poster}'s notice` }], audience);
      } else {
        const [quest] = await readQuestsById(cid, [offer]);
        if (quest) await applyEffects(cid, [{ type: 'quest_add', id: quest.id, name: quest.name, description: quest.description }], audience);
      }
      out.results.push(`added ${name(offer)} to the party's quests`);
      say(`${speaker} takes the job on.`);
    } else if (c.cmd === 'talk') {
      // A conversation with someone not in the party: a listed person by their own name, else as the player put it
      // ("the stable hand") — someone from now on, built on the spot if nobody knew them; one the world's notes describe
      // is talked with by the notes' name, with a profile from them (firstMeeting.ts).
      const here = scene.here.find(t => t.kind === 'person' && !t.party && namesPlace(c.to!, t.name))?.name;
      // Someone the world knows, whose home is elsewhere, isn't conjured into the scene by being addressed ("Hilda, I'll
      // find your bell" said at the board brought the notice's poster to the party — autoplay 2026-11-23).
      const away = here ? null : await awayNpc(cid, c.to!, audience, dungeon);
      if (away) { out.results.push(`${speaker} spoke to ${away.name}, who isn't here — ${away.name} is found at ${away.at}; nobody here answers for them`); continue; }
      const who = here ?? await firstMeeting(cid, c.to!.trim(), await audienceTracks(cid, audience), audience);
      await applyEffects(cid, [{ type: 'conversation_enter', npcName: who }], audience);
      scene.talkingWith = who;
      delete scene.nearby;
      // Someone met by a description keeps it as a name unless the DM gives them one (briar-courts 2026-11-26: "the man"
      // all the way through a sale) — the SPEAKING_AS switch renames the record (npcNaming.ts).
      out.results.push(`${speaker} is now talking with ${who} — play ${who}'s answer${isPlaceholder(who) ? `. "${who}" is only what the party called them: give them a name of their own that fits the setting and speak as it from this reply on ([[SPEAKING_AS:their name]]) — they needn't say it aloud yet` : ''}`);
      say(`${who} turns to ${speaker}.`);
    } else if ((c.cmd === 'shop' || c.cmd === 'commission') && me) {
      // The shop overlay opens for the speaker (shops/trade.ts); the DM only plays the shopkeeper — whoever they're
      // talking with, else the one behind the counter. Outside a shop, the one talked with may sell from their own pack.
      const talkingTo = !scene.nearby && scene.talkingWith;
      const keeper = talkingTo || 'the shopkeeper';
      const line = await startShopping(cid, me, keeper, c.cmd === 'commission' ? 'commission' : undefined, !!talkingTo);
      out.results.push(line ?? (talkingTo && !scene.shop ? `${keeper} keeps no wares to sell — play their answer to ${speaker} as usual (food, drink, a room or a service they offer is still theirs to give)` : `${speaker} asks to trade, but this is no shop — narrate the answer`));
      if (line) say(`${keeper[0]!.toUpperCase()}${keeper.slice(1)} shows ${speaker} what's for sale.`);
    } else if (c.cmd === 'recruit' && scene.talkingWith) {
      // Asking the one they're talking with to join — the game sums the DC (recruit.ts), never the model. One just
      // standing there (no talk open) is talked with from now on.
      if (scene.nearby) await applyEffects(cid, [{ type: 'conversation_enter', npcName: scene.talkingWith }], audience);
      const chat = (await readChatContext(cid, audience)).slice(-8).map(m => `${m.senderName}: ${stripDmTags(m.text)}`).join('\n');
      const r = await attemptRecruit(cid, speaker, scene.talkingWith, c.approach as Approach, chat, structurer, dungeon);
      out.checkRequests.push(...r.checkRequests);
      out.results.push(...r.results);
      say(r.fallback);
    }
  }
  return out;
}
