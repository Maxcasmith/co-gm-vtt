// The GM's fight and table tools (docs/CO-GM.md, chunk 2a): each a plain panel that says what the GM picked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EnemyStatBlock, GmCreatureTurn } from 'shared';
import RunEncounter from './RunEncounter.tsx';
import GmCreatureSheet from './GmCreatureSheet.tsx';
import GmBossControls from './GmBossControls.tsx';
import GmFightEnd from './GmFightEnd.tsx';
import AwardXp from './AwardXp.tsx';
import RequestCheck from './RequestCheck.tsx';
import GiveItem from './GiveItem.tsx';

let calls: { url: string; init?: RequestInit }[] = [];
const reply = (url: string) => {
  if (url.endsWith('/gm/items')) return [{ id: 'shortbow', name: 'Shortbow' }, { id: 'rope', name: 'Rope' }];
  if (url.endsWith('/gm/magic-items')) return [{ id: 'ring', name: 'Ring of the Five Winds', points: 40 }];
  if (url.endsWith('/gm/arenas')) return [];
  if (url.endsWith('/gm/encounters')) return [{ id: 'ambush', name: 'Ambush at the ford', difficulty: 'high', units: 1 }];
  return {};
};
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(reply(url)), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const party = [{ id: 'aria-id', name: 'Aria' }, { id: 'bex-id', name: 'Bex' }];

describe('RunEncounter', () => {
  const arenas = [{ id: 'pit', name: 'The Pit' }];
  it("starts a saved encounter in a fresh battle room, or on a saved arena", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(<RunEncounter campaignId="ashen-vale" platform="web" arenas={arenas} onStart={onStart} />);
    await screen.findByRole('option', { name: 'Ambush at the ford (1 creature)' });
    expect(calls[0]!.url).toMatch(/\/api\/campaigns\/ashen-vale\/gm\/encounters$/);
    expect(calls[0]!.init?.credentials).toBe('include');
    const start = screen.getByRole('button', { name: 'Start Encounter' });
    expect(start).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Encounter' }), 'ambush');
    await user.click(start);
    expect(onStart).toHaveBeenLastCalledWith('ambush', undefined);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Arena' }), 'pit');
    await user.click(start);
    expect(onStart).toHaveBeenLastCalledWith('ambush', 'pit');
  });

  it('on desktop, sends no cookie: the host machine is the proof, and the API answers any origin', async () => {
    render(<RunEncounter campaignId="ashen-vale" platform="desktop" arenas={[]} onStart={() => {}} />);
    await screen.findByRole('option', { name: 'Ambush at the ford (1 creature)' });
    expect(calls[0]!.init?.credentials).toBe('omit');
  });
});

