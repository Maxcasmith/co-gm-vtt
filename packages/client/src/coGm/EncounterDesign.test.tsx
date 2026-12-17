// Encounter Design (docs/CO-GM.md): the encounter on the left — its purse, name, creatures and how many — and the
// creature open on the right, bought out of its own purse (a boss out of the boss pool), its pieces written by hand or
// by the AI, its token picture uploaded or drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BOSS_BRICKS, priceGmUnit, unitAttacks, weightsOf, type EnemyStatBlock, type GmEncounter, type GmPartyMeasure, type GmUnit } from 'shared';
// The crop modal draws on a <canvas> jsdom hasn't got: a stand-in that hands back a cropped picture.
vi.mock('../character-creation/ImageCropModal.tsx', () => ({
  default: ({ file, onConfirm }: { file: File | null; onConfirm: (b: string) => void }) => (file ? <button type="button" onClick={() => onConfirm('Y3JvcHBlZA==')}>Use Crop</button> : null),
}));
import EncounterDesign from './EncounterDesign.tsx';
import { useEncounterDesign } from './useEncounterDesign.ts';
import { SEARCH_PAUSE_MS } from './MonsterSearch.tsx';

const zero = Object.fromEntries(BOSS_BRICKS.map(b => [b, 0]));
const block = (name: string, extra: Partial<EnemyStatBlock> = {}) => ({
  id: name, name, hp: 11, ac: 13, cr: 0.5, speed: 30, size: 'Medium', stats: { str: 12, dex: 14, con: 12, int: 8, wis: 10, cha: 8 },
  attacks: [{ name: 'Spear', bonus: 4, damage: '1d6+2', damageType: 'Piercing', range: 5 }], ...extra,
}) as EnemyStatBlock;
const tyrant = block('The Gutter Tyrant', {
  isBoss: true,
  setbacks: [{ name: 'Plague Frenzy', line: 'It foams.', idea: 'It attacks with advantage.', commands: [{ when: 'now', effect: { advantage: true } }, { when: 'on_hit', effect: { bonusDamage: 'Poison' } }] }],
} as Partial<EnemyStatBlock>);
const raiders: GmUnit = { id: 'u1', count: 3, rank: 'regular', role: 'Infantry', base: block('Raider'), upgrades: { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 } };
const SAVED: GmEncounter = { id: 'ambush', name: 'Ambush at the ford', difficulty: 'high', party: { kind: 'all' }, units: [raiders] };
/** The party the browser prices against (api GET gm/encounters/party), and the budget line the shared math gives a unit. */
const PARTY: GmPartyMeasure = { measure: { size: 2, hp: 60, heroHp: 30, ac: 15, hit: 5, save: 3, dpr: 20, damageTypes: { Slashing: 1 } }, pool: 600, inflicts: ['Prone'] };
const budgetLine = (u: GmUnit) => { const p = priceGmUnit(u, PARTY, 'high'); return `Creature budget: ${p.budget - p.spent}`; };
const unitPrice = (id: string) => ({ budget: 30, spent: 18, next: { hp: 2, ac: 3, hit: 3, dmg: 2, actions: 4 }, numbers: { hp: 15, ac: 13, hit: 4, dc: 12, attacks: 1, round: 6 }, cr: 0.5, id });

let calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
const reply = (url: string, method: string, body?: { encounter?: GmEncounter; draft?: { boss: EnemyStatBlock } }) => {
  if (method === 'DELETE') return { ok: true };
  if (url.includes('/gm/encounters/party')) return PARTY;
  if (url.endsWith('/gm/bosses/parties')) return [{ track: 'blue', members: ['Aria', 'Bex'] }];
  if (url.endsWith('/gm/bosses/tyrant')) return { boss: tyrant, bought: { ...zero, setback: 1 }, party: { kind: 'all' } };
  if (url.endsWith('/gm/bosses/ai')) return { boss: { ...body!.draft!.boss, loot: { name: 'Gutter Crown', base: 'Mace', damage: '1d6', description: 'x' } } };
  if (url.endsWith('/gm/bosses')) return [{ id: 'tyrant', name: 'The Gutter Tyrant', cr: 7 }];
  if (url.endsWith('/gm/encounters/price')) {
    const units = Object.fromEntries(body!.encounter!.units.map(u => [u.id, u.boss ? { ...unitPrice(u.id), budget: 900, spent: 950, boss: { pool: 900, spent: 950, left: -50, refund: 0, spentOn: zero, next: Object.fromEntries(BOSS_BRICKS.map(b => [b, 50])), numbers: {}, cr: 7, partySize: 2 } } : unitPrice(u.id)]));
    return { price: { budget: 120, spent: 140, lands: 'deadly', partySize: 2, units }, bosses: {} };
  }
  if (url.endsWith('/gm/encounters/ai')) return { encounter: { ...body!.encounter!, units: [{ ...raiders, id: 'g1', count: 4, base: block('Reed Cutter') }] } };
  if (url.endsWith('/gm/encounters/ai/unit')) return { unit: { ...raiders, id: 'u1', count: 3, role: 'Brute', base: block('Ford Warden'), upgrades: { hp: 2, ac: 0, hit: 1, dmg: 0, actions: 0 } } };
  if (url.endsWith('/gm/encounters/portrait')) return { url: '/api/campaigns/vale/gm/uploads/drawn.webp' };
  if (url.endsWith('/gm/encounters/ambush')) return SAVED;
  if (url.endsWith('/gm/encounters') && method === 'POST') return { id: body!.encounter!.id || 'new-id' };
  if (url.endsWith('/gm/encounters')) return [{ id: 'ambush', name: 'Ambush at the ford', difficulty: 'high', units: 3 }];
  if (url.includes('/gm/monsters?q=')) return [{ key: 'Humanoid/Medium/bog-goblin', name: 'Bog Goblin', cr: 0.25, type: 'Humanoid', size: 'Small' }];
  if (url.endsWith('/gm/monsters/Humanoid/Medium/bog-goblin')) return { template: 'Humanoid/Medium/bog-goblin', rank: 'minion', role: 'Skirmisher', base: block('Bog Goblin', { portraitSrc: '/api/creatures/goblin.jpg' }) };
  if (url.includes('/gm/unit-types/')) {
    const role = url.split('/').pop()!;
    return { base: block(`New ${role}`, { role: role as never, attacks: [{ name: `${role} Strike`, bonus: 3, damage: '1d8', range: 5 }], actions: [{ id: 'act', kind: 'aoe', name: `${role} Burst`, range: 30 } as never] }) };
  }
  if (url.endsWith('/gm/uploads')) return { file: 'up.webp', url: '/api/campaigns/vale/gm/uploads/up.webp' };
  return {};
};
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    return Promise.resolve(new Response(JSON.stringify(reply(url, method, body)), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

/** Encounter Design as the game page holds it: the page owns its state. */
function Design({ ai, onSaved }: { ai: { encounters: boolean; portraits: boolean }; onSaved: () => void }) {
  const d = useEncounterDesign('vale', 'web');
  return <EncounterDesign campaignId="vale" platform="web" d={d} ai={ai} onSaved={onSaved} />;
}
const open = (ai = { encounters: false, portraits: false }, onSaved = () => {}) => render(<Design ai={ai} onSaved={onSaved} />);
const posted = (path: string) => calls.filter(c => c.method === 'POST' && c.url.endsWith(path));
const left = () => screen.getByRole('region', { name: 'Encounter' });
const right = () => screen.getByRole('region', { name: 'Creature' });
/** Loads the saved encounter and opens its raiders. */
const openSaved = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole('option', { name: 'Ambush at the ford' });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Load encounter' }), 'ambush');
  await user.click(await screen.findByRole('button', { name: /^Raider/ }));
};

describe('the encounter column', () => {
  it('starts New with no monsters; Add puts a blank one in the list and opens it', async () => {
    const user = userEvent.setup();
    open();
    expect(screen.getByRole('combobox', { name: 'Load encounter' })).toHaveValue('');
    expect(within(left()).getByText('No monsters yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await within(left()).findByRole('button', { name: /^New monster/ })).toBeTruthy();
    expect(within(right()).getByRole('textbox', { name: 'Name' })).toHaveValue('New monster');
  });

  it('loads a saved one: its name, and each creature with how many right beside it', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    expect(screen.getByRole('textbox', { name: 'Encounter name' })).toHaveValue('Ambush at the ford');
    expect(within(left()).getByRole('spinbutton', { name: 'How many Raider' })).toHaveValue(3);
    expect(screen.getByRole('combobox', { name: 'Difficulty' })).toHaveValue('high');
  });

  it('calculates its budget against the party picked, going over shown', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    await screen.findByRole('option', { name: 'Blue group (Aria, Bex)' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Price against' }), 'blue');
    await user.click(screen.getByRole('button', { name: 'Calculate Budget' }));
    const bar = await screen.findByRole('status', { name: 'Encounter budget' });
    expect(bar).toHaveTextContent('Encounter budget: 120');
    expect(bar).toHaveTextContent('Over by 20');
    expect(screen.getByText('Plays as Deadly for 2 heroes')).toBeTruthy();
    expect(posted('/gm/encounters/price')[0]!.body!.encounter).toMatchObject({ party: { kind: 'group', track: 'blue' }, difficulty: 'high' });
  });

  it('saves and deletes, telling the sidebar each time', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    open(undefined, onSaved);
    await openSaved(user);
    await user.click(screen.getByRole('button', { name: 'Save Encounter' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(posted('/gm/encounters')[0]!.body!.encounter).toMatchObject({ id: 'ambush', units: [{ id: 'u1', count: 3 }] });
    await user.click(screen.getByRole('button', { name: 'Delete Encounter' }));
    await waitFor(() => expect(calls.some(c => c.method === 'DELETE' && c.url.endsWith('/gm/encounters/ambush'))).toBe(true));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(within(left()).getByText('No monsters yet')).toBeTruthy();
  });
});

describe('the creature column', () => {
  it("prices the draft against its own purse as it's edited, without touching the encounter's; Save Creature reprices both", async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    expect(screen.queryByRole('button', { name: /^Price/ })).toBeNull();
    await user.click(within(right()).getByRole('button', { name: 'Buy HP' }));
    expect(within(right()).getByLabelText('HP bought').textContent).toBe('1');
    expect(await within(right()).findByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine({ ...raiders, upgrades: { ...raiders.upgrades, hp: 1 } }));
    expect(posted('/gm/encounters/price')).toHaveLength(0); // priced in the browser, no request
    expect(screen.queryByRole('status', { name: 'Encounter budget' })).toBeNull();
    // How many is the list's: saving the creature open keeps it.
    fireEvent.change(within(left()).getByRole('spinbutton', { name: 'How many Raider' }), { target: { value: '5' } });
    expect(within(right()).queryByRole('spinbutton', { name: /How many/ })).toBeNull();
    await user.click(within(right()).getByRole('button', { name: 'Save Creature' }));
    expect(await screen.findByRole('status', { name: 'Encounter budget' })).toBeTruthy();
    expect(within(left()).getByRole('spinbutton', { name: 'How many Raider' })).toHaveValue(5);
    expect(posted('/gm/encounters/price').at(-1)!.body!.encounter).toMatchObject({ units: [{ count: 5, upgrades: { hp: 1 } }] });
  });

  it("shows its attacks fitted to the party, and plays them as written once the GM changes one", async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    const fitted = unitAttacks(raiders, PARTY, 'high');
    expect(await within(right()).findByRole('spinbutton', { name: 'Spear to hit' })).toHaveValue(fitted.attacks[0]!.bonus);
    expect(within(right()).getByRole('spinbutton', { name: 'Attacks per turn' })).toHaveValue(fitted.multiattack);
    expect(within(right()).queryByRole('button', { name: 'Fit to Party' })).toBeNull();
    const set = (name: string, value: string) => fireEvent.change(within(right()).getByRole('spinbutton', { name }), { target: { value } });
    set('Spear to hit', '7');
    set('Spear damage dice', '2');
    await user.selectOptions(within(right()).getByRole('combobox', { name: 'Spear damage die' }), '8');
    set('Spear damage bonus', '-');  // half typed: nothing happens yet
    set('Spear damage bonus', '3');
    set('Attacks per turn', '2');
    await user.click(within(right()).getByRole('button', { name: 'Add damage type to Spear' }));
    await user.selectOptions(within(right()).getByRole('combobox', { name: 'Spear damage 2 type' }), 'Cold');
    const { hit, dmg } = weightsOf(raiders.base);
    const attack = { name: 'Spear', bonus: 7, damage: '2d8+3', damageType: 'Piercing', range: 5, extra: [{ damage: '1d6', damageType: 'Cold' }] };
    const written: GmUnit = { ...raiders, written: true, attackWeights: { hit, dmg }, base: { ...raiders.base, attacks: [attack], multiattack: 2 } };
    expect(within(right()).getByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine(written));
    expect(priceGmUnit(written, PARTY, 'high').budget).toBe(priceGmUnit(raiders, PARTY, 'high').budget); // stronger costs more; it never pays for itself
    expect(priceGmUnit(written, PARTY, 'high').spent).toBeGreaterThan(priceGmUnit(raiders, PARTY, 'high').spent);
    await user.click(within(right()).getByRole('button', { name: 'Save Creature' }));
    await waitFor(() => expect(posted('/gm/encounters/price').at(-1)!.body!.encounter).toMatchObject({ units: [{ written: true, base: { multiattack: 2, attacks: [attack] } }] }));
    // Dropping its own type leaves the other as its own.
    await user.click(within(right()).getByRole('button', { name: 'Remove Spear damage 1' }));
    expect(within(right()).getByRole('combobox', { name: 'Spear damage type' })).toHaveValue('Cold');
    await user.click(within(right()).getByRole('button', { name: 'Fit to Party' }));
    expect(within(right()).getByRole('spinbutton', { name: 'Spear to hit' })).toHaveValue(fitted.attacks[0]!.bonus);
    expect(within(right()).getByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine(raiders));
  });

  it('a new name alone leaves its attacks fitted', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    await user.type(await within(right()).findByRole('textbox', { name: 'Attack 1 name' }), ' Thrust');
    await user.click(within(right()).getByRole('button', { name: 'Save Creature' }));
    await waitFor(() => expect(posted('/gm/encounters/price')).toHaveLength(1));
    const [u] = (posted('/gm/encounters/price')[0]!.body!.encounter as GmEncounter).units;
    expect(u!.written).toBeUndefined();
    expect(u!.base.attacks).toEqual([{ ...raiders.base.attacks[0], name: 'Spear Thrust' }]);
  });

  it('a unit type sets its moves and stats; its name and look stay', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    await user.selectOptions(within(right()).getByRole('combobox', { name: 'Unit type (moves and stats)' }), 'Brute');
    expect(await within(right()).findByRole('textbox', { name: 'Attack 1 name' })).toHaveValue('Brute Strike');
    expect(within(right()).getByText('Brute Burst (aoe)')).toBeTruthy();
    expect(within(right()).getByRole('textbox', { name: 'Name' })).toHaveValue('Raider');
  });

  it('searches the bestiary only past 2 plain letters and a pause, and a pick fills the creature', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    const search = within(right()).getByRole('searchbox', { name: 'Pre-made monster' });
    await user.type(search, 'g');
    expect(within(right()).getByText('Type at least 2 letters')).toBeTruthy();
    await user.type(search, '<');
    expect(within(right()).getByText('Letters, numbers, spaces, apostrophes and hyphens only')).toBeTruthy();
    await user.clear(search);
    await user.type(search, 'gob');
    expect(calls.some(c => c.url.includes('/gm/monsters?q='))).toBe(false); // not until typing pauses
    await user.click(await within(right()).findByRole('button', { name: 'Bog Goblin (CR 1/4, Small Humanoid)' }, { timeout: SEARCH_PAUSE_MS * 5 }));
    expect(calls.filter(c => c.url.includes('/gm/monsters?q='))).toHaveLength(1);
    expect(calls.find(c => c.url.includes('/gm/monsters?q='))!.url).toMatch(/q=gob$/);
    await waitFor(() => expect(within(right()).getByRole('textbox', { name: 'Name' })).toHaveValue('Bog Goblin'));
    expect(within(right()).getByRole('combobox', { name: 'Rank' })).toHaveValue('minion');
    expect(within(right()).getByRole('img', { name: 'Bog Goblin token' })).toBeTruthy();
  });

  it('takes a token picture from a click on its square, cropped, and draws one only with the Images switch on', async () => {
    const user = userEvent.setup();
    open({ encounters: false, portraits: true });
    await openSaved(user);
    expect(within(right()).getByText('+ Token')).toBeTruthy();
    await user.upload(within(right()).getByLabelText('Token picture'), new File(['x'], 'raider.png', { type: 'image/png' }));
    await user.click(within(right()).getByRole('button', { name: 'Use Crop' }));
    expect(await within(right()).findByRole('img', { name: 'Raider token' })).toHaveAttribute('src', expect.stringContaining('/gm/uploads/up.webp'));
    expect(posted('/gm/uploads')[0]!.body).toEqual({ base64image: 'Y3JvcHBlZA==' });
    const draw = within(right()).getByRole('button', { name: 'AI: Draw Token' });
    expect(draw).toBeDisabled(); // nothing to draw it from yet
    await user.type(within(right()).getByRole('textbox', { name: 'Appearance' }), 'a mud-caked raider');
    await user.click(draw);
    await waitFor(() => expect(within(right()).getByRole('img', { name: 'Raider token' })).toHaveAttribute('src', expect.stringContaining('drawn.webp')));
    expect(posted('/gm/encounters/portrait')[0]!.body).toEqual({ name: 'Raider', appearance: 'a mud-caked raider', isBoss: false });
  });

  it('offers no AI with the switches off', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    await user.click(within(right()).getByRole('checkbox', { name: /Is boss/ }));
    expect(within(right()).queryByRole('button', { name: /^AI:/ })).toBeNull();
  });
});

