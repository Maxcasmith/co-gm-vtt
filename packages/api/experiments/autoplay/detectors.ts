// Session-audit detectors (docs/AUTOPLAY-PLAN.md, phase 1): pure functions over one session's chat log, the day log's
// lines in its window and the campaign's entities. No model calls. Each returns findings; none decides anything for
// the game. Heuristic ones are severity "risk" — a lead to read, not a verdict.
import type { ChatPayload } from 'shared';
import type { Finding } from './findings.ts';

export interface AuditNpc { slug: string; name: string }
export interface AuditLocation { slug: string; name: string; hasBoard: boolean }
export interface AuditQuest { id: string; name: string; description: string; status: string }

export interface AuditContext {
  cid: string;
  /** What signatures are keyed on: the campaign, or for a bot run the adventure it copied, so the ledger knows a
   * finding from the last run of the same adventure. */
  key: string;
  chat: ChatPayload[];
  /** Day-log lines whose time falls in the session's window, in order, each with its epoch ms. */
  log: { at: number; line: string }[];
  npcs: AuditNpc[];
  locations: AuditLocation[];
  quests: AuditQuest[];
  /** Effect types the tag processor can emit (read off tag-processor.ts). */
  effectTypes: Set<string>;
  /** In-game seconds at the session's end (manifest.json worldTimeSecs). */
  worldEndSecs?: number;
}

export type Detector = (ctx: AuditContext) => Finding[];

const DM = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
const OOC = (text: string) => /^\s*\(\s*(out of character|ooc)\b/i.test(text);
const TAG_RE = /\[\[([A-Z_]+)(?::([^\]]*))?\]\]/g;
/** Tags that steer the reply rather than produce an effect line. */
const NOT_EFFECTS = new Set(['SPEAKING_AS', 'REQUEST_CHECK', 'REQUEST_SAVE']);
export const visible = (text: string) => text.replace(TAG_RE, '').replace(/\s+/g, ' ').trim();
const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The effect type a tag should produce: QUEST_ADD → quest_add, CONVERSATION:ENTER|x → conversation_enter. */
export function tagType(name: string, args: string | undefined): string {
  if (name === 'CONVERSATION') return `conversation_${(args ?? '').split('|')[0]!.trim().toLowerCase()}`;
  return name.toLowerCase();
}

/** The "[tag] full DM response" block for a DM message: the apply lines logged with it. */
function appliedFor(ctx: AuditContext, text: string): string[] | undefined {
  const head = text.slice(0, 80);
  const i = ctx.log.findIndex((l, k) => /\[tag\] full DM response/.test(l.line) && ctx.log[k + 1]?.line.startsWith(head));
  if (i < 0) return undefined;
  const stamp = ctx.log[i]!.line.match(/^\[\w+ ([\d:]+)\]/)?.[1];
  const out: string[] = [];
  for (const l of ctx.log.slice(i + 2)) {
    const t = l.line.match(/^\[\w+ ([\d:]+)\]/)?.[1];
    if (t && t !== stamp) break;
    const type = l.line.match(/\[tag\] apply \S+ .*?"type":"([a-z_]+)"/)?.[1];
    if (type) out.push(type);
  }
  return out;
}

/** A tag in a DM reply that produced no effect: the parser didn't read it (a malformed QUEST_ADD), or nothing
 * applied it. Only tags whose type the processor knows are counted, so an unmapped tag never reads as missing. */
export const unappliedTag: Detector = ctx => {
  const out: Finding[] = [];
  ctx.chat.forEach((m, i) => {
    if (!DM(m) || !m.text.includes('[[')) return;
    const applied = appliedFor(ctx, m.text);
    if (!applied) return;
    const left = [...applied];
    for (const [raw, name, args] of m.text.matchAll(TAG_RE)) {
      if (NOT_EFFECTS.has(name!)) continue;
      const type = tagType(name!, args);
      if (!ctx.effectTypes.has(type)) continue;
      const k = left.indexOf(type);
      if (k >= 0) { left.splice(k, 1); continue; }
      out.push({ detector: 'unappliedTag', severity: 'bug', msgIndex: i, signature: `unappliedTag:${ctx.key}:${name}:${norm((args ?? '').split('|')[0]!)}`, summary: `${name} tag in the DM's reply produced no effect`, evidence: clip(raw!, 240) });
    }
  });
  return out;
};

