// Missive boards — every town has one, in one of its places (`missive-board.md`, a part of that
// place's entity, so the DM sees it whenever the party is there). Nothing behind a missive exists
// until the party takes an interest: the Playing VDM writes notices on a read (`readBoard`, stored
// here, shown to the reader in the board overlay), and MISSIVE_TAKE turns one into an open quest, its poster (an NPC) and the poster's
// address — a place in the town nobody can see until someone tells them where it is (`concealed`,
// lit by RUMOR). Once the quest is planned, the Planning VDM writes who the poster really is, from the plan.
import type { BoardView, CurrencyDenomination, GroupColor, MissivePaper, QuestReward, WorldMapState } from 'shared';
import { trackTown } from 'shared';
import { appendEntityNotes, getConfig, listEntitySlugs, readEntity, readQuest, readQuests, readWorldMap, resolveLocationSlug, updateWorldMap, writeEntityPart } from './storage.ts';
import { entityField, hubOf, townHubs } from './townMap.ts';
import { streetPart } from './townAddresses.ts';
import { townStreetsContext } from './townStreets.ts';
import { PARTY_JOB } from './quests/planPrompts.ts';
import { groupTrack } from './partyGroups.ts';
import { addPersonHere } from './backstorySync.ts';
import { toSlug } from './combat/dice.ts';
import { coinPickup } from './tag-processor.ts';
import { getFeatureProvider } from './providers/index.ts';
import { planningStream } from './planningProgress.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { logError, logTagDebug } from './logger.ts';
import { npcPortrait } from './npcPortrait.ts';

/** `quest`: a notice posting one of the town's hidden quests, as it is (its giver, its trouble) — taking it opens that quest.
 * `real`: the notice is a cover, and this is the job its poster really wants done (DM eyes only until they say it). */
export interface Missive { poster: string; address: string; reward: string; text: string; quest?: string; real?: string }
export interface Board { postedAt: number | null; missives: Missive[] }

/** Notices stay up a game day, then the board is cleared for fresh ones. */
export const BOARD_TTL_SECS = 24 * 3600;

const HEADER = '## Missive Board\nA missive board hangs here — mention it among what\'s here when describing the place.';
const LINE_RE = /^- (?:\*\*)?(.+?)(?:\*\*)? · (.+?) · Reward: (.+?)(?: · Quest: ([a-z0-9-]+))? — (.+?)(?: · Real: (.+))?$/;

export function renderBoard(b: Board): string {
  // A board whose notices were all taken stays posted (and empty) until they come down by the day, not restocked at once.
  if (!b.missives.length && b.postedAt === null) return `${HEADER}\n(Covered in notices — the game shows them to whoever reads the board. The board is never bare.)\n`;
  return `${HEADER}\n**Posted at:** ${b.postedAt ?? 0}\n${b.missives.map(m => `- ${m.poster} · ${m.address} · Reward: ${m.reward}${m.quest ? ` · Quest: ${m.quest}` : ''} — ${m.text}${m.real ? ` · Real: ${m.real}` : ''}`).join('\n')}\n`;
}

export function parseBoard(md: string | null): Board {
  const postedAt = md?.match(/\*\*Posted at:\*\* (\d+)/)?.[1];
  const missives = (md ?? '').split('\n').flatMap(l => {
    const m = l.match(LINE_RE);
    return m ? [{ poster: m[1]!, address: m[2]!, reward: m[3]!, text: m[5]!, ...(m[4] ? { quest: m[4] } : {}), ...(m[6] ? { real: m[6] } : {}) }] : [];
  });
  return { postedAt: postedAt ? Number(postedAt) : null, missives };
}

export const isStale = (b: Board, now: number) => b.postedAt !== null && now - b.postedAt >= BOARD_TTL_SECS;

const ABBREV: Record<string, CurrencyDenomination> = { pp: 'platinum', gp: 'gold', ep: 'electrum', sp: 'silver', cp: 'bronze', bp: 'bronze' };

