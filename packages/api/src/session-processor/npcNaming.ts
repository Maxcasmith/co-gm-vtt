// Someone talked to before anyone knew their name ("the shopkeeper", "a guard") becomes the person the narration names,
// the moment it names them — one NPC, one memory, never "The Painted Boot shopkeeper" beside "Marda" (Max, 2026-11-04).
// A fallback since first contact builds the NPC (firstMeeting.ts, Max 2026-11-27), giving a described stranger a name
// of their own before they answer: this only catches a placeholder that reached a talk some other way.
import path from 'path';
import type { GroupColor } from 'shared';
import type { TagEffect } from '@/tag-processor.ts';
import { getTextStore } from '@/storage/index.ts';
import { CAMPAIGNS_DIR, readEntity, readManifest } from '@/storage.ts';
import { sceneFor, updateScene } from '@/partyGroups.ts';
import { emitConversation } from '@/conversationEvent.ts';
import { toSlug } from '@/combat/dice.ts';

/** A description, not a name: what the party called someone before they gave one. */
export const isPlaceholder = (name: string) => /^(the|a|an)\s/i.test(name.trim());

/** Parts appended when both records have them; any other part the named one already has is kept as it is. */
const APPENDED = new Set(['notes.md', 'interactions.md']);

/** The placeholder's files moved onto the named NPC. The profile's heading takes the new name. */
async function moveNpc(cid: string, from: string, to: string, toName: string): Promise<void> {
  const store = getTextStore();
  const dir = (slug: string) => path.join(CAMPAIGNS_DIR, cid, 'entities', 'npc', slug);
  for (const file of await store.list(dir(from))) {
    const text = await store.get(path.join(dir(from), file));
    if (text === null) continue;
    const target = path.join(dir(to), file);
    const there = await store.get(target);
    const moved = file === 'profile.md' ? text.replace(/^# .*$/m, `# ${toName}`) : text;
    if (there === null) await store.put(target, moved);
    else if (APPENDED.has(file)) await store.put(target, `${there.trimEnd()}\n${moved.replace(/^## .*\n/, '').trimEnd()}\n`);
  }
  await store.deletePrefix(dir(from));
}

/**
 * When the group is talking with a placeholder and this reply names them — speaks as a new name, or (failing that)
 * writes the first notes about someone nobody knew — the placeholder's record becomes theirs, the talk follows, and the
 * reply's tags aimed at the placeholder are pointed at the new name. Returns the new name, or undefined.
 * ponytail: the NPC_BUILD fallback can't tell the speaker from someone they mention in that same first reply; it only
 * takes a name with no record yet, which keeps a known third party safe. A tag naming the speaker outright is the upgrade.
 */
export async function namePlaceholder(cid: string, tracks: GroupColor[] | null, speakingAs: string | undefined, effects: TagEffect[]): Promise<string | undefined> {
  const manifest = await readManifest(cid);
  const current = manifest && (await sceneFor(cid, manifest, tracks)).conversation?.npc;
  if (!current || !isPlaceholder(current)) return undefined;
  const same = (a: string, b: string) => toSlug(a) === toSlug(b);
  const spoke = speakingAs && !same(speakingAs, current) && !isPlaceholder(speakingAs) ? speakingAs : undefined;
  let name = spoke;
  if (!name) {
    for (const e of effects) {
      if (e.type !== 'npc_build' || same(e.npcName, current) || isPlaceholder(e.npcName)) continue;
      if (!(await readEntity(cid, 'npc', toSlug(e.npcName)))) { name = e.npcName; break; }
    }
  }
  if (!name) return undefined;

  const from = toSlug(current), to = toSlug(name);
  await moveNpc(cid, from, to, name);
  await updateScene(cid, tracks, scene => {
    if (scene.conversation) scene.conversation.npc = name;
    scene.npcs = [...new Set(scene.npcs.map(s => s === from ? to : s))];
  });
  // Tags in this same reply that still call them by the placeholder ("ITEM_REMOVE:the halfling smith|…").
  for (const e of effects) {
    // Every TagEffect is a flat object of strings and numbers; only a whole-field match on the old name is rewritten.
    const fields = e as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(fields)) if (typeof v === 'string' && same(v, current)) fields[k] = name;
  }
  emitConversation(cid, tracks, name);
  console.log(`[talk] ${current} is ${name}`);
  return name;
}