describe("GmCreatureSheet: a boss's set pieces", () => {
  const block = { id: 'b1', name: 'Tyrant', hp: 140, ac: 16, speed: 30, cr: 7, attacks: [] } as unknown as EnemyStatBlock;
  const turn = (t: Partial<GmCreatureTurn> = {}): GmCreatureTurn => ({ id: 'b1', name: 'Tyrant', movementLeftFt: 30, actionUsed: false, swingsLeft: 0, recharging: [], setPieces: [{ name: 'Rat Tide', telegraph: 'It shrieks.' }], setPieceRest: 0, ...t });
  const show = (t: Partial<GmCreatureTurn> = {}) => {
    const onReady = vi.fn();
    render(<GmCreatureSheet turn={turn(t)} block={block} target={null} onAttack={() => {}} onAction={() => {}} onReady={onReady} onAuto={() => {}} onEnd={() => {}} />);
    return onReady;
  };

  it('readies one with no target needed: it aims itself', async () => {
    const onReady = show();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ready Rat Tide' }));
    expect(onReady).toHaveBeenCalledWith('Rat Tide');
  });

  it('shows the one readied, and readies no other', () => {
    show({ readied: 'Rat Tide' });
    expect(screen.getByText('Readied: Rat Tide')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ready Rat Tide' })).toBeDisabled();
  });

  it('while they rest, says for how long', () => {
    show({ setPieceRest: 2 });
    expect(screen.getByText('Set pieces rest 2 more turns')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ready Rat Tide' })).toBeDisabled();
  });
});

describe('GmBossControls', () => {
  const tyrant = {
    id: 'b1', name: 'Tyrant', hp: 140, ac: 16, speed: 30, cr: 7, isBoss: true, attacks: [], legendaryActions: 2,
    setbacks: [{ name: 'Plague Frenzy', line: 'x', idea: 'y', commands: [], atHp: 0.4 }, { name: 'Last Stand', line: 'x', idea: 'y', commands: [] }],
  } as unknown as EnemyStatBlock;
  const show = (target: { id: string; name: string } | null) => {
    const cb = { onSetback: vi.fn(), onLegendary: vi.fn() };
    render(<GmBossControls boss={tyrant} target={target} {...cb} />);
    return cb;
  };

  it('fires its next setback now', async () => {
    const cb = show(null);
    expect(screen.getByText('Plague Frenzy at 40% HP')).toBeTruthy();
    expect(screen.getByText('Last Stand at an even split')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Fire Next Setback' }));
    expect(cb.onSetback).toHaveBeenCalled();
  });

  it('queues a legendary action on the target, for after the current turn', async () => {
    const cb = show(party[0]!);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Legendary: Cast' }));
    expect(cb.onLegendary).toHaveBeenCalledWith('cast', 'aria-id');
  });

  it('needs a target to queue one', () => {
    show(null);
    expect(screen.getByRole('button', { name: 'Legendary: Strike' })).toBeDisabled();
  });
});

describe('GmCreatureSheet', () => {
  const block = {
    id: 'z1', name: 'Zombie', hp: 22, ac: 8, speed: 20, cr: 0.25, size: 'Medium', multiattack: 2,
    attacks: [{ name: 'Slam', bonus: 3, damage: '1d6+1' }, { name: 'Bite', bonus: 3, damage: '1d4' }],
    actions: [{ id: 'rot', kind: 'aoe', name: 'Rot Breath', range: 15, radius: 10, damage: '2d6', recharge: 5 }],
  } as unknown as EnemyStatBlock;
  const turn = (t: Partial<GmCreatureTurn> = {}): GmCreatureTurn => ({ id: 'z1', name: 'Zombie', movementLeftFt: 20, actionUsed: false, swingsLeft: 0, recharging: [], ...t });
  const sheet = (t: Partial<GmCreatureTurn> = {}, target: { id: string; name: string } | null = party[0]!) => {
    const cb = { onAttack: vi.fn(), onAction: vi.fn(), onReady: vi.fn(), onAuto: vi.fn(), onEnd: vi.fn() };
    render(<GmCreatureSheet turn={turn(t)} block={block} target={target} {...cb} />);
    return cb;
  };

  it('shows whose turn it is, what it has left, and swings at the picked target', async () => {
    const user = userEvent.setup();
    const cb = sheet();
    expect(screen.getByRole('heading', { name: 'Zombie' })).toBeInTheDocument();
    expect(screen.getByText('20 ft of movement left')).toBeInTheDocument();
    expect(screen.getByText(/Target: Aria/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Slam/ }));
    expect(cb.onAttack).toHaveBeenCalledWith(0);
    await user.click(screen.getByRole('button', { name: /Rot Breath/ }));
    expect(cb.onAction).toHaveBeenCalledWith('rot');
  });

  it('asks for a target before anything is aimed', () => {
    sheet({}, null);
    expect(screen.getByText('Click a token on the map to target it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Slam/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Rot Breath/ })).toBeDisabled();
  });

  it('a spent action leaves only its multiattack\'s other swings', () => {
    sheet({ actionUsed: true, swingsLeft: 1 });
    expect(screen.getByText('1 more swing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Slam/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Rot Breath/ })).toBeDisabled();
  });

  it('with its action spent and no swings left, it can only move or end', () => {
    sheet({ actionUsed: true, swingsLeft: 0 });
    expect(screen.getByRole('button', { name: /Slam/ })).toBeDisabled();
  });

  it('a recharging action is shown as such and can\'t be used', () => {
    sheet({ recharging: ['rot'] });
    const rot = screen.getByRole('button', { name: /Rot Breath/ });
    expect(rot).toBeDisabled();
    expect(within(rot).getByText('Recharging')).toBeInTheDocument();
  });

  it('hands the turn to the engine, or ends it', async () => {
    const user = userEvent.setup();
    const cb = sheet();
    await user.click(screen.getByRole('button', { name: 'Auto' }));
    await user.click(screen.getByRole('button', { name: 'End Turn' }));
    expect(cb.onAuto).toHaveBeenCalled();
    expect(cb.onEnd).toHaveBeenCalled();
  });
});

describe('GmFightEnd', () => {
  it('ends the fight won, fled or called off', async () => {
    const user = userEvent.setup();
    const onEnd = vi.fn();
    render(<GmFightEnd onEnd={onEnd} />);
    await user.click(screen.getByRole('button', { name: 'Won' }));
    await user.click(screen.getByRole('button', { name: 'Fled' }));
    await user.click(screen.getByRole('button', { name: 'Call Off' }));
    expect(onEnd.mock.calls).toEqual([['won'], ['fled'], ['off']]);
  });
});

describe('AwardXp', () => {
  it('gives the ticked characters the amount', async () => {
    const user = userEvent.setup();
    const onAward = vi.fn();
    render(<AwardXp party={party} onAward={onAward} />);
    const give = screen.getByRole('button', { name: 'Award XP' });
    expect(give).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Aria' }));
    await user.type(screen.getByRole('spinbutton', { name: 'XP' }), '150');
    await user.click(give);
    expect(onAward).toHaveBeenCalledWith(['aria-id'], 150);
  });

  it('ticks everyone at once', async () => {
    const user = userEvent.setup();
    const onAward = vi.fn();
    render(<AwardXp party={party} onAward={onAward} />);
    await user.click(screen.getByRole('button', { name: 'Everyone' }));
    await user.type(screen.getByRole('spinbutton', { name: 'XP' }), '50');
    await user.click(screen.getByRole('button', { name: 'Award XP' }));
    expect(onAward).toHaveBeenCalledWith(['aria-id', 'bex-id'], 50);
  });
});

describe('RequestCheck', () => {
  it('asks a player for a skill check', async () => {
    const user = userEvent.setup();
    const onRequest = vi.fn();
    render(<RequestCheck party={party} onRequest={onRequest} />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Player' }), 'Bex');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Roll' }), 'Stealth');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(onRequest).toHaveBeenCalledWith({ player: 'Bex', skill: 'Stealth', type: 'check' });
  });

  it('a saving throw is picked from the abilities only', async () => {
    const user = userEvent.setup();
    const onRequest = vi.fn();
    render(<RequestCheck party={party} onRequest={onRequest} />);
    await user.click(screen.getByRole('radio', { name: 'Save' }));
    const roll = screen.getByRole('combobox', { name: 'Roll' });
    expect(within(roll).queryByRole('option', { name: 'Stealth' })).toBeNull();
    await user.selectOptions(roll, 'Dexterity');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(onRequest).toHaveBeenCalledWith({ player: 'Aria', skill: 'Dexterity', type: 'save' });
  });
});

describe('GiveItem', () => {
  it("hands a player a magic item from the game's library", async () => {
    const user = userEvent.setup();
    const onGive = vi.fn();
    render(<GiveItem campaignId="ashen-vale" platform="web" party={party} onGive={onGive} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Ring of the Five Winds' })).toBeInTheDocument());
    await user.selectOptions(screen.getByRole('combobox', { name: 'Item' }), 'Ring of the Five Winds');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(onGive).toHaveBeenCalledWith({ player: 'Aria', magicItemId: 'ring' });
  });

  it('picks up magic items saved after it opened', async () => {
    const user = userEvent.setup();
    render(<GiveItem campaignId="ashen-vale" platform="web" party={party} onGive={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Ring of the Five Winds' })).toBeInTheDocument());
    const later = { id: 'cloak', name: 'Cloak of Protection', points: 4 };
    vi.mocked(fetch).mockImplementation(url => Promise.resolve(new Response(JSON.stringify(String(url).endsWith('/gm/magic-items') ? [later] : []), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await user.click(screen.getByRole('combobox', { name: 'Item' }));
    expect(await screen.findByRole('option', { name: 'Cloak of Protection' })).toBeInTheDocument();
  });

  it('hands a player an item off the list', async () => {
    const user = userEvent.setup();
    const onGive = vi.fn();
    render(<GiveItem campaignId="ashen-vale" platform="web" party={party} onGive={onGive} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Shortbow' })).toBeInTheDocument());
    expect(calls.find(c => c.url.endsWith('/api/campaigns/ashen-vale/gm/items'))?.init?.credentials).toBe('include');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Item' }), 'Shortbow');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(onGive).toHaveBeenCalledWith({ player: 'Aria', item: 'Shortbow' });
  });

  it('hands a player gold', async () => {
    const user = userEvent.setup();
    const onGive = vi.fn();
    render(<GiveItem campaignId="ashen-vale" platform="desktop" party={party} onGive={onGive} />);
    await user.type(screen.getByRole('spinbutton', { name: 'Gold' }), '25');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(onGive).toHaveBeenCalledWith({ player: 'Aria', gold: 25 });
  });

  it('gives nothing when nothing is picked', () => {
    render(<GiveItem campaignId="ashen-vale" platform="desktop" party={party} onGive={() => {}} />);
    expect(screen.getByRole('button', { name: 'Give' })).toBeDisabled();
  });
});