describe('a boss', () => {
  it('is one of it, bought from the boss pool, and may be several unit types at once', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    await user.click(within(right()).getByRole('checkbox', { name: /Is boss/ }));
    expect(within(right()).queryByRole('button', { name: 'Buy Damage' })).toBeNull(); // its attacks are written, not bought in steps
    await user.click(within(right()).getByRole('button', { name: 'Buy Setback' }));
    await user.click(within(right()).getByRole('checkbox', { name: 'Brute' }));
    expect(await within(right()).findByRole('textbox', { name: 'Attack 2 name' })).toHaveValue('Brute Strike');
    expect(within(right()).getByRole('textbox', { name: 'Attack 1 name' })).toHaveValue('Infantry Strike');
    await waitFor(() => expect(within(right()).getByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine({ ...raiders, count: 1, boss: { bought: { ...zero, setback: 1 } as never } })));
    await user.click(within(right()).getByRole('button', { name: 'Save Creature' }));
    await waitFor(() => expect(posted('/gm/encounters/price').at(-1)!.body!.encounter).toMatchObject({ units: [{ count: 1, role: 'Infantry', boss: { bought: { setback: 1 } } }] }));
    expect(within(left()).getByText('Raider (boss)')).toBeTruthy();
    expect(within(left()).getByText('×1')).toBeTruthy();
  });

  it("starts from a saved boss, sets a setback's threshold and drops one of its commands", async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    await user.click(within(right()).getByRole('checkbox', { name: /Is boss/ }));
    await user.selectOptions(await within(right()).findByRole('combobox', { name: 'Start from a saved boss' }), 'tyrant');
    const hp = await within(right()).findByRole('spinbutton', { name: 'Plague Frenzy fires at % HP' });
    await user.type(hp, '40');
    await user.click(within(right()).getByRole('button', { name: 'Remove command 2 of Plague Frenzy' }));
    expect(within(right()).getByLabelText('Setback bought').textContent).toBe('1');
    await user.click(within(right()).getByRole('button', { name: 'Save Creature' }));
    await waitFor(() => expect(posted('/gm/encounters/price')).toHaveLength(1));
    const [u] = (posted('/gm/encounters/price')[0]!.body!.encounter as GmEncounter).units;
    expect(u!.base.name).toBe('The Gutter Tyrant');
    expect(u!.base.setbacks![0]!.atHp).toBe(0.4);
    expect(u!.base.setbacks![0]!.commands).toHaveLength(1);
  });

  it('with Encounters and Bosses on, the AI writes one part, priced against the encounter\'s party', async () => {
    const user = userEvent.setup();
    open({ encounters: true, portraits: false });
    await openSaved(user);
    await user.click(within(right()).getByRole('checkbox', { name: /Is boss/ }));
    await user.click(within(right()).getByRole('button', { name: 'AI: Loot' }));
    expect(await within(right()).findByText(/Gutter Crown/)).toBeTruthy();
    expect(posted('/gm/bosses/ai')[0]!.body).toMatchObject({ part: 'loot', draft: { party: { kind: 'all' }, boss: { name: 'Raider', isBoss: true } } });
  });
});

