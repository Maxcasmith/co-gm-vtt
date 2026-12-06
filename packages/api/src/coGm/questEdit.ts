import { randomUUID } from 'node:crypto';
import { COIN_VALUE_CP, type CurrencyDenomination, type GmQuestline, type Quest, type QuestGoal, type Questline } from 'shared';
import { deleteQuest, deleteQuestline, readQuestline, readQuestlines, readQuestsById, upsertQuestlines, upsertQuests } from '../storage.ts';
import { applyEffects } from '../effects.ts';
import { emitQuests } from '../quests/questLog.ts';
import { handIn } from '../quests/progress.ts';
import { GmRefusal } from './refusal.ts';

// The GM's quest editor (docs/CO-GM.md, Quests): questlines and their quests written by hand, in the stores the VDM
// writes, so a tagged-in VDM carries them on as its own. A new quest is Undiscovered — players see nothing — until the
// GM sets it Open; Resolve hands the questline in through the VDM's own hand-in, which pays its coin once.

const MAX_NAME = 80;
const MAX_TEXT = 2000;
const MAX_GOAL = 300;
const MAX_GOALS = 10;
const MAX_QUESTS = 12;
const MAX_COIN = 1_000_000;
const QUEST_STATUSES: Quest['status'][] = ['undiscovered', 'open', 'resolved', 'failed'];
/** A questline's status as the GM may set it; resolved only through Resolve (it pays). */
const LINE_STATUSES: Questline['status'][] = ['dormant', 'active', 'complete', 'lost'];
const GOAL_STATUSES: QuestGoal['status'][] = ['open', 'met', 'blocked'];
const today = () => new Date().toISOString().slice(0, 10);

const text = (v: unknown, max: number, what: string, need = true): string => {
  if (v === undefined && !need) return '';
  if (typeof v !== 'string' || v.length > max || (need && !v.trim())) throw new GmRefusal(`${what} needs up to ${max} characters`);
  return v.trim();
};
const slugOrNone = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function goalsOf(raw: unknown, where: string): QuestGoal[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_GOALS) throw new GmRefusal(`${where}: up to ${MAX_GOALS} goals`);
  return raw.map((g: Partial<QuestGoal>) => {
    if (!GOAL_STATUSES.includes(g?.status ?? 'open')) throw new GmRefusal(`${where}: a goal is open, met or blocked`);
    const task = text(g?.task, MAX_GOAL, `${where}: a goal's task`, false);
    const { task: _t, ...rest } = g ?? {};
    return { ...rest, id: typeof g?.id === 'string' && g.id ? g.id : randomUUID(), text: text(g?.text, MAX_GOAL, `${where}: each goal`), status: g?.status ?? 'open', ...(task ? { task } : {}) };
  });
}

function rewardOf(raw: unknown, had: Questline['reward']): Questline['reward'] {
  if (raw === undefined || raw === null) return undefined;
  const r = raw as NonNullable<Questline['reward']>;
  const words = text(r.text ?? '', 200, 'The reward', false);
  const coin = r.coin;
  if (coin !== undefined && (!(coin.denom in COIN_VALUE_CP) || !Number.isInteger(coin.amount) || coin.amount < 0 || coin.amount > MAX_COIN)) {
    throw new GmRefusal(`The reward's coin is a whole number from 0 to ${MAX_COIN.toLocaleString()}`);
  }
  if (!words && !coin?.amount) return undefined;
  // What was already paid or advanced stays as the hand-in left it.
  const { coin: _c, ...kept } = had ?? {};
  return { ...kept, text: words, ...(coin?.amount ? { coin: { denom: coin.denom as CurrencyDenomination, amount: coin.amount } } : {}) };
}

/** Every questline the GM can edit — dungeon strands live in their dungeon — each with its quests in order. */
export async function listGmQuestlines(cid: string): Promise<GmQuestline[]> {
  const lines = (await readQuestlines(cid)).filter(l => l.source !== 'dungeon');
  return Promise.all(lines.map(async line => {
    const quests = await readQuestsById(cid, line.questIds);
    return { line, quests: line.questIds.map(id => quests.find(q => q.id === id)).filter((q): q is Quest => !!q) };
  }));
}

/**
 * Saves a questline and its quests as the GM wrote them. What the editor doesn't show (a plot hook's outline, its pay
 * cap, a quest's log and plan) stays as stored. A quest gone from the list is deleted if players never saw it, refused
 * otherwise. A quest set Open for the first time reaches every player's log with the new-quest toast.
 */
