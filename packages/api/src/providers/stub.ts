import type { StoryProviderAdapter } from './index.ts';
import type { ChatMessage } from './claude.ts';

// LLM_STUB=1 — a deterministic stand-in for every AI feature, so the game (and its integration
// selfchecks) run with no API keys and no model calls. It never tries to write good prose; each
// reply exposes what the caller fed it, so routing/context bugs are visible in the output itself.
export const LLM_STUB = process.env.LLM_STUB === '1';

// Player lines reach the model as <player name="...">...</player> (buildChatMessages).
const SPEAKER_RE = /<player name="([^"]+)">/g;

/** DM turn: names every speaker in the context it was given (per-track DM context is checkable),
 * notes whether the "Elsewhere" block reached it, and starts a fight when the last line says "attack!". */
function stubChat(system: string, messages: ChatMessage[]): string {
  const userText = messages.filter(m => m.role === 'user').map(m => m.content).join('\n');
  const heard = [...new Set([...userText.matchAll(SPEAKER_RE)].map(m => m[1]!))];
  const last = messages.at(-1)?.content.split('\n').at(-1) ?? '';
  const elsewhere = system.includes('Elsewhere — the party is split') ? ' elsewhere:yes' : '';
  // Reports the other groups' transcripts it was handed (the world connector), so a test can prove
  // this narrator can see what the other branches did: "others:red=3,green=0".
  const json = system.split('\n').find(l => l.trim().startsWith('{"'));
  let others = '';
  try {
    const parsed = json ? (JSON.parse(json) as Record<string, string[]>) : undefined;
    if (parsed) others = ` others:${Object.entries(parsed).map(([t, lines]) => `${t}=${lines.length}`).join(',') || '-'}`;
  } catch { others = ' others:unparsable'; }
  const combat = /attack!/i.test(last) ? ' [[COMBAT_INIT:Stub Goblin]]' : '';
  return `[stub DM] heard:${heard.join(',') || '-'}${elsewhere}${others}${combat}`;
}

/** One-shot prompts: answered by shape. Side assignment groups creatures by the first word of their
 * name ("Thief …" vs "Watch …" → rival sides; two "Goblin"s → one side). Anything else that wants
 * JSON gets `null`, which every JSON caller already treats as "no answer" and falls back from. */
function stubComplete(prompt: string): string {
  if (prompt.includes('"assignments"')) {
    const joining = prompt.split('Creatures joining now:')[1]?.split('\n\n')[0] ?? '';
    const assignments = [...joining.matchAll(/^- ([^:]+): (\S+)/gm)].map(m => ({ id: m[1]!.trim(), side: m[2]!.trim() }));
    return JSON.stringify({ assignments });
  }
  if (prompt.includes('summarising what one group')) return '[stub summary]';
  if (prompt.includes('Write the notices pinned to it now')) return JSON.stringify({ missives: [
    { title: 'Help wanted', body: 'A thief stole my family heirloom.', poster: 'Jane Bloggs', address: '1 Copperdale Court Road', reward: '10sp' },
    { title: '', body: 'Rats. Big ones.', poster: 'Old Tam', address: 'The Smithy', reward: 'a favour' },
  ] });
  if (prompt.includes('notice pinned to the missive board')) return JSON.stringify({
    npc: { role: 'poster', race: 'human', occupation: 'clerk', personality: 'nervous', motivation: 'get it back', secret: 'stub secret',
      truth: 'stub truth', knows: ['stub clue'], lies: 'none' },
    address: { description: 'A narrow house.', kind: 'residence' },
  });
  if (prompt.includes('D&D 5e item formatter')) {
    const names = [...(prompt.split('Items to structure:')[1] ?? '').matchAll(/^- (.+)$/gm)].map(m => m[1]!.trim());
    return JSON.stringify({ items: names.map(name => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), type: 'item', name, description: '', quantity: 1 })) });
  }
  if (prompt.includes("keep a non-player character's memory")) return JSON.stringify({ summary: prompt.includes('Memory of this same conversation so far') ? '[stub memory, extended]' : '[stub memory]' });
  if (prompt.includes('Write the scenario synopsis')) return JSON.stringify({ synopsis: '[stub synopsis] You reach the gate as the sun sets.', startingTime: '19:00' });
  // Finish Him's judge (combat/finishHim.ts): a question asks, "crying" misses, "barely" is a weak hit, the rest strong (kill words are the engine's own check).
  if (prompt.includes("You judge one player's reply in the climactic finale")) {
    const said = (prompt.match(/replies: "([\s\S]*?)"\n/)?.[1] ?? '').toLowerCase();
    const yes = /crying|nothing/.test(said) ? 1 : /barely/.test(said) ? 5 : 8;
    const answers = 'y'.repeat(yes) + 'n'.repeat(10 - yes);
    return JSON.stringify({ question: said.trim().endsWith('?'), playsAlong: answers, facesDanger: answers, grounded: answers, addsToStory: answers, style: answers, reason: '[stub judge]' });
  }
  if (/JSON/.test(prompt)) return 'null';
  return '[stub]';
}

export const stubAdapter: StoryProviderAdapter = {
  complete: async prompt => stubComplete(prompt),
  stream: async (prompt, onToken) => { const out = stubComplete(prompt); onToken(out); return out; },
  // Structured one-shots (side assignment) arrive as chat with a schema; answered by shape like complete().
  chat: async (system, messages) => system.includes('"assignments"')
    ? stubComplete(`${system}\n${messages.map(m => m.content).join('\n')}`)
    : stubChat(system, messages),
  validateKey: async () => true,
};
