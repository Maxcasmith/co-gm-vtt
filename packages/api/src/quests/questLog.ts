// The quest log as players get it (`quest:update`): their quests and the questlines those belong to — a questline's
// name and state, never its goals (docs/QUESTLINES.md). Every place that changes quests sends it through here, read
// fresh, so no caller's half-updated list can reach the table. Kept apart from quests/effects.ts so the dungeon code
// can send it without pulling in the quest tags.
import type { Quest, QuestLogUpdate } from 'shared';
import { dungeonQuestlineId } from 'shared';
import { readEntity, readManifest, readQuestlinesById, readQuests, VISIBLE_QUEST_STATUSES } from '@/storage.ts';
import { io, campaignRoom, dungeonsIn } from '@/state.ts';

/** A quest as players may see it: behind a cover notice, the notice and no goals — a normal-looking quest — until its
 * giver says the real job (QUEST_REVEAL). `posted` never leaves the server. */
export function playerQuest(q: Quest): Quest {
  const { posted, ...rest } = q;
  return posted ? { ...rest, description: posted, goals: [] } : rest;
}

/** `newQuests`: quests this update brought in — the client toasts them. */
export async function questLogUpdate(cid: string, newQuests?: QuestLogUpdate['newQuests']): Promise<QuestLogUpdate> {
  const [quests, manifest] = await Promise.all([readQuests(cid, VISIBLE_QUEST_STATUSES), readManifest(cid)]);
  const questlines = await Promise.all((await readQuestlinesById(cid, quests.map(q => q.questlineId))).map(async ({ id, name, status, resolver, reward }) => {
    // A complete questline tells the party who to go back to: its resolver's name, from their notes.
    const returnTo = status === 'complete' && resolver
      ? (await readEntity(cid, resolver.kind === 'npc' ? 'npc' : 'location', resolver.id, ['profile']))?.match(/^#\s*(.+)$/m)?.[1]?.trim() ?? resolver.id.replace(/-/g, ' ')
      : undefined;
    return { id, name, status, ...(returnTo ? { returnTo } : {}), ...(reward?.text?.trim() ? { reward: reward.text.trim() } : {}) };
  }));
  // A dungeon's strands live in its dungeon (DungeonQuestline) — named in the log the same way.
  const strands = dungeonsIn(cid).flatMap(d => (d.questlines ?? []).map(l => ({ id: dungeonQuestlineId(d.id, l.id), name: l.name, status: l.status })))
    .filter(l => quests.some(q => q.questlineId === l.id));
  return { quests: quests.map(playerQuest), questlines: [...questlines, ...strands], act: manifest?.act ?? 1, ...(newQuests?.length ? { newQuests } : {}) };
}

/** Sends the quest log to everyone in the campaign. */
export async function emitQuests(cid: string, newQuests?: QuestLogUpdate['newQuests']): Promise<void> {
  io.to(campaignRoom(cid)).emit('quest:update', await questLogUpdate(cid, newQuests));
}