/** "10sp", "12 gold coins" → coin paid on the hand-in; anything else ("a favour") stays text only. */
export function parseReward(text: string): QuestReward {
  const abbrev = text.trim().match(/^(\d+)\s*(pp|gp|ep|sp|cp|bp)$/i);
  const coin = abbrev ? { denom: ABBREV[abbrev[2]!.toLowerCase()]!, amount: Number(abbrev[1]) } : coinPickup(text);
  return { text: text.trim(), ...(coin && coin.amount > 0 ? { coin } : {}) };
}

const UNITS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, a: 1, an: 1 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const DENOM: Record<string, CurrencyDenomination> = { gold: 'gold', gp: 'gold', silver: 'silver', sp: 'silver', copper: 'bronze', cp: 'bronze', bronze: 'bronze', platinum: 'platinum', pp: 'platinum', electrum: 'electrum', ep: 'electrum' };

/** "fifty", "thirty-five", "a hundred", "two hundred and ten", "40" as a number; NaN when it isn't one. */
function amountOf(words: string): number {
  if (/^\d+$/.test(words)) return Number(words);
  let total = 0, part = 0;
  for (const w of words.toLowerCase().split(/[\s-]+/).filter(x => x && x !== 'and')) {
    if (w in UNITS) part += UNITS[w]!;
    else if (w in TENS) part += TENS[w]!;
    else if (w === 'hundred') part = (part || 1) * 100;
    else if (w === 'thousand') { total += (part || 1) * 1000; part = 0; }
    else return NaN;
  }
  return total + part;
}

/** The last sum of coin a line of speech names ("fifty gold pieces", "thirty-five gold", "20 gp"), or null. Bare
 * numbers and coin without an amount ("some silver") are not a price. */
export function spokenCoin(text: string): { denom: CurrencyDenomination; amount: number } | null {
  const NUMBER = '\\d+|(?:(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|and)[\\s-]*)+';
  const re = new RegExp(`\\b(${NUMBER})\\s*(gold|silver|copper|bronze|platinum|electrum|gp|sp|cp|pp|ep)\\b`, 'gi');
  let last: { denom: CurrencyDenomination; amount: number } | null = null;
  for (const m of text.matchAll(re)) {
    const amount = amountOf(m[1]!.trim().replace(/\s+and$/i, ''));
    if (Number.isFinite(amount) && amount > 0) last = { denom: DENOM[m[2]!.toLowerCase()]!, amount };
  }
  return last;
}

/** An even split of `amount` over `n` people, the remainder to the first. */
export function rewardShares(amount: number, n: number): number[] {
  if (n <= 0) return [];
  const each = Math.floor(amount / n);
  return Array.from({ length: n }, (_, i) => each + (i === 0 ? amount - each * n : 0));
}

const BOARD_KINDS = /tavern|inn|square|market|hall|exchange|plaza/i;

/** Fallback when generation didn't place a board: a tavern, square, market or hall, else the first place. */
export function pickBoardPlace(hubs: Array<{ slug: string; kind?: string | undefined }>): string | null {
  return (hubs.find(h => h.kind && BOARD_KINDS.test(h.kind)) ?? hubs[0])?.slug ?? null;
}

const readBoardMd = (cid: string, slug: string) => readEntity(cid, 'location', slug, ['missive-board']);
const writeBoard = (cid: string, slug: string, b: Board) => writeEntityPart(cid, 'location', slug, 'missive-board', renderBoard(b));

/** The town's board place, given one by the Kind fallback if it has none yet. Null for a town with no places. */
export async function ensureBoard(cid: string, map: WorldMapState, settlement: string): Promise<string | null> {
  const hubs = townHubs(map, settlement);
  const mds = await Promise.all(hubs.map(slug => readBoardMd(cid, slug)));
  const found = hubs.find((_, i) => mds[i]);
  if (found) return found;
  const pick = pickBoardPlace(await Promise.all(hubs.map(async slug => ({ slug, kind: entityField(await readEntity(cid, 'location', slug), 'Kind') }))));
  if (pick) await writeBoard(cid, pick, { postedAt: null, missives: [] });
  return pick;
}