describe('the AI buttons', () => {
  it("generate a whole encounter from the GM's idea, priced at once", async () => {
    const user = userEvent.setup();
    open({ encounters: true, portraits: false });
    await user.type(within(left()).getByRole('textbox', { name: 'Idea for the AI' }), 'bandits at a ford');
    await user.click(screen.getByRole('button', { name: 'AI: Generate Encounter' }));
    expect(await within(left()).findByRole('spinbutton', { name: 'How many Reed Cutter' })).toHaveValue(4);
    expect(within(left()).getByText('Reed Cutter')).toBeTruthy();
    expect(await screen.findByRole('status', { name: 'Encounter budget' })).toBeTruthy();
    expect(posted('/gm/encounters/ai')[0]!.body).toMatchObject({ idea: 'bandits at a ford', encounter: { difficulty: 'moderate', units: [] } });
  });

  it('generate the open creature again, whole — kept only once it is saved', async () => {
    const user = userEvent.setup();
    open({ encounters: true, portraits: false });
    await openSaved(user);
    await user.type(within(right()).getByRole('textbox', { name: 'Idea for the AI' }), 'the toll taker');
    await user.click(within(right()).getByRole('button', { name: 'AI: Generate Creature' }));
    await waitFor(() => expect(within(right()).getByRole('textbox', { name: 'Name' })).toHaveValue('Ford Warden'));
    expect(within(right()).getByLabelText('HP bought').textContent).toBe('2');
    expect(within(left()).getByText('Raider')).toBeTruthy(); // the list keeps the saved one until Save Creature
    expect(posted('/gm/encounters/ai/unit')[0]!.body).toMatchObject({ idea: 'the toll taker', unit: { id: 'u1' } });
    await user.click(within(right()).getByRole('checkbox', { name: /Is boss/ }));
    expect(within(right()).getByRole('button', { name: 'AI: Generate Whole Boss' })).toBeTruthy();
  });
});

