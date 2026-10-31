// Wand respect (Max, 2026-10-31): a held cored wand watches what its holder does. After each of their turns — a typed
// action out of a fight (session.ts, alongside the action classifier), or a combat turn when it ends (combat:turn:end)
// — one small forced-schema call checks the turn against the core's five respects and five rejects (shared
// wandCores.ts). Respect moves by (respects matched) - (rejects matched). The judge must quote the line that shows each
// match, and a quote that isn't in the lines doesn't count: the picky part is the engine's, not only the prompt's.
import { WAND_CORES, clampRespect, heldWand, wandName, wandRespect, wandTierStep, type ChatPayload, type Character, type WandCore } from 'shared';
import { getFeatureProvider, getFeatureProviderOr, type ChatMessage, type StoryProviderAdapter } from '@/providers/index.ts';
import { getConfig, getCharacter, listCharacters, updateCharacter } from '@/storage.ts';
import { withUsageTags } from '@/usage.ts';
import { io, playerSocketIds } from '@/state.ts';
import { logDebug, logError } from '@/logger.ts';

const SYSTEM = `You watch one character for a spirit bound in their wand. You get the lines from the character's latest turn and ten numbered statements about what the character did.

Pick a statement only when the lines show the character themselves deliberately doing exactly that, this turn. Be strict:
- Greetings, small talk, questions, jokes about it, and plans or intentions not carried out yet are not matches.
- What other creatures do, or what happens to the character, is not the character's act.
- Routine actions (walking, looking around, an ordinary attack) match only a statement that names them exactly.
- When unsure, leave it out. Most turns match nothing.

For each match: first copy a short exact quote, word for word from the lines, that shows the act itself (making a promise is not keeping or breaking it). Then say in a few words what the character does in that quote. Then give the number of the one statement that act is, word for word; a near fit is not a match. One quote backs one statement.`;

const SCHEMA = {
  type: 'object',
  properties: { matches: { type: 'array', items: { type: 'object', properties: { quote: { type: 'string' }, act: { type: 'string' }, statement: { type: 'integer' } }, required: ['quote', 'act', 'statement'], additionalProperties: false } } },
  required: ['matches'], additionalProperties: false,
};

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * (respects matched) - (rejects matched): statements 1-5 are respects, 6-10 rejects. A match counts only if its quote is
 * in the lines; a statement counts once, and so does a quote — one act read as three respects is still one.
 */
export function respectDelta(matches: { statement: unknown; quote: unknown }[], lines: string[]): number {
  const text = ` ${norm(lines.join(' '))} `;
  const hits = new Set<number>();
  const quotes: string[] = [];
  for (const m of matches) {
    const n = m.statement, quote = typeof m.quote === 'string' ? norm(m.quote) : '';
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 10 || quote.length < 3 || !text.includes(` ${quote} `)) continue;
    if (quotes.some(q => q.includes(quote) || quote.includes(q))) continue;
    quotes.push(quote);
    hits.add(n);
  }
  return [...hits].reduce((d, n) => d + (n <= 5 ? 1 : -1), 0);
}

/** How the turn's `lines` move the wand's respect — null when the call fails (nothing moves). */
export async function judgeWand(provider: StoryProviderAdapter, cid: string, core: WandCore, holder: string, lines: string[], context: string[]): Promise<number | null> {
  const statements = [...core.respects, ...core.rejects].map((s, i) => `${i + 1}. ${holder} ${s}.`).join('\n');
  const user = [
    context.length ? `Earlier, for context only (not this turn):\n${context.join('\n')}` : '',
    `${holder}'s turn:\n${lines.join('\n')}`,
    `Statements:\n${statements}`,
  ].filter(Boolean).join('\n\n');
  const messages: ChatMessage[] = [{ role: 'user', content: user }];
  try {
    const raw = await withUsageTags({ campaign: cid, kind: 'wand-judge' }, () => provider.chat(SYSTEM, messages, { name: 'wand_judge', schema: SCHEMA }));
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { matches?: unknown };
    return Array.isArray(parsed.matches) ? respectDelta(parsed.matches, lines) : 0;
  } catch (err) {
    logError('wandJudge:judgeWand', err);
    return null;
  }
}

/** Moves the wand's respect by `delta`: saved on the wand, renamed when its tier changes, and its holder told privately. */
export async function applyRespect(cid: string, charId: string, wandId: string, delta: number): Promise<void> {
  if (!delta) return;
  let before = 0, after = 0, core: WandCore | undefined;
  const updated = await updateCharacter(cid, charId, c => ({
    ...c,
    inventory: (c.inventory ?? []).map(i => {
      if (i.id !== wandId || !i.wandCore) return i;
      core = WAND_CORES[i.wandCore];
      before = wandRespect(i);
      after = clampRespect(before + delta);
      return { ...i, respect: after, name: wandName(i.wandCore, after) };
    }),
  }));
  if (!updated || !core) return;
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:inventory:set', { characterId: charId, inventory: updated.inventory ?? [] });
  const [was, now] = [wandTierStep(before), wandTierStep(after)];
  logDebug(`[wand] ${updated.name}'s ${core.name}: ${before} ${delta > 0 ? '+' : ''}${delta} → ${after}`);
  if (was === now || !sid) return;
  const text = now === null ? `Your ${core.name} wand goes cold. It won't cast for you until you win back its respect.`
    : was === null ? `Your ${core.name} wand stirs again — it will cast for you.`
    : now > was ? `Your ${core.name} wand hums. It respects you more.` : `Your ${core.name} wand grows sullen. It respects you less.`;
  io.to(sid).emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
}

/** Last chat timestamp already judged, per character — a turn's lines are judged once. */
const judgedUpTo = new Map<string, number>();

/**
 * Judges the turn of `holderName` (a character's name) if they hold a cored wand, then moves its respect. Of `log`, the
 * lines since their last judged turn are the turn: their own, and game lines naming them. Callers don't await it — it
 * never holds up the turn.
 */
export async function judgeWandTurn(cid: string, holderName: string, log: ChatPayload[]): Promise<void> {
  const char = (await listCharacters(cid)).find(c => c.name.trim().toLowerCase() === holderName.trim().toLowerCase());
  if (char) await judgeCharacterTurn(cid, char, log);
}

export async function judgeCharacterTurn(cid: string, char: Character, log: ChatPayload[]): Promise<void> {
  const held = heldWand(char);
  // ponytail: never judged since the server started — only the last few minutes count, not the whole log.
  const since = judgedUpTo.get(char.id) ?? Date.now() - 3 * 60_000;
  const fresh = log.filter(m => m.timestamp > since);
  const last = log.at(-1)?.timestamp;
  if (last) judgedUpTo.set(char.id, last);
  if (!held) return;
  const mine = (m: ChatPayload) => m.senderName === char.name || (m.senderName === 'System' && m.text.includes(char.name));
  const lines = fresh.filter(mine).slice(-12).map(m => `${m.senderName === 'System' ? '(game)' : `${m.senderName}:`} ${m.text}`);
  if (!lines.length) return;
  const context = log.filter(m => m.timestamp <= since).slice(-4).map(m => `${m.senderName}: ${m.text}`);
  const config = await getConfig();
  const provider = getFeatureProviderOr(config, 'wandJudge', getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse')));
  const delta = await judgeWand(provider, cid, held.core, char.name, lines, context);
  // Still holding the same wand once the judge answers — a swap mid-call doesn't move the new one.
  const now = await getCharacter(cid, char.id);
  if (delta && now && heldWand(now)?.item.id === held.item.id) await applyRespect(cid, char.id, held.item.id, delta);
}