/** Every board in the campaign put in today's shape — at session start, before the recap describes anyone's place. */
export async function healBoards(cid: string): Promise<void> {
  for (const slug of await listEntitySlugs(cid, 'location')) {
    const md = await readBoardMd(cid, slug);
    if (md && md.trim() !== renderBoard(parseBoard(md)).trim()) await writeBoard(cid, slug, parseBoard(md));
  }
}

/** Clears a stale board before the DM reads the place, so the next read improvises fresh notices. */
export async function expireBoard(cid: string, slug: string, now: number): Promise<void> {
  const md = await readBoardMd(cid, slug);
  if (md && isStale(parseBoard(md), now)) await writeBoard(cid, slug, { postedAt: null, missives: [] });
  // A board written in an older shape is put in today's before the DM reads it: a bare board stored as "(Nothing posted —
  // on a read, improvise fresh notices.)" (saved adventures, older campaigns) had the narrator call it empty and make up
  // notices (autoplay 2026-11-23).
  else if (md && md.trim() !== renderBoard(parseBoard(md)).trim()) await writeBoard(cid, slug, parseBoard(md));
}

/** The group's town and its board place — null out in the world. */
/** Where an address is: "the cot by the Eel Steps, Ivyrise" or "… (in Ivyrise)" is in that settlement, under its own
 * name; anything else is in the board's town. */
export function addressTown(map: Pick<WorldMapState, 'locations'>, address: string, here: string): { settlement: string; name: string } {
  const m = address.match(/^(.+?)(?:,\s*|\s*\(in\s+)([^,()]+?)\)?\s*$/);
  const there = m && Object.entries(map.locations).find(([, l]) => l.kind === 'settlement' && toSlug(l.name) === toSlug(m[2]!))?.[0];
  return there ? { settlement: there, name: m![1]!.trim() } : { settlement: here, name: address };
}

async function townBoard(cid: string, tracks: GroupColor[] | null): Promise<{ map: WorldMapState; settlement: string; board: string } | null> {
  const map = await readWorldMap(cid);
  const settlement = map ? trackTown(map, await groupTrack(cid, tracks)) : undefined;
  const board = map && settlement ? await ensureBoard(cid, map, settlement) : null;
  return map && settlement && board ? { map, settlement, board } : null;
}

/** The group stands inside the place that has their town's board (`location` is their scene's). */
export async function atBoard(cid: string, tracks: GroupColor[] | null, location: string | null): Promise<boolean> {
  const town = await townBoard(cid, tracks);
  return !!town && hubOf(town.map, town.settlement, location) === town.board;
}

/** "Headline — notice" as the board shows it; a notice stored without a headline is just a notice. */
export function paperOf(m: Missive): MissivePaper {
  const cut = m.text.indexOf(' — ');
  const [title, body] = cut > 0 && cut <= 40 ? [m.text.slice(0, cut), m.text.slice(cut + 3)] : ['Notice', m.text];
  return { poster: m.poster, address: m.address, reward: m.reward, title, body };
}

/** At most this many notices on a board post the town's own hidden quests; the rest are made up on the spot. */
const MAX_TOWN_NOTICES = 2;

/** A hidden quest of the town's, as the board can post it: its giver and where they are. */
export interface TownQuest { id: string; name: string; description: string; giver: string; at: string }