describe('the creature budget', () => {
  it('sells a stat below what it comes with, down to the floor, for more budget', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    const sell = within(right()).getByRole('button', { name: 'Sell HP' });
    for (let i = 0; i < 4; i++) await user.click(sell);
    expect(within(right()).getByLabelText('HP bought').textContent).toBe('-4');
    expect(sell).toBeDisabled();
    const weaker = { ...raiders, upgrades: { ...raiders.upgrades, hp: -4 } };
    expect(within(right()).getByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine(weaker));
    const [plain, sold] = [raiders, weaker].map(u => priceGmUnit(u, PARTY, 'high'));
    expect(sold!.budget - sold!.spent).toBeGreaterThan(plain!.budget - plain!.spent);
  });

  it('sells AC past -4, until its AC is 2', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    const sell = await within(right()).findByRole('button', { name: 'Sell AC' });
    await waitFor(() => expect(sell).toBeEnabled());
    while (!(sell as HTMLButtonElement).disabled) await user.click(sell);
    expect(Number(within(right()).getByLabelText('AC bought').textContent)).toBeLessThan(-4);
    expect(within(right()).getByText(/· AC 2 ·/)).toBeTruthy();
  });

  it('shows from the start and updates as the creature changes, named or not', async () => {
    const user = userEvent.setup();
    open();
    await openSaved(user);
    expect(await within(right()).findByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine(raiders));
    await user.clear(within(right()).getByRole('textbox', { name: 'Name' }));
    await user.click(within(right()).getByRole('button', { name: 'Buy AC' }));
    expect(within(right()).getByRole('status', { name: 'Creature budget' })).toHaveTextContent(budgetLine({ ...raiders, upgrades: { ...raiders.upgrades, ac: 1 } }));
    expect(screen.queryByText('Working…')).toBeNull();
    expect(posted('/gm/encounters/price')).toHaveLength(0);
    expect(calls.filter(c => c.url.includes('/gm/encounters/party'))).toHaveLength(1); // the party is measured once
  });
});