export async function saveGmQuestline(cid: string, raw: unknown): Promise<GmQuestline> {
  const ask = raw as { line?: Partial<Questline>; quests?: Partial<Quest>[] } | undefined;
  if (!ask?.line || !Array.isArray(ask.quests)) throw new GmRefusal('Nothing to save');
  if (!ask.quests.length || ask.quests.length > MAX_QUESTS) throw new GmRefusal(`A questline holds 1 to ${MAX_QUESTS} quests`);
  const id = typeof ask.line.id === 'string' && ask.line.id ? ask.line.id : `ql-${randomUUID()}`;
  const had = await readQuestline(cid, id);
  if (had?.source === 'dungeon') throw new GmRefusal("A dungeon's questline is its dungeon's");
  const status = ask.line.status ?? had?.status ?? 'dormant';
  if (status === 'resolved' ? had?.status !== 'resolved' : !LINE_STATUSES.includes(status)) throw new GmRefusal('Resolve a questline with Resolve, which pays it');
  const resolver = ask.line.resolver;
  if (resolver !== undefined && resolver !== null && (!['npc', 'place'].includes(resolver.kind) || !slugOrNone(resolver.id))) throw new GmRefusal('Hand it in to a person or a place');

  const before = new Map((await readQuestsById(cid, had?.questIds ?? [])).map(q => [q.id, q]));
  const quests: Quest[] = ask.quests.map((q, i) => {
    const where = `Quest ${i + 1}`;
    const qid = typeof q.id === 'string' && q.id ? q.id : randomUUID();
    const old = before.get(qid);
    const st = q.status ?? old?.status ?? 'undiscovered';
    if (!QUEST_STATUSES.includes(st)) throw new GmRefusal(`${where}: undiscovered, open, resolved or failed`);
    const npc = slugOrNone(q.relatedNpc), place = slugOrNone(q.relatedLocation);
    const { relatedNpc: _n, relatedLocation: _l, ...rest } = old ?? ({} as Partial<Quest>);
    return {
      log: [], addedAt: today(), ...rest,
      id: qid, questlineId: id, status: st,
      name: text(q.name, MAX_NAME, `${where}'s name`), description: text(q.description ?? '', MAX_TEXT, `${where}'s description`, false),
      goals: goalsOf(q.goals, where),
      ...(npc ? { relatedNpc: npc } : {}), ...(place ? { relatedLocation: place } : {}),
    } as Quest;
  });
  if (new Set(quests.map(q => q.id)).size !== quests.length) throw new GmRefusal('A quest is listed twice');
  const gone = [...before.values()].filter(q => !quests.some(x => x.id === q.id));
  if (gone.some(q => q.status !== 'undiscovered')) throw new GmRefusal("A quest the players have seen can't be taken out — mark it failed instead");

  const seen = quests.some(q => q.status !== 'undiscovered');
  const reward = rewardOf(ask.line.reward, had?.reward);
  const line: Questline = {
    source: 'generated', ...had,
    id, name: text(ask.line.name, MAX_NAME, "The questline's name"), goals: goalsOf(ask.line.goals, 'The questline'),
    questIds: quests.map(q => q.id),
    // Taken once any of its quests is: a dormant questline with a quest out in the open is active.
    status: status === 'dormant' && seen ? 'active' : status,
  };
  if (reward) line.reward = reward; else delete line.reward;
  if (resolver) line.resolver = { kind: resolver.kind, id: slugOrNone(resolver.id)! }; else delete line.resolver;

  await upsertQuestlines(cid, [line]);
  await upsertQuests(cid, quests);
  for (const q of gone) await deleteQuest(cid, q.id);
  const fresh = quests.filter(q => q.status !== 'undiscovered' && (before.get(q.id)?.status ?? 'undiscovered') === 'undiscovered');
  if (seen || gone.length || [...before.values()].some(q => q.status !== 'undiscovered')) await emitQuests(cid, fresh.map(q => ({ id: q.id, name: q.name })));
  return { line, quests };
}

/** Deletes a questline players never saw — every quest still Undiscovered. */
export async function deleteGmQuestline(cid: string, id: string): Promise<void> {
  const line = await readQuestline(cid, id);
  if (!line) throw new GmRefusal('No such questline');
  const quests = await readQuestsById(cid, line.questIds);
  if (quests.some(q => q.status !== 'undiscovered')) throw new GmRefusal("The players have seen it — mark it lost instead");
  for (const q of quests) await deleteQuest(cid, q.id);
  await deleteQuestline(cid, id);
}

/** Hands a questline in, through the VDM's own hand-in: its coin split among the party, its giver's warmth and notes.
 * Never twice. */
export async function resolveGmQuestline(cid: string, id: string): Promise<GmQuestline> {
  const line = await readQuestline(cid, id);
  if (!line || line.source === 'dungeon') throw new GmRefusal('No such questline');
  if (line.status === 'resolved') throw new GmRefusal("It's already handed in");
  const payouts = await handIn(cid, line, null);
  if (payouts.length) await applyEffects(cid, payouts, 'all');
  await emitQuests(cid);
  const now = (await readQuestline(cid, id))!;
  const quests = await readQuestsById(cid, now.questIds);
  return { line: now, quests: now.questIds.map(q => quests.find(x => x.id === q)).filter((q): q is Quest => !!q) };
}