export function buildBoardPrompt(townName: string, town: string, streets: string | null, quests: TownQuest[] = []): string {
  return `You are the Playing VDM of a tabletop RPG. A player is reading the missive board in ${townName}. Write the notices pinned to it now.

## The town
${town}
${streets ? `\n${streets}\n` : ''}${quests.length ? `
## Troubles already in this town
${quests.map(q => `- ${q.id}: ${q.name} — ${q.description} (giver: ${q.giver}, at ${q.at})`).join('\n')}

A notice may post one of these as it is: signed by its giver, at their place, asking for what it says — set its "quest" to the id. At most ${MAX_TOWN_NOTICES} do; at least two notices are troubles of your own. Every other notice is a trouble of its own: never one of these told differently, and never signed by one of their givers.
` : ''}
Write 3–5 notices from this town — its trades, troubles, factions and people — each a line or two in the poster's own voice, signed with a name and an address, with a reward. Petty and odd sit beside urgent; not every notice is what it seems. Each notice of your own is a different kind of job from every other notice on the board, the troubles above included: never two about the same sort of trouble, creature or spot — the town's dangers show in one notice at most, and the rest are its other business. ${PARTY_JOB}

At most one notice of your own may be a cover, and only when its poster could not post the real job in public — it is against the law, shameful, or would warn the one it is against. The notice is then what they would admit to: true as far as it goes, and enough to bring a stranger to their door. The job they will really ask for once the party is with them goes in "real" — the game keeps it from the players. Most boards have no cover; every other notice has "real": null.

Each notice is a job posting: what the problem is, then what the poster wants done about it. Write it in clear, modern, everyday words that a stranger to the town understands on one read — no riddles, hints, poetry, omens or mood-setting. Leave out any name a stranger wouldn't know (a place, a thing, a local custom) unless the job can't be told without it; then say plainly what it is. Keep strangeness for what happened, not for how it is said.

Plain text only — no markdown or quotation marks. The poster and the address don't exist until the party takes an interest — invent freely, but an address may be a place the party knows. A new address is a name of its own — never placed by another place ("the cot behind…", "the house by…"). An address in this town is a house name (or just "house") then one of the streets above, after a comma ("<house name>, <street>") — never a street the list doesn't have, and never a house number: the game gives the house its number. An address in another town ends with that town after a comma ("<house name>, <town>").

Return ONLY JSON:
{ "missives": [ { "title": "a one-word or short headline", "body": "the notice itself, in the poster's voice", "poster": "the name it is signed with", "address": "string", "reward": "coin as a number and pp/gp/ep/sp/cp, or what is offered instead"${quests.length ? ', "quest": "the id of the trouble above it posts, or null"' : ''}, "real": "the real job behind a cover notice, in plain words, or null" } ] }`;
}

/** A field as one stored board line can hold it: one line, none of the separators the line is cut on. */
const field = (v: unknown) => typeof v === 'string' ? v.replace(/\s+/g, ' ').replace(/[·|[\]]/g, '').trim() : '';

/** The Playing VDM writes the town's notices. Empty on a failed call — the read shows what's stored. */
async function writeNotices(cid: string, map: WorldMapState, settlement: string, at: string): Promise<Missive[]> {
  try {
    const [townMd, streets, config, quests] = await Promise.all([readEntity(cid, 'location', settlement, ['profile']), townStreetsContext(cid, map, settlement, at), getConfig(), townQuests(cid, map, settlement)]);
    const raw = await getFeatureProvider(config, 'dmChatResponse').complete(buildBoardPrompt(map.locations[settlement]?.name ?? settlement, townMd ?? '', streets, quests));
    return readNotices(raw, quests);
  } catch (err) { logError('missives:writeNotices', err); return []; }
}

