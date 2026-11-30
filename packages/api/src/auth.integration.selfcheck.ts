// Every endpoint a player can reach, used the way the game uses it, over a real in-process server
// with no model calls (LLM_STUB — see providers/stub.ts; the stub also withholds every API key, so
// no image/TTS call can fire). Written before the character-auth migration and kept passing across
// it: only the helpers in "AUTH-SENSITIVE HELPERS" know how a player proves who they are.
//   LLM_STUB=1 npx tsx src/auth.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
import 'dotenv/config'; // same env as index.ts — the auth module the campaigns router imports needs it
import assert from 'node:assert';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { io as connect, type Socket } from 'socket.io-client';
import type { Character, Dungeon, EnemyStatBlock, GoalTier, Picks } from 'shared';
import { ComponentPouch, Dagger, Longsword, PotionOfHealing } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import { deleteCampaign, writeCharacter, getCharacter, writeWorldMeta, saveDungeon } from './storage.ts';
import { setTrackLocations } from './partyGroups.ts';
import { app, httpServer, activeSessions, registerDungeon, fightOf, unregisterFight } from './state.ts';
import { registerSocketHandlers } from './socketHandlers/index.ts';
import { campaignsRouter } from './routes/campaigns.ts';
import { sessionControlRouter } from './sessionStart.ts';
import { compendiumRouter } from './routes/compendium.ts';
import { adventuresRouter } from './routes/adventures.ts';
import { jukeboxRouter } from './routes/jukebox.ts';
import { ADMIN_TOKEN_HEADER, issueAdminToken } from './adminAuth.ts';
import { findSpell } from './routes/spells.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-auth__';
const GAME_PASSWORD = 'table-secret';
let API = '';

// ── fixture ─────────────────────────────────────────────────────────────────────────────────
const stats = { str: 16, dex: 14, con: 14, int: 16, wis: 10, cha: 10 };
function character(id: string, name: string, cls: string, password: string, extra: Partial<Character> = {}): Character {
  return {
    id, campaignId: SLUG, name, species: 'Human', background: 'Sage', class: cls, level: 1, classes: [{ class: cls, level: 1 }],
    stats, skillProficiencies: ['Arcana', 'History'], password, portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(),
    currentHp: 8, maxHp: 8, xp: 0, proficiencyBonus: 2, componentPouchGranted: true, ...extra,
  } as Character;
}
const AVA = character('fixture-ava', 'Ava', 'Wizard', 'ava-pw', {
  xp: 300, // enough for level 2
  spells: ['Fire Bolt', 'Magic Missile', 'Sleep', 'Detect Magic'],
  spellSources: { 'Fire Bolt': 'Wizard', 'Magic Missile': 'Wizard', Sleep: 'Wizard', 'Detect Magic': 'Wizard' },
  inventory: [new Dagger({ id: 'ava-dagger' }), new PotionOfHealing({ id: 'ava-potion' }), new ComponentPouch({ id: 'ava-pouch', contents: [] })],
});
const BO = character('fixture-bo', 'Bo', 'Fighter', 'bo-pw', {
  level: 2, classes: [{ class: 'Fighter', level: 2 }], // Fighter 2: Action Surge
  stats: { ...stats, str: 30 }, currentHp: 3, maxHp: 12,
  inventory: [new Longsword({ id: 'bo-sword' }), new PotionOfHealing({ id: 'bo-potion' })],
  equipment: { mainHand: 'bo-sword' },
});

function goblin(): EnemyStatBlock {
  // Str/Dex 1: always fails a Grapple save. Speed 0, no attacks: it never moves or hurts anyone.
  return { id: 'goblin', name: 'Goblin', cr: 1, hp: 500, ac: 1, speed: 0, stats: { str: 1, dex: 1, con: 10, int: 10, wis: 10, cha: 10 }, attacks: [], size: 'Medium' };
}
const dungeon: Dungeon = {
  id: 'auth-dungeon', name: 'Auth Test Hall', width: 30, height: 10,
  cells: Array.from({ length: 10 }, () => new Array(30).fill(1)),
  rooms: [],
  entities: [
    { id: 'door-1', type: 'door', name: 'Door', x: 3, y: 4, discovered: true, doorState: 'closed' },
    { id: 'goblin', type: 'creature', name: 'Goblin', x: 25, y: 5, discovered: true, statBlock: goblin() },
  ],
} as unknown as Dungeon;

// ── harness ─────────────────────────────────────────────────────────────────────────────────
type Received = { ev: string; args: unknown[] };
const inbox: Record<string, Received[]> = {};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor(what: string, pred: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await pred())) {
    if (Date.now() > until) throw new Error(`timed out waiting for: ${what}`);
    await sleep(50);
  }
}
const got = (who: string, ev: string, match: (a: unknown[]) => boolean = () => true) => (inbox[who] ?? []).some(r => r.ev === ev && match(r.args));
const clear = () => { for (const k of Object.keys(inbox)) inbox[k]!.length = 0; };
const fresh = async (id: string) => (await getCharacter(SLUG, id))!;