/** The tag processor logged an effect it dropped (a reward for a quest that doesn't exist, …). */
// Coin "paid to" an NPC is a no-op by design (only party members hold coin): the payer's REMOVE is the whole of it.
const BENIGN_DROP = /DROPPED currency_add — no character/;
export const droppedEffect: Detector = ctx => ctx.log.filter(l => /\[tag\] DROPPED/.test(l.line) && !BENIGN_DROP.test(l.line)).map(l => {
  const what = l.line.replace(/^.*\[tag\] DROPPED\s*/, '');
  return { detector: 'droppedEffect', severity: 'bug', signature: `droppedEffect:${ctx.key}:${norm(what)}`, summary: `effect dropped: ${clip(what)}`, evidence: l.line };
});

/** Any [ERROR …] line in the session's window. The signature is the error's source, so one crash site is one finding. */
export const errorLine: Detector = ctx => {
  const seen = new Set<string>();
  return ctx.log.filter(l => /^\[ERROR /.test(l.line)).flatMap(l => {
    const site = l.line.replace(/^\[ERROR [\d:]+\]\s*/, '').split(':').slice(0, 2).join(':').trim();
    if (seen.has(site)) return [];
    seen.add(site);
    return [{ detector: 'errorLine', severity: 'bug' as const, signature: `errorLine:${norm(site)}`, summary: `server error during the session: ${clip(site, 80)}`, evidence: l.line }];
  });
};

const NUM = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2}(?::\\d{2})?';
const TIME_RE = new RegExp(`\\b(?:at|by|until|till|before|after|come)\\s+(?:noon|midnight|dawn|sunrise|sunset|dusk|nightfall|first light|morning|(?:${NUM})(?:\\s*(?:o'clock|am|pm|bells?|tonight|tomorrow))?)\\b|\\btomorrow (?:morning|afternoon|evening|night)\\b`, 'i');
const QUOTED = /["“]([^"”]+)["”]/g;

/** Someone in the story fixes a time ("by noon", "after sunrise") and no EVENT_ADD follows in that reply or the next
 * DM reply — the world won't act on it. */
export const timeWithoutEvent: Detector = ctx => {
  const out: Finding[] = [];
  const dm = ctx.chat.map((m, i) => ({ m, i })).filter(({ m }) => DM(m) && !OOC(m.text));
  dm.forEach(({ m, i }, k) => {
    const said = [...m.text.matchAll(QUOTED)].map(q => q[1]!).find(q => TIME_RE.test(q));
    if (!said) return;
    const next = dm[k + 1]?.m.text ?? '';
    if (m.text.includes('[[EVENT_ADD:') || next.includes('[[EVENT_ADD:')) return;
    // The game's own repair (tag-processor.ts repairMissedEvent) scheduled it after the reply: that's an event too.
    const until = dm[k + 1]?.m.timestamp ?? Infinity;
    if (ctx.log.some(l => l.line.includes('"type":"event_add"') && l.at >= m.timestamp - 1000 && l.at <= until)) return;
    const when = said.match(TIME_RE)![0];
    out.push({ detector: 'timeWithoutEvent', severity: 'risk', msgIndex: i, signature: `timeWithoutEvent:${ctx.key}:${i}:${norm(when)}`, summary: `a time was fixed in speech ("${when}") with no EVENT_ADD`, evidence: clip(said, 240) });
  });
  return out;
};

const SPEECH_VERB = '(?:says?|said|asks?|asked|replies|replied|calls?|called|answers?|answered|mutters?|shouts?|adds?|nods|turns|looks|laughs)';

/** The narrator uses a roster NPC's first or last name in-fiction before the party has heard it, while that NPC isn't
 * in the scene speaking (an absent watchkeeper called by a first name only the DM's notes hold). An out-of-character
 * aside doesn't count as hearing it; a name said aloud in quoted speech does. */
export const nameBeforeIntro: Detector = ctx => {
  const out: Finding[] = [];
  const heard = new Set<string>();
  const words = (s: string) => new Set(s.match(/[A-Za-z][a-z'’]+/g) ?? []);
  ctx.chat.forEach((m, i) => {
    if (OOC(m.text)) return;
    const text = visible(m.text);
    const present = new Set([m.speaker, m.text.match(/\[\[SPEAKING_AS:([^\]]+)\]\]/)?.[1]].filter(Boolean).map(s => s!.toLowerCase()));
    const said = words(text);
    // A name said aloud in quoted speech is the party hearing it; only the narration's own use of it can come too early.
    const narration = words(text.replace(QUOTED, ' '));
    for (const npc of ctx.npcs) {
      // Proper names only: a role built on the spot ("cart driver", "clerk") is no name to hear first.
      const tokens = npc.name.split(/\s+/).filter(t => t.length > 2 && /^[A-Z]/.test(t));
      if (DM(m) && !present.has(npc.name.toLowerCase())) {
        for (const t of tokens) {
          if (!narration.has(t) || heard.has(t)) continue;
          if (text.includes(npc.name)) continue; // introduced in full right here
          if (new RegExp(`\\b${t}\\b[^.]{0,20}\\b${SPEECH_VERB}\\b|\\b${SPEECH_VERB}\\s+${t}\\b`).test(text)) continue; // speaking in the scene
          out.push({ detector: 'nameBeforeIntro', severity: 'risk', msgIndex: i, signature: `nameBeforeIntro:${ctx.key}:${npc.slug}:${t}`, summary: `"${t}" (${npc.name}) used in narration before the party heard that name`, evidence: clip(text, 240) });
        }
      }
      for (const t of tokens) if (said.has(t)) heard.add(t);
    }
  });
  return out;
};

/** Two roster NPCs sharing a first or last name, or the narrator naming an incidental ("a guard named X") with a
 * roster NPC's name — players can't tell them apart. */
export const rosterNameClash: Detector = ctx => {
  const out: Finding[] = [];
  const byToken = new Map<string, AuditNpc[]>();
  for (const npc of ctx.npcs) for (const t of npc.name.split(/\s+/).filter(t => t.length > 2)) byToken.set(t, [...(byToken.get(t) ?? []), npc]);
  for (const [t, list] of byToken) if (list.length > 1) {
    out.push({ detector: 'rosterNameClash', severity: 'risk', signature: `rosterNameClash:${ctx.key}:${t}`, summary: `${list.length} NPCs share the name "${t}": ${list.map(n => n.name).join(', ')}` });
  }
  ctx.chat.forEach((m, i) => {
    if (!DM(m)) return;
    for (const [, name] of visible(m.text).matchAll(/\b(?:named|called)\s+([A-Z][a-z]+)/g)) {
      const owners = byToken.get(name!);
      if (owners?.length) out.push({ detector: 'rosterNameClash', severity: 'risk', msgIndex: i, signature: `rosterNameClash:${ctx.key}:incidental:${name}`, summary: `narrated incidental named "${name}", already the name of ${owners.map(n => n.name).join(', ')}`, evidence: clip(visible(m.text), 200) });
    }
  });
  return out;
};

/** "HH:MM tonight/today/tomorrow" in an undiscovered quest's text, read against world day 0 — the day the world
 * started, which is when generated quests are written. Undated ones are skipped. */
export function questDeadline(description: string): number | undefined {
  const m = description.match(/\b(\d{1,2}):(\d{2})\s+(tonight|today|tomorrow)\b/i);
  if (!m) return undefined;
  return (Number(m[1]) * 3600) + (Number(m[2]) * 60) + (/tomorrow/i.test(m[3]!) ? 86400 : 0);
}

/** An undiscovered quest's deadline passed by the session's end — the hook lapsed with the party never shown it. */
export const deadlineLapsed: Detector = ctx => {
  if (ctx.worldEndSecs === undefined) return [];
  return ctx.quests.flatMap(q => {
    const due = questDeadline(q.description);
    if (q.status !== 'undiscovered' || due === undefined || due > ctx.worldEndSecs!) return [];
    return [{ detector: 'deadlineLapsed', severity: 'risk' as const, signature: `deadlineLapsed:${ctx.key}:${q.id}`, summary: `undiscovered quest "${q.name}" passed its deadline unseen`, evidence: clip(q.description, 200) }];
  });
};

/** The first description of a place with a missive board doesn't mention the board (the narrator's rule says it must).
 * A place is described first in the session's opening line (the first place a SCENE_STATE names, before any TRAVEL) or
 * in the first DM reply after a TRAVEL to it. */
export const boardNotMentioned: Detector = ctx => {
  const out: Finding[] = [];
  const byName = new Map(ctx.locations.map(l => [l.name.toLowerCase(), l]));
  const dm = ctx.chat.map((m, i) => ({ m, i })).filter(({ m }) => DM(m) && !OOC(m.text));
  const firstTravel = dm.findIndex(({ m }) => m.text.includes('[[TRAVEL:'));
  const opening = dm.slice(0, firstTravel < 0 ? undefined : firstTravel + 1).map(({ m }) => m.text.match(/\[\[SCENE_STATE:([^:|\]]+)/)?.[1]).find(Boolean);
  const firsts: { loc: AuditLocation | undefined; at: { m: ChatPayload; i: number } | undefined }[] = [{ loc: opening ? byName.get(opening.trim().toLowerCase()) : undefined, at: dm[0] }];
  dm.forEach(({ m }, k) => { const to = m.text.match(/\[\[TRAVEL:([^\]|]+)/)?.[1]; if (to) firsts.push({ loc: byName.get(to.trim().toLowerCase()), at: dm[k + 1] }); });
  const done = new Set<string>();
  for (const { loc, at } of firsts) {
    if (!loc?.hasBoard || !at || done.has(loc.slug)) continue;
    done.add(loc.slug);
    if (/\b(board|notice|missive|posted)\b/i.test(visible(at.m.text))) continue;
    out.push({ detector: 'boardNotMentioned', severity: 'risk', msgIndex: at.i, signature: `boardNotMentioned:${ctx.key}:${loc.slug}`, summary: `first description of ${loc.name} doesn't mention its missive board`, evidence: clip(visible(at.m.text), 200) });
  }
  return out;
};

/** The same quest open more than once (an accept that fired again and made a copy). */
export const duplicateQuest: Detector = ctx => {
  const open = ctx.quests.filter(q => q.status !== 'undiscovered');
  const byName = new Map<string, AuditQuest[]>();
  for (const q of open) byName.set(q.name.toLowerCase(), [...(byName.get(q.name.toLowerCase()) ?? []), q]);
  return [...byName.values()].filter(l => l.length > 1).map(l => ({
    detector: 'duplicateQuest', severity: 'bug' as const, signature: `duplicateQuest:${ctx.key}:${norm(l[0]!.name)}`,
    summary: `"${l[0]!.name}" is in the quest log ${l.length} times`, evidence: l.map(q => q.id).join(', '),
  }));
};

export const wordSet = (s: string) => new Set(s.toLowerCase().match(/[a-z']{4,}/g) ?? []);
export const overlap = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n / Math.max(1, Math.min(a.size, b.size)); };

/** A DM reply that mostly restates one of the last few — the scene is looping instead of moving. One finding per loop. */
export const repeatedReply: Detector = ctx => {
  const out: Finding[] = [];
  // Out-of-character asides count too: the DM asking the same OOC question over and over is a loop.
  const dm = ctx.chat.map((m, i) => ({ i, words: wordSet(visible(m.text)), m })).filter(({ m, words }) => DM(m) && words.size >= 8);
  let streak = 0, first = -1;
  const flush = () => { if (streak >= 2) out.push({ detector: 'repeatedReply', severity: 'bug', msgIndex: first, signature: `repeatedReply:${ctx.key}:${first}`, summary: `the DM restated an earlier reply ${streak} times in a row from here — the scene isn't moving`, evidence: clip(visible(ctx.chat[first]!.text), 200) }); streak = 0; };
  dm.forEach((d, k) => {
    const same = dm.slice(Math.max(0, k - 4), k).some(p => overlap(d.words, p.words) >= 0.6);
    if (same) { if (!streak) first = d.i; streak++; } else flush();
  });
  flush();
  return out;
};

const PAYS_YOU = /\b(?:pays?|paid|hands?|gives?|tosses?|counts? out)\s+you\s+(?:[\w‑'-]+\s+){0,3}?(?:gold|silver|copper|coins?|gp|sp|cp|amount|sum|fee|wages?)\b|\byour (?:pay|fee|wages?)\b/i;

/** Coin taken from a player in a reply whose own words say they're being paid — the tags run against the story. */
export const coinWrongWay: Detector = ctx => ctx.chat.flatMap((m, i) => {
  if (!DM(m)) return [];
  const taken = [...m.text.matchAll(/\[\[CURRENCY_REMOVE:([^:\]]+):/g)].map(x => x[1]!.trim()).filter(n => ctx.chat.some(c => c.senderName === n));
  if (!taken.length || !PAYS_YOU.test(visible(m.text))) return [];
  return [{ detector: 'coinWrongWay', severity: 'bug' as const, msgIndex: i, signature: `coinWrongWay:${ctx.key}:${i}`, summary: `coin taken from ${taken.join(', ')} in a reply that says they're being paid`, evidence: clip(m.text, 260) }];
});

const PROMISED = /\b(?:i['’]?ll|i will|we['’]?ll)\s+pay\b|\bonce (?:you|the|it)\b|\bwhen (?:you|the job|it['’]?s)\b|\bafter (?:you|delivery|the)\b|\bon delivery\b|\bcan['’]?t (?:give|hand|pay)\b/i;
// Coin changing hands now — third person, as narration says it ("pays you", not "I'll pay you").
// An advance or deposit is coin owed now, beside the rest promised for later.
const HANDED = /\b(?:advance|deposit|down payment|up ?front|half now)\b|\b(?:hands|gives|pays|paid|tosses|counts out|presses|slides|drops)\s+(?:you|it|the coins?|the purse|[\w‑'’-]+\s+(?:gold|silver|coins?))\b/i;

/** Coin given to a player in a reply whose words only promise it (pay on delivery) — the tag ran ahead of the story. */
export const coinTooSoon: Detector = ctx => ctx.chat.flatMap((m, i) => {
  if (!DM(m)) return [];
  const got = [...m.text.matchAll(/\[\[CURRENCY_ADD:([^:\]]+):/g)].map(x => x[1]!.trim()).filter(n => ctx.chat.some(c => c.senderName === n));
  const words = visible(m.text);
  if (!got.length || !PROMISED.test(words) || HANDED.test(words)) return [];
  return [{ detector: 'coinTooSoon', severity: 'bug' as const, msgIndex: i, signature: `coinTooSoon:${ctx.key}:${i}`, summary: `coin given to ${got.join(', ')} in a reply that only promises payment`, evidence: clip(m.text, 260) }];
});

/** The action classifier (two-pass log line) accepted a quest or notice nobody had mentioned, or gave away an item the
 * player's line never named. */
export const unseenCommand: Detector = ctx => {
  const out: Finding[] = [];
  ctx.log.forEach((l, k) => {
    if (!l.line.includes('[two-pass]')) return;
    const joined = [l.line, ...ctx.log.slice(k + 1, k + 4).map(x => x.line)].join('\n');
    const json = joined.match(/→ (\[.*\])/)?.[1];
    if (!json) return;
    let cmds: { cmd?: string; offer?: string; item?: string; to?: string }[];
    try { cmds = JSON.parse(json) as typeof cmds; } catch { return; }
    // The log cuts the line at 80 characters: read the player's whole line off the chat instead.
    const who = joined.match(/\[two-pass\] ([^:]+):/)?.[1];
    const said = visible([...ctx.chat].reverse().find(m => m.senderName === who && m.timestamp <= l.at + 1000)?.text ?? '').toLowerCase();
    const seen = ctx.chat.filter(m => m.timestamp <= l.at + 1000).map(m => visible(m.text).toLowerCase()).join('\n');
    for (const c of cmds) {
      if (c.cmd === 'accept' && c.offer) {
        const poster = c.offer.startsWith('notice:') ? c.offer.slice(7) : undefined;
        const quest = poster ? undefined : ctx.quests.find(q => q.id === c.offer);
        // Whole words only, four letters up: "old" in a poster's name must not match "gold".
        const names = poster ? poster.split('-').filter(w => w.length > 3) : (quest?.name.toLowerCase().match(/[a-z]{4,}/g) ?? []);
        const has = (w: string) => new RegExp(`\\b${w}\\b`).test(seen);
        const mentioned = poster ? names.some(has) : names.filter(has).length >= Math.min(2, names.length);
        if (!mentioned) out.push({ detector: 'unseenCommand', severity: 'bug', signature: `unseenCommand:${ctx.key}:accept:${c.offer}`, summary: `classifier accepted ${poster ? `${poster}'s notice` : `"${quest?.name ?? c.offer}"`}, which nobody had mentioned`, evidence: clip(said, 200) });
      }
      if (c.cmd === 'give' && c.item) {
        const words = c.item.split('-').filter(w => w.length > 3);
        if (!words.some(w => said.includes(w))) out.push({ detector: 'unseenCommand', severity: 'bug', signature: `unseenCommand:${ctx.key}:give:${c.item}`, summary: `classifier gave away ${c.item}${c.to ? ` to ${c.to}` : ''}, which the player's line never named`, evidence: clip(said, 200) });
      }
    }
  });
  return out;
};

export const DETECTORS: Detector[] = [unappliedTag, droppedEffect, errorLine, timeWithoutEvent, nameBeforeIntro, rosterNameClash, deadlineLapsed, boardNotMentioned, duplicateQuest, repeatedReply, coinWrongWay, coinTooSoon, unseenCommand];

/** Every detector's findings, one per signature (a command logged twice is one finding). */
export const runDetectors = (ctx: AuditContext): Finding[] => {
  const seen = new Set<string>();
  return DETECTORS.flatMap(d => d(ctx)).filter(f => !seen.has(f.signature) && !!seen.add(f.signature));
};
