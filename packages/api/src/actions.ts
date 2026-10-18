// Two-pass DM, the engine's half: runs the classifier's commands (session-processor/actionClassifier.ts) through
// the paths the game already has, by id, and says in plain words what it did — the DM narrates from that
// ("Game results", prompts.ts). Everything else in the turn is still the DM's, as tags.
import type { ChatPayload, CheckRequest, Dungeon } from 'shared';
import { stripDmTags } from 'shared';
import { getFeatureProvider, getFeatureProviderOr, type StoryProviderAdapter } from './providers/index.ts';
import { buildClassifierScene, classifyAction, recentChat, type ActionCommand, type ClassifierScene } from './session-processor/actionClassifier.ts';
import type { TagEffect } from './tag-processor.ts';
import { coinPickup, structureItems } from './tag-processor.ts';
import { applyEffects } from './effects.ts';
import { getConfig, listCharacters, readQuestsById, saveDungeon } from './storage.ts';
import { resolvePlayerItemUse } from './socketHandlers/inventory.ts';
import { recordFact } from './dungeon/facts.ts';
import { stampKeys } from './dungeon/runtime.ts';
import { dropObstacleCheck, forcesWith, holdObstacleCheck } from './dungeon/obstacle.ts';
import { offerHelp } from './help.ts';
import { attemptRecruit } from './recruit.ts';
import type { Approach } from './combat/parley.ts';
import { NON_PLAYER_SENDERS, readChatContext, type ChatAudience } from './partyGroups.ts';

/** The game's half of a two-pass turn: who acted, what they did, what came of it. */
export interface TwoPassTurn { speaker: string; scene: ClassifierScene; commands: ActionCommand[]; outcome: ActionOutcome }

/** The player lines since the DM last spoke, when they are one player's — several players or a roll result in
 * the turn leave it to the DM, as before. */
export function playerTurn(log: ChatPayload[]): { speaker: string; said: string; before: ChatPayload[] } | null {
  const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
  let i = log.length;
  while (i > 0 && !isDm(log[i - 1]!)) i--;
  const turn = log.slice(i);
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
  const scene = await buildClassifierScene(cid, turn.speaker, audience, dungeon);
  const { act, commands, note, question } = await classifyAction(getFeatureProviderOr(config, 'actionClassifier', dm), scene, recentChat(turn.before), turn.said);
  console.log(`[two-pass] ${turn.speaker}: "${turn.said.slice(0, 80)}" → ${act ? JSON.stringify(commands) : note ? `other (${note.slice(0, 40)}…)` : 'other'}`);
  if (note) return { speaker: turn.speaker, note, ...(question ? { question } : {}) };
  if (!act) return null;
  const outcome = await runActions(cid, audience, scene, commands, getFeatureProviderOr(config, 'tagEffectProcessing', dm), dungeon);
  return { speaker: turn.speaker, scene, commands, outcome };
}

/** The narration's tags for what the game already did — the speaker's own action, by kind — are ignored;
 * everything else (an NPC's reply, the DM's own decisions) applies. */
export function dropRepeats(turn: TwoPassTurn, effects: TagEffect[], checkRequests: CheckRequest[]): { effects: TagEffect[]; checkRequests: CheckRequest[] } {
  const me = turn.speaker.trim().toLowerCase(), is = (name: string) => name.trim().toLowerCase() === me;
  const did = new Set(turn.commands.map(c => c.cmd));
  const given = turn.commands.filter(c => c.cmd === 'give').map(c => (turn.scene.carries[c.item!] ?? '').replace(/ ×\d+$/, '').toLowerCase());
  const repeats = (e: TagEffect): boolean =>
    ((did.has('take') || did.has('grab')) && (e.type === 'inventory_add' || e.type === 'currency_add') && is(e.player))
    || (did.has('give') && ((e.type === 'item_remove' && is(e.holder)) || (e.type === 'inventory_add' && e.items.some(i => given.includes(i.name.toLowerCase())))))
    || (did.has('use') && ((e.type === 'item_used' && is(e.characterName)) || (e.type === 'spell_cast' && is(e.player))))
    || (did.has('travel') && (e.type === 'travel' || e.type === 'leave' || e.type === 'dungeon_gen'))
    || (did.has('accept') && (e.type === 'quest_add' || e.type === 'missive_take'));
  return {
    effects: effects.filter(e => !repeats(e)),
    checkRequests: did.has('check') || did.has('recruit') || did.has('help') ? checkRequests.filter(r => !is(r.player)) : checkRequests,
  };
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

  for (const c of commands) {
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
    } else if (c.cmd === 'open') {
      out.results.push(`opened ${name(c.target)}`);
      say(`${speaker} opens ${name(c.target)}.`);
    } else if (c.cmd === 'take') {
      // A dungeon loot's contents: coins to the purse, the rest built into items as a pickup is; then it's empty.
      const loot = dungeon?.entities.find(e => e.id === c.from && e.type === 'loot');
      const contents = loot?.contents ?? [];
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
      for (const e of effects) if (e.type === 'inventory_add') stampKeys(dungeon!, e.items, loot);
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
      await resolvePlayerItemUse(cid, { characterId: me.id, characterName: me.name, itemId: c.item! });
      out.results.push(`used ${name(c.item)} for ${speaker}`);
      say(`${speaker} uses ${name(c.item)}.`);
    } else if (c.cmd === 'travel') {
      await applyEffects(cid, [{ type: 'travel', locationName: name(c.to) }], audience);
      out.results.push(`moved the party to ${name(c.to)}`);
      say(`${speaker} sets off for ${name(c.to)}.`);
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
    } else if (c.cmd === 'recruit' && scene.talkingWith) {
      // Asking the one they're talking with to join — the game sums the DC (recruit.ts), never the model.
      const chat = (await readChatContext(cid, audience)).slice(-8).map(m => `${m.senderName}: ${stripDmTags(m.text)}`).join('\n');
      const r = await attemptRecruit(cid, speaker, scene.talkingWith, c.approach as Approach, chat, structurer, dungeon);
      out.checkRequests.push(...r.checkRequests);
      out.results.push(...r.results);
      say(r.fallback);
    }
  }
  return out;
}
