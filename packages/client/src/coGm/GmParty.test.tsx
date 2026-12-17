// The GM's Party window (docs/CO-GM.md, Party): the heroes, and the open one's character sheet, read only.
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character } from 'shared';
import GmParty from './GmParty.tsx';

const hero = (id: string, name: string, more: Partial<Character> = {}): Character => ({
  id, name, campaignId: 'c1', species: 'Human', background: 'Sage', class: 'Wizard', level: 3, portraitPath: '', tokenPath: '', createdAt: '',
  stats: { str: 8, dex: 14, con: 12, int: 16, wis: 10, cha: 10 }, skillProficiencies: ['Arcana'], maxHp: 20, currentHp: 12, gold: 7,
  spells: ['Fire Bolt', 'Shield'], spellSlotsUsed: [1],
  inventory: [
    { id: 'staff', name: 'Ash Staff', quantity: 1, type: 'weapon', damage: '1d6', damageType: 'bludgeoning' },
    { id: 'pack', name: 'Pack', quantity: 1, type: 'container', contents: [{ id: 'rope', name: 'Rope', quantity: 2 }] },
  ] as unknown as NonNullable<Character['inventory']>,
  equipment: { mainHand: 'staff' }, backstory: 'Left the tower at dawn.', ...more,
});
let heroes: Character[] = [];
const SPELLS = [{ name: 'Fire Bolt', level: 0, text: 'A mote of fire.' }, { name: 'Shield', level: 1, text: 'An invisible barrier.' }];
vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  if (url.endsWith('/api/spells')) return new Response(JSON.stringify(SPELLS));
  if (url.endsWith('/party?dead=1')) return new Response(JSON.stringify(heroes));
  const one = heroes.find(h => url.endsWith(`/party/${h.id}`));
  return one ? new Response(JSON.stringify(one)) : new Response('{}', { status: 404 });
}));
afterEach(() => vi.clearAllMocks());

function Seat({ version = '0' }: { version?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return <GmParty campaignId="c1" version={version} acEffects={{}} open={open} onOpen={setOpen} />;
}

describe('the Party window', () => {
  it("opens on the first hero's sheet: hit points, armor, saves and checks", async () => {
    heroes = [hero('aria', 'Aria'), hero('bex', 'Bex')];
    render(<Seat />);
    const sheet = await screen.findByRole('article', { name: "Aria's sheet" });
    expect(within(sheet).getByText('12 / 20')).toBeInTheDocument();
    expect(within(sheet).getByText('Level 3 Wizard · Human · Sage')).toBeInTheDocument();
    expect(within(sheet).getByText('Arcana').parentElement).toHaveTextContent('+5');
  });

  it("shows what they carry, packed things too, and their spells, with nothing to roll, cast or equip", async () => {
    heroes = [hero('aria', 'Aria')];
    const user = userEvent.setup();
    render(<Seat />);
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    expect(screen.getByText('7 gold')).toBeInTheDocument();
    expect(screen.getByText(/Ash Staff/)).toHaveTextContent('Equipped');
    expect(screen.getByText(/Rope/)).toHaveTextContent('×2');
    await user.click(screen.getByRole('tab', { name: 'Spells' }));
    expect(await screen.findByText('An invisible barrier.')).toBeInTheDocument();
    expect(screen.getByText(/Level 1: 3\/4/)).toBeInTheDocument();
    const sheet = screen.getByRole('article', { name: "Aria's sheet" });
    expect(within(sheet).queryAllByRole('button')).toEqual([]);
  });

  it('opens another hero, and reads the sheet again when something happens at the table', async () => {
    heroes = [hero('aria', 'Aria'), hero('bex', 'Bex', { deathState: 'dead' })];
    const user = userEvent.setup();
    const { rerender } = render(<Seat />);
    await user.click(await screen.findByRole('button', { name: /Bex/ }));
    expect(await screen.findByRole('article', { name: "Bex's sheet" })).toHaveTextContent('Dead');
    await user.click(screen.getByRole('button', { name: /Aria/ }));
    await screen.findByText('12 / 20');
    heroes = [hero('aria', 'Aria', { currentHp: 5 }), heroes[1]!];
    rerender(<Seat version="1" />);
    await waitFor(() => expect(screen.getByText('5 / 20')).toBeInTheDocument());
  });

  it('says when there is no one yet', async () => {
    heroes = [];
    render(<Seat />);
    expect(await screen.findByText(/No heroes yet/)).toBeInTheDocument();
  });
});