async function http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown }> {
  const r = await fetch(`${API}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json: unknown = text;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json };
}

const results: { name: string; ok: boolean; err?: string }[] = [];
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); console.info(`  ✔ ${name}`); }
  catch (err) { results.push({ name, ok: false, err: (err as Error).message }); console.info(`  ✘ ${name}\n      ${(err as Error).message}`); }
}

// ── AUTH-SENSITIVE HELPERS — the only code the migration may change ─────────────────────────
interface Session { characterId: string; name: string; token?: string }

/** Lobby login: pick the character from the party list, give its password and the game password. */
async function login(name: string, password: string): Promise<Session> {
  const party = (await http('GET', `/campaigns/${SLUG}/party`)).json as Character[];
  const characterId = party.find(c => c.name === name)?.id;
  const r = await http('POST', `/campaigns/${SLUG}/party/auth`, { characterId, password, gamePassword: GAME_PASSWORD });
  assert.equal(r.status, 200, `login ${name}: ${JSON.stringify(r.json)}`);
  const { token, character } = r.json as { token: string; character: Character };
  return { characterId: character.id, name: character.name, token };
}

/** Opens the game socket as that character — its login token goes in the handshake. */
async function connectAs(session: Session): Promise<Socket> {
  inbox[session.name] = [];
  const s = connect(API, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, characterId: session.characterId, token: session.token } });
  s.onAny((ev: string, ...args: unknown[]) => inbox[session.name]!.push({ ev, args }));
  await new Promise<void>((resolve, reject) => { s.on('connect', () => resolve()); s.on('connect_error', reject); });
  await waitFor(`${session.name} joined`, () => got(session.name, 'session:state'));
  return s;
}

/** Character creation. Returns the new id. */
async function createCharacter(body: Record<string, unknown>): Promise<string> {
  const r = await http('POST', `/campaigns/${SLUG}/party`, { ...body, gamePassword: GAME_PASSWORD });
  assert.equal(r.status, 200, `create: ${JSON.stringify(r.json)}`);
  return (r.json as { id: string }).id;
}

/** Uploads a portrait for `charId`, as `session` (undefined = during creation, before the character exists). */
async function uploadPortrait(session: Session | undefined, charId: string, base64image: string) {
  const body = session ? { charId, base64image } : { charId, base64image, gamePassword: GAME_PASSWORD };
  return http('POST', `/campaigns/${SLUG}/party/portrait`, body, session?.token ? { 'x-character-token': session.token } : {});
}

/** Whether the campaign has a game password set (the host's settings page). */
async function hasGamePassword(): Promise<boolean> {
  const r = await http('GET', `/campaigns/${SLUG}/game-password`);
  const j = r.json as { gamePassword?: string; hasPassword?: boolean };
  return j.hasPassword ?? !!j.gamePassword;
}

/** Takes a level in `className` with `picks` (shared levelUpSections ids) — the server validates, applies and rolls HP. */
async function levelUp(socket: Socket, session: Session, className: string, picks: Picks): Promise<{ ok: boolean; error?: string }> {
  const before = inbox[session.name]!.filter(r => r.ev === 'character:levelUp:result').length;
  socket.emit('character:levelUp', { className, picks });
  await waitFor('level-up answer', () => inbox[session.name]!.filter(r => r.ev === 'character:levelUp:result').length > before);
  return inbox[session.name]!.filter(r => r.ev === 'character:levelUp:result').at(-1)!.args[0] as { ok: boolean; error?: string };
}

// In-process, so it mints the token directly; logging in as the license owner is covered by routes/adminGate.test.ts.
const adminHeaders = async () => ({ [ADMIN_TOKEN_HEADER]: issueAdminToken() });

// ── run ─────────────────────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Auth Test', campaignDir: SLUG, type: 'campaign', gamePassword: GAME_PASSWORD });
  await writeCharacter(SLUG, AVA.id, AVA);
  await writeCharacter(SLUG, BO.id, BO);
  dungeon.positions = { Ava: { gx: 2, gy: 2 }, Bo: { gx: 4, gy: 2 } };
  registerDungeon(SLUG, dungeon);
  await saveDungeon(SLUG, dungeon);
  await setTrackLocations(SLUG, null, dungeon.id);

  app.use('/api/campaigns', campaignsRouter);
  app.use('/api/compendium', compendiumRouter);
  app.use('/api/adventures', adventuresRouter);
  app.use('/api/campaigns', jukeboxRouter);
  app.use('/api/campaigns', sessionControlRouter);
  registerSocketHandlers();
  await new Promise<void>(r => httpServer.listen(0, '127.0.0.1', r));
  API = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

  // ── REST ──
  console.info('\nREST');
  let ava!: Session, bo!: Session; // eslint-disable-line prefer-const
  await check('lobby login returns the character', async () => {
    ava = await login('Ava', 'ava-pw');
    bo = await login('Bo', 'bo-pw');
    assert.equal(ava.characterId, AVA.id);
    assert.equal(bo.characterId, BO.id);
  });

  await check('party list and a single character are readable, without passwords in the list', async () => {
    const list = await http('GET', `/campaigns/${SLUG}/party`);
    const names = (list.json as Character[]).map(c => c.name).sort();
    assert.deepEqual(names, ['Ava', 'Bo']);
    assert.ok((list.json as Character[]).every(c => !('password' in c)));
    const one = await http('GET', `/campaigns/${SLUG}/party/${BO.id}`);
    assert.equal((one.json as Character).name, 'Bo');
  });

  await check('the host can see a game password is set', async () => {
    assert.equal(await hasGamePassword(), true);
  });

  const png = (await sharp({ create: { width: 64, height: 64, channels: 3, background: '#884422' } }).png().toBuffer()).toString('base64');
  let newId = 'fixture-cara';
  await check('creation: portrait upload before the character exists, then the character itself', async () => {
    const up = await uploadPortrait(undefined, newId, png);
    assert.equal(up.status, 200, JSON.stringify(up.json));
    const track = await http('POST', `/campaigns/${SLUG}/party/${newId}/storyboard-music`, { name: 'Theme', ext: 'mp3', base64: 'AA==', gamePassword: GAME_PASSWORD });
    assert.equal(track.status, 200, JSON.stringify(track.json));
    const storyboardMusic = (track.json as { music: { url: string; name: string } }).music;
    newId = await createCharacter({
      id: newId, name: 'Cara', password: 'cara-pw', species: 'Human', background: 'Soldier', class: 'Fighter',
      stats, skillProficiencies: ['Athletics'], spells: [], spellSources: {}, inventory: [], level: 1, proficiencyBonus: 2,
      portraitPath: `party/${newId}/portrait.jpg`, tokenPath: `party/${newId}/token.png`, backstory: '', campaignId: SLUG, storyboardMusic,
    });
    const cara = await login('Cara', 'cara-pw');
    assert.equal(cara.characterId, newId);
    assert.deepEqual((await fresh(newId)).storyboardMusic, storyboardMusic, 'the creation track was not kept');
  });

  await check("a player can replace their own character's portrait", async () => {
    const r = await uploadPortrait(ava, AVA.id, png);
    assert.equal(r.status, 200, JSON.stringify(r.json));
  });

  await check('storyboard music: a character owns theirs, a game password owns the campaign one', async () => {
    const song = { name: 'Theme', ext: 'ogg', base64: Buffer.from('ogg-bytes').toString('base64') };
    const charUrl = `/campaigns/${SLUG}/party/${AVA.id}/storyboard-music`;
    assert.equal((await http('POST', charUrl, song, { 'x-character-token': bo.token! })).status, 401, "Bo set Ava's track");
    assert.equal((await http('POST', `/campaigns/${SLUG}/party/fixture-nobody/storyboard-music`, song)).status, 401, 'creation track without the game password');
    assert.equal((await http('POST', charUrl, { ...song, ext: 'exe' }, { 'x-character-token': ava.token! })).status, 400);
    const up = await http('POST', charUrl, song, { 'x-character-token': ava.token! });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    const music = (up.json as { music: { url: string; name: string } }).music;
    assert.deepEqual((await fresh(AVA.id)).storyboardMusic, music);
    const served = await fetch(`${API}${music.url}`);
    assert.equal(await served.text(), 'ogg-bytes');
    assert.equal((await http('DELETE', charUrl, undefined, { 'x-character-token': ava.token! })).status, 200);
    assert.equal((await fresh(AVA.id)).storyboardMusic, undefined, 'removed track still on the character');
    assert.equal((await fetch(`${API}${music.url}`)).status, 404, 'removed track still served');

    const gameUrl = `/campaigns/${SLUG}/storyboard-music`;
    assert.equal((await http('POST', gameUrl, song, { 'x-game-password': 'nope' })).status, 401);
    assert.equal((await http('POST', gameUrl, song, { 'x-game-password': GAME_PASSWORD })).status, 200);
    const stored = (await http('GET', gameUrl)).json as { music: { name: string } | null };
    assert.equal(stored.music?.name, 'Theme');
    assert.equal((await http('DELETE', gameUrl, undefined, { 'x-game-password': GAME_PASSWORD })).status, 200);
    assert.deepEqual((await http('GET', gameUrl)).json, { music: null });
  });

  await check('creation AI tools answer (stubbed)', async () => {
    const r = await http('POST', `/campaigns/${SLUG}/party/backstory-check`, {
      name: 'Cara', species: 'Human', background: 'Soldier', characterClass: 'Fighter', backstory: 'A soldier.', gamePassword: GAME_PASSWORD,
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  });

  await check('admin-only deletes work with the admin token', async () => {
    const a = await http('DELETE', '/compendium/__no-such-module__', undefined, await adminHeaders());
    assert.ok(a.status !== 401 && a.status !== 403, `compendium delete refused: ${a.status}`);
    const b = await http('DELETE', '/adventures/__no-such-adventure__', undefined, await adminHeaders());
    assert.ok(b.status !== 401 && b.status !== 403, `adventure delete refused: ${b.status}`);
  });

  // ── sockets, outside combat ──
  console.info('\nSocket — session & exploration');
  const sa = await connectAs(ava);
  const sb = await connectAs(bo);

  await check('on SaaS, only the account that created the game starts its session', async () => {
    activeSessions.delete(SLUG);
    await writeWorldMeta(SLUG, { id: SLUG, name: 'Auth Test', campaignDir: SLUG, type: 'campaign', gamePassword: GAME_PASSWORD, ownerUserId: 'someone-else' });
    process.env.DEPLOY_TARGET = 'saas';
    try {
      const signedOut = await fetch(`${API}/api/campaigns/${SLUG}/session/start`, { method: 'POST' });
      assert.equal(signedOut.status, 403);
      assert.deepEqual(await (await fetch(`${API}/api/campaigns/${SLUG}/session/control`)).json(), { owner: false });
    } finally {
      delete process.env.DEPLOY_TARGET;
      await writeWorldMeta(SLUG, { id: SLUG, name: 'Auth Test', campaignDir: SLUG, type: 'campaign', gamePassword: GAME_PASSWORD });
    }
    assert.ok(!activeSessions.has(SLUG), 'a stranger started the session');
  });

  await check('on desktop, the host machine starts the session', async () => {
    clear();
    activeSessions.delete(SLUG);
    assert.equal((await fetch(`${API}/api/campaigns/${SLUG}/session/start`, { method: 'POST' })).status, 200);
    await waitFor('session:state true', () => got('Bo', 'session:state', a => a[0] === true));
  });

  await check('chat reaches the table under the sender\'s name', async () => {
    clear();
    sa.emit('chat:message', { text: 'Hello table', senderName: 'Ava' });
    await waitFor('Bo sees it', () => got('Bo', 'chat:message', a => (a[0] as { text: string }).text === 'Hello table'));
    const line = inbox.Bo!.find(r => r.ev === 'chat:message' && (r.args[0] as { text: string }).text === 'Hello table')!.args[0] as { senderName: string };
    assert.equal(line.senderName, 'Ava');
  });

  await check('notes are shared', async () => {
    clear();
    sa.emit('note:add', { text: 'Buy rope', authorName: 'Ava' });
    await waitFor('Bo gets the note', () => got('Bo', 'note:added'));
  });

  await check('a player moves their own token', async () => {
    clear();
    sa.emit('token:move', { tokenId: 'Ava', gx: 3, gy: 3 });
    await waitFor('Bo sees Ava move', () => got('Bo', 'token:moved', a => (a[0] as { tokenId: string; gx: number }).tokenId === 'Ava' && (a[0] as { gx: number }).gx === 3));
  });

  await check('a player opens a door', async () => {
    sa.emit('door:toggle', { campaignId: SLUG, doorId: 'door-1', characterName: 'Ava' });
    await waitFor('door open', () => dungeon.entities.find(e => e.id === 'door-1')?.doorState === 'open');
  });

  await check('equipment, inventory moves and tactics save', async () => {
    sa.emit('character:equipment:update', { characterId: AVA.id, slot: 'mainHand', itemId: 'ava-dagger' });
    await waitFor('dagger equipped', async () => (await fresh(AVA.id)).equipment?.mainHand === 'ava-dagger');
    sa.emit('character:inventory:move', { characterId: AVA.id, itemId: 'ava-potion', toContainerId: 'ava-pouch' });
    await waitFor('potion in pouch', async () => ((await fresh(AVA.id)).inventory?.find(i => i.id === 'ava-pouch') as { contents?: { id: string }[] })?.contents?.some(i => i.id === 'ava-potion') ?? false);
    sa.emit('character:inventory:move', { characterId: AVA.id, itemId: 'ava-potion', toContainerId: null });
    await waitFor('potion back out', async () => (await fresh(AVA.id)).inventory?.some(i => i.id === 'ava-potion') ?? false);
    sa.emit('character:tactics:update', { characterId: AVA.id, tactics: [], aiControlled: false });
    await waitFor('tactics echoed', () => got('Ava', 'character:tactics:update'));
  });

  await check('drinking a potion heals', async () => {
    clear();
    sb.emit('consumable:used', { characterId: BO.id, itemId: 'bo-potion' });
    await waitFor('heal result', () => got('Bo', 'consumable:heal:result'));
    assert.ok(((await fresh(BO.id)).currentHp ?? 0) > 3);
  });

  await check('goals: save, fetch, delete', async () => {
    clear();
    sa.emit('goal:save', { characterId: AVA.id, tier: 'short' as GoalTier, description: 'Find the tome' });
    await waitFor('goal saved', () => got('Ava', 'goals:update', a => (a[0] as { goals: { description: string }[] }).goals.some(g => g.description === 'Find the tome')));
    const saved = (inbox.Ava!.filter(r => r.ev === 'goals:update').at(-1)!.args[0] as { goals: { id: string; description: string }[] }).goals.find(g => g.description === 'Find the tome')!;
    clear();
    sa.emit('goals:fetch', { characterId: AVA.id });
    await waitFor('goals fetched', () => got('Ava', 'goals:update'));
    clear();
    sa.emit('goal:delete', { characterId: AVA.id, id: saved.id });
    await waitFor('goal deleted', () => got('Ava', 'goals:update', a => !(a[0] as { goals: { id: string }[] }).goals.some(g => g.id === saved.id)));
  });

  await check('ability checks and saves roll', async () => {
    clear();
    sa.emit('roll:check', { campaignId: SLUG, characterId: AVA.id, stat: 'int', skill: 'Arcana' });
    await waitFor('check result', () => got('Ava', 'roll:result'));
    clear();
    sa.emit('roll:save', { campaignId: SLUG, characterId: AVA.id, stat: 'dex' });
    await waitFor('save result', () => got('Ava', 'roll:result'));
  });

  await check('an exploration spell spends a slot', async () => {
    sa.emit('spell:cast:exploration', { campaignId: SLUG, characterId: AVA.id, spellName: 'Sleep' });
    await waitFor('slot spent', async () => ((await fresh(AVA.id)).spellSlotsUsed?.[0] ?? 0) === 1);
  });

  await check('a long rest restores slots', async () => {
    clear();
    sa.emit('rest:open');
    await waitFor('rest poll opens', () => got('Ava', 'poll:open'));
    const pollId = ((inbox['Ava'] ?? []).find(r => r.ev === 'poll:open')!.args[0] as { id: string }).id;
    sa.emit('poll:vote', { pollId, option: 'answer', payload: { resting: true, restType: 'long', hitDiceSpent: 0 } });
    sb.emit('poll:vote', { pollId, option: 'answer', payload: { resting: true, restType: 'long', hitDiceSpent: 0 } });
    await waitFor('rest result for Ava', () => got('Ava', 'rest:result', a => (a[0] as { characterId: string; resting: boolean }).characterId === AVA.id), 15000);
    assert.equal((await fresh(AVA.id)).spellSlotsUsed?.[0] ?? 0, 0);
  });

  await check('level-up: Ava takes Wizard 2 (Scholar Expertise + 2 spellbook spells, more HP)', async () => {
    const before = await fresh(AVA.id);
    const r = await levelUp(sa, ava, 'Wizard', { 'expertise:2:0': ['Arcana'], spells: ['Shield', 'Thunderwave'], prepare: ['Shield'] });
    assert.ok(r.ok, r.error);
    const after = await fresh(AVA.id);
    assert.deepEqual(after.classes, [{ class: 'Wizard', level: 2 }]);
    assert.equal(after.level, 2);
    assert.ok((after.maxHp ?? 0) > (before.maxHp ?? 0));
    assert.deepEqual(after.expertiseSkills, ['Arcana']);
    assert.ok(after.spellbook?.includes('Shield') && after.spellbook.includes('Thunderwave'), 'both into the book');
    assert.ok(after.spells?.includes('Shield') && !after.spells.includes('Thunderwave'), 'the one prepared');
    assert.equal(after.spellSources?.['Shield'], 'Wizard');
  });

  // ── combat ──
  console.info('\nSocket — combat');
  await check('walking up to the goblin starts a fight with both players', async () => {
    clear();
    // Moves stay inside sight range (20 cells) — farther drops are refused.
    sa.emit('token:move', { tokenId: 'Ava', gx: 20, gy: 4 });
    sb.emit('token:move', { tokenId: 'Bo', gx: 22, gy: 5 });
    await waitFor('Bo in a fight', () => got('Bo', 'combat:state', a => a[0] === true));
    await waitFor('fight has a turn order', () => !!fightOf(SLUG, 'Bo')?.turnOrder.length, 15000);
    await waitFor('Ava in the same fight', () => fightOf(SLUG, 'Ava') === fightOf(SLUG, 'Bo'), 15000);
  });

  const refill = (id: string) => fightOf(SLUG, id)?.findParticipant(id)?.refillResources();

  await check('a weapon attack resolves', async () => {
    clear();
    refill(BO.id);
    const sword = (await fresh(BO.id)).inventory!.find(i => i.id === 'bo-sword')!;
    sb.emit('combat:attack', { attackerId: BO.id, attackerName: 'Bo', targetId: 'goblin', weapon: sword as never });
    await waitFor('attack result', () => got('Bo', 'combat:attack:result'));
  });

  await check('a spell resolves and spends a slot', async () => {
    refill(AVA.id);
    const mm = findSpell('Magic Missile')!;
    sa.emit('combat:spell:cast', { casterId: AVA.id, casterName: 'Ava', spell: mm, slotLevel: 1, targetIds: ['goblin'] });
    await waitFor('slot spent', async () => ((await fresh(AVA.id)).spellSlotsUsed?.[0] ?? 0) === 1);
  });

  await check('Second Wind, Disengage and Dodge spend their resources', async () => {
    clear();
    refill(BO.id);
    sb.emit('combat:ability:use', { casterId: BO.id, casterName: 'Bo', abilityKey: 'secondWind' });
    await waitFor('Second Wind spent', async () => ((await fresh(BO.id)).resourceUses?.['secondWind'] ?? 2) < 2);
    sb.emit('combat:disengage', { actorId: BO.id });
    await waitFor('disengaging', () => !!fightOf(SLUG, BO.id)?.findParticipant(BO.id)?.disengaging);
    refill(AVA.id);
    sa.emit('combat:standardAction:used', { actorId: AVA.id, key: 'dodge' });
    await waitFor('Ava action spent', () => fightOf(SLUG, AVA.id)?.findParticipant(AVA.id)?.actionsRemaining === 0);
  });

  await check('a player changes their own elevation', async () => {
    clear();
    sa.emit('combat:elevation:set', { targetId: AVA.id, elevationFt: 10 });
    await waitFor('elevation broadcast', () => got('Bo', 'combat:elevation:update', a => (a[0] as { elevationFt: number }).elevationFt === 10));
  });

  await check('Grapple then Release', async () => {
    sb.emit('token:move', { tokenId: 'Bo', gx: 24, gy: 5 }); // into reach of the goblin at (25,5)
    await waitFor('Bo adjacent', () => dungeon.positions?.Bo?.gx === 24);
    refill(BO.id);
    const unarmed = { id: 'unarmed-strike', name: 'Unarmed Strike', description: '', quantity: 1, type: 'weapon', damage: '1', damageType: 'bludgeoning', attackBonus: 0, range: 5, properties: ['simple'], isFinesse: false };
    sb.emit('combat:attack', { attackerId: BO.id, attackerName: 'Bo', targetId: 'goblin', weapon: unarmed as never, unarmedMode: 'grapple' });
    const held = () => fightOf(SLUG, BO.id)?.findCreature('goblin')?.conditions.find(c => c.name === 'Grappled')?.grappledBy;
    await waitFor('goblin grappled by Bo', () => held() === BO.id);
    sb.emit('combat:grapple:release', { grapplerId: BO.id, targetId: 'goblin' });
    await waitFor('released', () => held() === undefined);
  });

  await check('Action Surge: a free second action, once a turn, on your own turn', async () => {
    clear();
    const f = fightOf(SLUG, BO.id)!;
    await waitFor("a player's turn", () => !!f.currentRound && !!f.currentActor?.isPlayer, 20000);
    if (f.currentActor!.id !== BO.id) {
      sb.emit('combat:ability:use', { casterId: BO.id, casterName: 'Bo', abilityKey: 'actionSurge' });
      await waitFor('refused off-turn', () => got('Bo', 'combat:attack:blocked'));
      sa.emit('combat:turn:end');
      await waitFor("Bo's turn", () => f.currentActor?.id === BO.id, 20000);
    }
    const bo = f.findParticipant(BO.id)!;
    const actionsBefore = bo.actionsRemaining;
    clear();
    sb.emit('combat:ability:use', { casterId: BO.id, casterName: 'Bo', abilityKey: 'actionSurge' });
    await waitFor('an extra action', () => bo.actionsRemaining === actionsBefore + 1);
    assert.equal((await fresh(BO.id)).resourceUses?.['actionSurge'], 0);
    sb.emit('combat:ability:use', { casterId: BO.id, casterName: 'Bo', abilityKey: 'actionSurge' });
    await waitFor('second surge refused', () => got('Bo', 'combat:attack:blocked'));
    assert.equal(bo.actionsRemaining, actionsBefore + 1);
  });

  await check('the current actor ends their turn', async () => {
    const f = fightOf(SLUG, BO.id)!;
    await waitFor("a player's turn", () => !!f.currentRound && !!f.currentActor?.isPlayer, 20000);
    const actor = f.currentActor!;
    const sock = actor.id === AVA.id ? sa : sb;
    sock.emit('combat:turn:end');
    await waitFor('turn moved on', () => f.currentActor?.id !== actor.id, 10000);
  });

  // ── refusals: what the auth migration must stop ──
  console.info('\nRefusals');
  const refusedAtHandshake = (auth: Record<string, unknown>) => new Promise<boolean>(resolve => {
    const s = connect(API, { transports: ['websocket'], forceNew: true, auth });
    s.on('connect', () => { s.close(); resolve(false); });
    s.on('connect_error', () => { s.close(); resolve(true); });
  });

  await check('no token, a wrong token, or a replaced token gets no game socket', async () => {
    assert.ok(await refusedAtHandshake({}), 'no auth at all');
    assert.ok(await refusedAtHandshake({ campaignId: SLUG, characterId: BO.id }), 'no token');
    assert.ok(await refusedAtHandshake({ campaignId: SLUG, characterId: BO.id, token: 'guess' }), 'wrong token');
    assert.ok(await refusedAtHandshake({ campaignId: SLUG, characterId: BO.id, token: ava.token }), "Ava's token for Bo");
    const oldToken = bo.token;
    bo = await login('Bo', 'bo-pw'); // a new login replaces the old token
    assert.ok(await refusedAtHandshake({ campaignId: SLUG, characterId: BO.id, token: oldToken }), 'replaced token');
    assert.ok(!(await refusedAtHandshake({ campaignId: SLUG, characterId: BO.id, token: bo.token })), 'the new token works');
  });

  await check('lobby login refuses a wrong password or game password', async () => {
    const wrong = await http('POST', `/campaigns/${SLUG}/party/auth`, { characterId: BO.id, password: 'nope', gamePassword: GAME_PASSWORD });
    assert.equal(wrong.status, 401);
    const wrongGame = await http('POST', `/campaigns/${SLUG}/party/auth`, { characterId: BO.id, password: 'bo-pw', gamePassword: 'nope' });
    assert.equal(wrongGame.status, 401);
  });

  await check('no password or token hash ever leaves the server', async () => {
    const one = (await http('GET', `/campaigns/${SLUG}/party/${BO.id}`)).json as Record<string, unknown>;
    const list = (await http('GET', `/campaigns/${SLUG}/party`)).json as Record<string, unknown>[];
    for (const c of [one, ...list]) for (const k of ['password', 'passwordHash', 'authTokenHash']) assert.ok(!(k in c), `${k} leaked`);
    const stored = await fresh(BO.id);
    assert.ok(stored.passwordHash && !stored.password, 'legacy plain-text password was not moved onto a hash at login');
  });

  await check('the game password is only readable by the admin', async () => {
    const open = (await http('GET', `/campaigns/${SLUG}/game-password`)).json as Record<string, unknown>;
    assert.deepEqual(open, { hasPassword: true });
    const admin = (await http('GET', `/campaigns/${SLUG}/game-password`, undefined, await adminHeaders())).json as Record<string, unknown>;
    assert.equal(admin.gamePassword, GAME_PASSWORD);
  });

  await check('settings, deleting the game and jukebox edits need the game password', async () => {
    const wrong = { 'x-game-password': 'nope' };
    assert.equal((await http('PUT', `/campaigns/${SLUG}/game-password`, { gamePassword: '' })).status, 401, 'password removed with none given');
    assert.equal((await http('PUT', `/campaigns/${SLUG}/game-password`, { gamePassword: '' }, wrong)).status, 401);
    assert.equal((await http('PUT', `/campaigns/${SLUG}/house-rules`, {}, wrong)).status, 401);
    assert.equal((await http('PUT', `/campaigns/${SLUG}/calendar`, { system: 'x' }, wrong)).status, 401);
    assert.equal((await http('DELETE', `/campaigns/${SLUG}`, {}, wrong)).status, 401);
    assert.equal((await http('DELETE', `/campaigns/${SLUG}/jukebox/battle`, undefined, wrong)).status, 401);
    assert.equal((await http('POST', `/campaigns/${SLUG}/jukebox/battle`, { name: 'x', ext: 'mp3', base64: 'AA==' }, wrong)).status, 401);
    assert.equal(await hasGamePassword(), true, 'a refused write changed the password');
    // The right game password and the admin token both get through (a bad calendar is a 400, past the check).
    assert.equal((await http('PUT', `/campaigns/${SLUG}/calendar`, { system: 'x' }, { 'x-game-password': GAME_PASSWORD })).status, 400);
    assert.equal((await http('PUT', `/campaigns/${SLUG}/calendar`, { system: 'x' }, await adminHeaders())).status, 400);
  });

  await check("a socket can't act as another character", async () => {
    clear();
    const sword = (await fresh(BO.id)).inventory!.find(i => i.id === 'bo-sword')!;
    refill(BO.id);
    sa.emit('combat:attack', { attackerId: BO.id, attackerName: 'Bo', targetId: 'goblin', weapon: sword });
    sa.emit('roll:check', { campaignId: SLUG, characterId: BO.id, stat: 'str', skill: 'Athletics' });
    sa.emit('goal:save', { characterId: BO.id, tier: 'short', description: 'Hijacked' });
    sa.emit('character:equipment:update', { characterId: BO.id, slot: 'mainHand', itemId: null });
    await sleep(800);
    assert.ok(!got('Ava', 'combat:attack:result') && !got('Bo', 'combat:attack:result'), 'attacked as Bo');
    assert.ok(!got('Ava', 'roll:result') && !got('Bo', 'roll:result'), 'rolled as Bo');
    assert.ok(!got('Ava', 'goals:update') && !got('Bo', 'goals:update'), "edited Bo's goals");
    assert.equal(fightOf(SLUG, BO.id)?.findParticipant(BO.id)?.actionsRemaining, 1, "spent Bo's action");
  });

  await check("a socket can't act in another campaign", async () => {
    clear();
    sa.emit('roll:check', { campaignId: 'some-other-campaign', characterId: AVA.id, stat: 'str', skill: 'Athletics' });
    await sleep(500);
    assert.ok(!got('Ava', 'roll:result'));
  });

  await check("a player can't move someone else's token or a creature", async () => {
    const boAt = { ...dungeon.positions!.Bo! };
    const gobAt = { ...dungeon.positions!.goblin! };
    sa.emit('token:move', { tokenId: 'Bo', gx: 10, gy: 1 });
    sa.emit('token:move', { tokenId: 'goblin', gx: 10, gy: 2 });
    await sleep(600);
    assert.deepEqual(dungeon.positions!.Bo, boAt);
    assert.deepEqual(dungeon.positions!.goblin, gobAt);
  });

  await check("chat is signed with the sender's own name; /admin is dev-only; condition add is gone", async () => {
    clear();
    sa.emit('chat:message', { text: 'I am Bo', senderName: 'Bo' });
    await waitFor('line arrives', () => got('Bo', 'chat:message', a => (a[0] as { text: string }).text === 'I am Bo'));
    const line = inbox.Bo!.find(r => r.ev === 'chat:message' && (r.args[0] as { text: string }).text === 'I am Bo')!.args[0] as { senderName: string };
    assert.equal(line.senderName, 'Ava');
    const before = (await fresh(AVA.id)).inventory?.length;
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production'; // api/.env runs local dev in development, where /admin is allowed
    sa.emit('chat:message', { text: '/admin [[ADD_INVENTORY_ITEM:Crown|shiny]]', senderName: 'Ava' });
    (sa as unknown as { emit: (ev: string, p: unknown) => void }).emit('combat:condition:add', { targetId: 'goblin', name: 'Stunned' });
    await sleep(600);
    process.env.NODE_ENV = env;
    assert.equal((await fresh(AVA.id)).inventory?.length, before, '/admin worked outside development');
    assert.ok(!fightOf(SLUG, BO.id)?.findCreature('goblin')?.conditions.some(c => c.name === 'Stunned'), 'condition:add still works');
  });

  await check('portraits and creation are protected', async () => {
    const theirs = await uploadPortrait(ava, BO.id, png);
    assert.equal(theirs.status, 401, "Ava replaced Bo's portrait");
    const noPw = await http('POST', `/campaigns/${SLUG}/party/portrait`, { charId: 'fixture-new', base64image: png });
    assert.equal(noPw.status, 401, 'new-character portrait without the game password');
    const overwrite = await http('POST', `/campaigns/${SLUG}/party`, { id: BO.id, name: 'Not Bo', password: 'x', gamePassword: GAME_PASSWORD });
    assert.equal(overwrite.status, 409, "creation overwrote Bo");
    const noGame = await http('POST', `/campaigns/${SLUG}/party`, { name: 'Dee', password: 'x' });
    assert.equal(noGame.status, 401);
    const tool = await http('POST', `/campaigns/${SLUG}/party/backstory-check`, { name: 'Dee', backstory: 'x' });
    assert.equal(tool.status, 401, 'AI creation tool without the game password');
  });

  await check('admin-only routes refuse without the admin token', async () => {
    assert.equal((await http('DELETE', '/compendium/__no-such-module__')).status, 401);
    assert.equal((await http('DELETE', '/adventures/__no-such-adventure__')).status, 401);
    assert.equal((await http('POST', `/campaigns/${SLUG}/session/process`)).status, 404, 'session/process should be gone');
  });

  await check('level-up refuses bad picks and too little XP', async () => {
    const fight = fightOf(SLUG, AVA.id); // level-up is refused mid-fight; end the one the combat section left running
    if (fight) unregisterFight(SLUG, fight);
    const tooSoon = await levelUp(sa, ava, 'Wizard', {});
    assert.ok(!tooSoon.ok && /XP/.test(tooSoon.error ?? ''), `expected an XP refusal, got ${JSON.stringify(tooSoon)}`);
    await writeCharacter(SLUG, AVA.id, { ...(await fresh(AVA.id)), xp: 900 });
    const missing = await levelUp(sa, ava, 'Wizard', {});
    assert.ok(!missing.ok && /missing/.test(missing.error ?? ''), JSON.stringify(missing));
    const bogus = await levelUp(sa, ava, 'Wizard', { subclass: ['Champion'] });
    assert.ok(!bogus.ok && /isn't an option/.test(bogus.error ?? ''), JSON.stringify(bogus));
    const extra = await levelUp(sa, ava, 'Wizard', { subclass: ['Evoker'], 'spell:Evocation Savant:3': ['Magic Missile', 'Burning Hands'], spells: ['Sleep', 'Shield'], feat: ['Grappler'] });
    assert.ok(!extra.ok, 'a feat at Wizard 3 was accepted');
    assert.equal((await fresh(AVA.id)).level, 2, 'a refused level-up changed the character');
  });

  await check('outside a session, game actions are refused with a reason', async () => {
    clear();
    activeSessions.delete(SLUG);
    sa.emit('roll:check', { campaignId: SLUG, characterId: AVA.id, stat: 'int', skill: 'Arcana' });
    await waitFor('blocked notice', () => got('Ava', 'combat:attack:blocked', a => /No session/.test((a[0] as { reason: string }).reason)));
    assert.ok(!got('Ava', 'roll:result'));
    const r = await levelUp(sa, ava, 'Wizard', {});
    assert.ok(!r.ok && /No session/.test(r.error ?? ''), JSON.stringify(r));
    activeSessions.set(SLUG, 'restored');
  });

  sa.disconnect();
  sb.disconnect();
}

main()
  .catch(err => { results.push({ name: 'harness', ok: false, err: (err as Error).stack ?? String(err) }); })
  .finally(async () => {
    await deleteCampaign(SLUG).catch(() => {});
    const failed = results.filter(r => !r.ok);
    console.info(`\n${results.length - failed.length}/${results.length} passed`);
    for (const f of failed) console.info(`FAILED: ${f.name}\n  ${f.err}`);
    process.exit(failed.length ? 1 : 0);
  });