/** The town's hidden quests with a giver — what its board may post as they are. */
async function townQuests(cid: string, map: WorldMapState, settlement: string): Promise<TownQuest[]> {
  const inTown = (await readQuests(cid, ['undiscovered'])).filter(q => q.relatedNpc && q.relatedLocation && (q.relatedLocation === settlement || map.locations[q.relatedLocation]?.parent === settlement));
  return Promise.all(inTown.map(async q => ({
    id: q.id, name: q.name, description: q.description,
    giver: (await readEntity(cid, 'npc', q.relatedNpc!, ['profile']))?.match(/^# (.+)$/m)?.[1]?.trim() ?? q.relatedNpc!,
    at: map.locations[q.relatedLocation!]?.name ?? q.relatedLocation!,
  })));
}

/** The board answer read back. A notice posting a town quest is signed by its giver at their place, whatever the model
 * wrote; a new notice signed by one of those givers is dropped — a giver's trouble is the one already theirs, never a
 * second one told differently (veyr-c1 2026-11-21: Oren's notice was his cellar job retold as a bell echo). */
export function readNotices(raw: string, quests: TownQuest[]): Missive[] {
  const got = parseLlmJson<{ missives?: Array<Record<string, unknown>> } | null>(raw);
  const givers = new Set(quests.map(q => toSlug(q.giver)));
  // Made-up notices always outnumber posted town quests (Max: never a board of only the town's own), and at most one
  // made-up notice is a cover — a town quest posted is never one.
  let town = 0, covers = 0;
  return (got?.missives ?? []).slice(0, 5).flatMap((m): Missive[] => {
    const [title, body, poster, address, reward] = [m.title, m.body, m.poster, m.address, m.reward].map(field);
    if (!body || !poster || !address || !reward) return [];
    const text = title ? `${title.toUpperCase()} — ${body}` : body;
    const q = quests.find(x => x.id === field(m.quest));
    if (q) return town++ < MAX_TOWN_NOTICES ? [{ poster: q.giver, address: q.at, reward, text, quest: q.id }] : [];
    if (givers.has(toSlug(poster))) return [];
    const real = field(m.real);
    return [{ poster, address, reward, text, ...(real && real !== 'null' && covers++ < 1 ? { real } : {}) }];
  });
}

/** Boards the Playing VDM is writing notices for right now, by campaign and board place. In memory: a restart mid-write
 * just leaves the board unstocked, and the next check starts it again. */
const writing = new Map<string, { done: Promise<void> }>();

/** Stocks a town's board in the background when it's bare (never stocked, or cleared by the day) — called whenever a
 * group is in town (the DM's context, entitySummaries), so a read finds it ready. One write per board at a time; the
 * running one comes back if there is one (wrapped: an async function's returned promise would be awaited away). Null
 * when there's nothing to do: the board is ready. A failed write leaves the board bare, and the next check tries again. */
export async function stockBoard(cid: string, map: WorldMapState, settlement: string, board: string, now: number): Promise<{ done: Promise<void> } | null> {
  const key = `${cid}:${board}`;
  const running = writing.get(key);
  if (running) return running;
  await expireBoard(cid, board, now);
  const stored = parseBoard(await readBoardMd(cid, board));
  if (stored.missives.length || stored.postedAt !== null || writing.has(key)) return writing.get(key) ?? null;
  const job = { done: (async () => {
    const fresh = await writeNotices(cid, map, settlement, board);
    if (fresh.length) await writeBoard(cid, board, { postedAt: now, missives: fresh });
  })().catch(err => logError('missives:stockBoard', err)).finally(() => writing.delete(key)) };
  writing.set(key, job);
  return job;
}

/** A read of the group's town board: ready, it opens at once; still being written (or bare, so written now), it waits
 * for the notices — `onWriting` fires first (the overlay's loading screen). Null out in the world. */
export async function readBoard(cid: string, tracks: GroupColor[] | null, now: number, onWriting?: () => void): Promise<BoardView | null> {
  const town = await townBoard(cid, tracks);
  if (!town) return null;
  const job = await stockBoard(cid, town.map, town.settlement, town.board, now);
  if (job) { onWriting?.(); await job.done; }
  return pinnedBoard(cid, tracks);
}

/** The group's town board as it stands, never stocked — the overlay's refresh after a notice is taken. */
export async function pinnedBoard(cid: string, tracks: GroupColor[] | null): Promise<BoardView | null> {
  const town = await townBoard(cid, tracks);
  return town && { place: town.map.locations[town.board]?.name ?? town.board, missives: parseBoard(await readBoardMd(cid, town.board)).missives.map(paperOf) };
}

/** `posted`: a cover notice's text — the quest's `description` is then the real job, kept from players until revealed. */
export interface TakenMissive { id: string; name: string; description: string; relatedNpc: string; relatedLocation: string; reward: QuestReward; posted?: string }

/** MISSIVE_TAKE: the party is interested — the poster, their address (hidden in the town unless it's
 * a place already on the map) and the quest come into being, and the notice comes down. Who the poster really is
 * comes after the quest's plan, from its truth (`fleshOutPoster`). Null when no such notice is on the group's board. */
export async function takeMissive(cid: string, tracks: GroupColor[] | null, poster: string, id: string, name: string): Promise<TakenMissive | null> {
  const town = await townBoard(cid, tracks);
  if (!town) { logTagDebug(`DROPPED missive take "${poster}" — the group isn't in a town`); return null; }
  const board = parseBoard(await readBoardMd(cid, town.board));
  const missive = board.missives.find(m => toSlug(m.poster) === toSlug(poster));
  if (!missive) { logTagDebug(`DROPPED missive take — no notice from "${poster}" on ${town.board}`); return null; }
  // A town quest posted as it is: that quest opens, with its giver and place — nothing new is made.
  const posted = missive.quest ? await readQuest(cid, missive.quest) : null;
  if (posted?.status === 'undiscovered' && posted.relatedNpc && posted.relatedLocation) {
    await Promise.all([
      appendEntityNotes(cid, 'npc', posted.relatedNpc, `Posted a missive: "${missive.text}" (Reward: ${missive.reward})`, '## Observed'),
      writeBoard(cid, town.board, { ...board, missives: board.missives.filter(m => m !== missive) }),
    ]);
    return { id: posted.id, name: posted.name, description: posted.description, relatedNpc: posted.relatedNpc, relatedLocation: posted.relatedLocation, reward: parseReward(missive.reward) };
  }
  // Its job already taken (in talk, say) or over: the notice just comes down — never a second quest of the same words
  // (veyr-c3 2026-11-24: "Mara Doss's notice" beside her Defend the Shelter Claim).
  if (posted) {
    await writeBoard(cid, town.board, { ...board, missives: board.missives.filter(m => m !== missive) });
    logTagDebug(`DROPPED missive take — "${posted.id}" is already ${posted.status}; its notice comes down`);
    return null;
  }

  const npc = toSlug(missive.poster);
  // An address in another town is a place in that town — its town map, not this one's.
  const where = addressTown(town.map, missive.address, town.settlement);
  // The place is the house — "Weirside Cot, Mill Lane" is Weirside Cot, a bare "Mill Lane" the poster's house. The street
  // stays a street: the full address is kept as an alias, which is what puts the house on that street in the town map.
  const street = streetPart(where.name);
  const full = street && !where.name.includes(',') ? `${missive.poster}'s house, ${street}` : where.name;
  if (street) where.name = full.slice(0, full.lastIndexOf(',')).trim();
  const address = await resolveLocationSlug(cid, where.name);
  const newPlace = !town.map.locations[address];
  if (newPlace) {
    const hex = town.map.locations[where.settlement]!.hex;
    // The alias: a RUMOR naming the address as the board wrote it (", Town" and all) still finds the place.
    await updateWorldMap(cid, map => {
      map.locations[address] ??= { name: where.name, hex, kind: 'site', parent: where.settlement, known: false, revealed: false, concealed: true, aliases: [...new Set([full, missive.address])].filter(a => a !== where.name) };
    });
  }
  const [placeMd, npcMd] = await Promise.all([readEntity(cid, 'location', address), readEntity(cid, 'npc', npc)]);
  await Promise.all([
    placeMd
      // Listed among its people, so whoever answers the door there is the poster, not a stranger the narrator invents.
      ? addPersonHere(cid, address, npc)
      : writeEntityPart(cid, 'location', address, 'profile', `# ${where.name}\n\n## DM Notes\n**Kind:** residence | **In:** [[${where.settlement}]]\n**People here:** [[${npc}]]\n`),
    npcMd
      ? appendEntityNotes(cid, 'npc', npc, `Posted a missive: "${missive.text}" (Reward: ${missive.reward})`, '## Observed')
      : writeEntityPart(cid, 'npc', npc, 'profile', `# ${missive.poster}\n\n**Found at:** [[${address}]]\n**Posted a missive:** "${missive.text}" (Reward: ${missive.reward})\n`),
    writeBoard(cid, town.board, { ...board, missives: board.missives.filter(m => m !== missive) }),
  ]);
  return { id, name, description: missive.real ?? missive.text, relatedNpc: npc, relatedLocation: address, reward: parseReward(missive.reward), ...(missive.real ? { posted: missive.text } : {}) };
}

interface Fleshed {
  npc?: { role?: string; race?: string; gender?: string; occupation?: string; personality?: string; motivation?: string; secret?: string; truth?: string; knows?: string[]; lies?: string };
  address?: { description?: string; kind?: string };
}

/** What the quest's plan already decided (quests/plan.ts) — the poster's story is written to it, never beside it. */
export interface PlannedTruth { truth: string; giverBelieves?: string | undefined; wants: string; villain?: { name: string; what: string } | undefined }

export function buildFleshOutPrompt(townName: string, town: string, missive: Missive, plan: PlannedTruth | null): string {
  return `You are the Planning VDM of a tabletop RPG. The party just took an interest in a notice pinned to the missive board in ${townName}. ${plan ? 'What is behind it is already decided (below); write who the poster is to fit it' : 'Everything behind it is yours to invent now'}, consistently with the town below.

## The notice
Posted by ${missive.poster}, of ${missive.address}. Reward: ${missive.reward}.
"${missive.text}"
${plan ? `
## What is really going on (decided — keep to it exactly)
${plan.truth}${plan.villain ? `\nBehind it: ${plan.villain.name} — ${plan.villain.what}` : ''}
What the poster wants done: ${plan.wants}${plan.giverBelieves ? `\nWhat the poster believes is going on: ${plan.giverBelieves}` : ''}
` : ''}
## The town
${town}

Decide who ${missive.poster} really is${plan ? '. Their truth, what they know and what they hold back all follow what is decided above: no other culprit, cause, time or place' : ` and what is really going on. They may be honest, mistaken, or lying outright — a lie or a hidden agenda makes a better quest, but keep it something players can uncover by asking the right questions`}. Never contradict the notice's surface: it is what was posted.

Return ONLY JSON:
{
  "npc": {
    "role": "string", "race": "string — a species with lineages names the lineage too, e.g. 'Wood Elf'", "gender": "Male or Female", "occupation": "string",
    "personality": "2–3 traits that show at the table",
    "motivation": "what they want and why",
    "secret": "what they hide",
    "truth": "what is really going on behind the notice — DM eyes only",
    "knows": ["3–5 concrete things they can tell the party if asked: names, places, times, descriptions"],
    "lies": "what they'll misstate or hold back, and what would make them come clean (\\"none\\" if honest)"
  },
  "address": { "description": "1–2 sentences: what the place looks like from the street", "kind": "residence | shop | workshop | ..." }
}`;
}

const fleshing = new Set<string>();

/** Planning VDM, after the quest's plan (null when planning failed: the poster's story is invented then): who a
 * notice's poster really is (truth and lies in a DM-only part) and what their address looks like, when it's a stub.
 * Only for a poster from a notice not fleshed out yet; failure leaves the stubs takeMissive wrote. */
export async function fleshOutPoster(cid: string, npc: string | undefined, plan: PlannedTruth | null): Promise<void> {
  if (!npc || fleshing.has(`${cid}:${npc}`)) return;
  fleshing.add(`${cid}:${npc}`);
  try {
    const [profile, background, map] = await Promise.all([readEntity(cid, 'npc', npc, ['profile']), readEntity(cid, 'npc', npc, ['background']), readWorldMap(cid)]);
    const posted = profile?.match(/\*\*Posted a missive:\*\* "(.*)" \(Reward: (.*)\)/);
    const address = profile?.match(/\*\*Found at:\*\* \[\[([^\]]+)\]\]/)?.[1];
    if (!posted || !address || background) return;
    const poster = profile!.match(/^# (.+)$/m)?.[1]?.trim() ?? npc;
    const settlement = map?.locations[address]?.parent ?? '';
    const placeMd = await readEntity(cid, 'location', address, ['profile']);
    // takeMissive's stub has nothing between its title and its DM notes: a place of its own to describe.
    const stub = !!placeMd && !placeMd.split('\n## DM Notes')[0]!.split('\n').slice(1).join('').trim();
    const missive = { poster, address: map?.locations[address]?.name ?? address, reward: posted[2]!, text: posted[1]! };
    await fleshOutMissive(cid, settlement, missive, npc, address, stub, plan);
  } finally { fleshing.delete(`${cid}:${npc}`); }
}

/** Planning VDM, in the background: who the poster really is (truth and lies in a DM-only part) and
 * what their address looks like, when it's a new place. Failure leaves the stubs takeMissive wrote. */
async function fleshOutMissive(cid: string, settlement: string, missive: Missive, npc: string, address: string, newPlace: boolean, plan: PlannedTruth | null): Promise<void> {
  try {
    const [townMd, map] = await Promise.all([readEntity(cid, 'location', settlement, ['profile']), readWorldMap(cid)]);
    const provider = getFeatureProvider(await getConfig(), 'questGeneration');
    const got = parseLlmJson<Fleshed | null>(await planningStream(cid, 'fleshOutMissive', `Who is ${missive.poster}?`, provider, buildFleshOutPrompt(map?.locations[settlement]?.name ?? settlement, townMd ?? '', missive, plan)));
    if (!got?.npc) return;
    const n = got.npc;
    await Promise.all([
      writeEntityPart(cid, 'npc', npc, 'profile',
        `# ${missive.poster}\n\n**Role:** ${n.role ?? ''} | **Race:** ${n.race ?? ''} | **Gender:** ${n.gender ?? ''} | **Occupation:** ${n.occupation ?? ''}\n**Found at:** [[${address}]]\n**Posted a missive:** "${missive.text}" (Reward: ${missive.reward})\n\n**Personality:** ${n.personality ?? ''}\n**Motivation:** ${n.motivation ?? ''}\n**Secret:** ${n.secret ?? ''}\n`),
      writeEntityPart(cid, 'npc', npc, 'background',
        `## Behind the missive (DM eyes only)\n**Truth:** ${n.truth ?? ''}\n**Can tell the party:**\n${(n.knows ?? []).map(k => `- ${k}`).join('\n')}\n**Lies / holds back:** ${n.lies ?? 'none'}\n`),
      newPlace && got.address?.description
        ? writeEntityPart(cid, 'location', address, 'profile', `# ${map?.locations[address]?.name ?? missive.address}\n\n${got.address.description}\n\n## DM Notes\n**Kind:** ${got.address.kind ?? 'residence'} | **In:** [[${settlement}]]\n**People here:** [[${npc}]]\n`)
        : null,
    ]);
    await npcPortrait(cid, npc);
  } catch (err) { logError('missives:fleshOut', err); }
}
