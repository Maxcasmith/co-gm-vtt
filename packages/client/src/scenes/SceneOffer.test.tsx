// A scene waiting at the place a player's group is at (docs/CO-GM.md, chunk 4c): asked on arrival, then an Enter button
// for as long as the group stays — gone once it goes in or moves on.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Dungeon } from 'shared';
import { dispatch, on } from '../events.ts';
import SceneOffer from './SceneOffer.tsx';

const entered: unknown[] = [];
let stop: () => void = () => {};
beforeEach(() => { entered.length = 0; stop = on('vtt:scene:enter', p => entered.push(p)); });
afterEach(() => stop());

const offer = (arrived: boolean) => act(() => dispatch('vtt:scene:offer', { sceneId: 'crypt', name: 'Crypt', arrived }));

describe('a scene on offer', () => {
  it('asks on arrival, and goes in on Yes', async () => {
    render(<SceneOffer />);
    offer(true);
    expect(screen.getByText('Crypt is here. Go in?')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Go In' }));
    expect(entered).toEqual([{ sceneId: 'crypt' }]);
  });

  it('keeps an Enter button after Not Now, and on coming back to the table', async () => {
    render(<SceneOffer />);
    offer(true);
    await userEvent.click(screen.getByRole('button', { name: 'Not Now' }));
    expect(screen.queryByText('Crypt is here. Go in?')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Enter Crypt' }));
    expect(entered).toEqual([{ sceneId: 'crypt' }]);
    offer(false);
    expect(screen.queryByText('Crypt is here. Go in?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Enter Crypt' })).toBeTruthy();
  });

  it('is gone once the group is on the scene, or has moved on', () => {
    render(<SceneOffer />);
    offer(false);
    act(() => dispatch('vtt:dungeon:loaded', { id: 'crypt' } as Dungeon));
    expect(screen.queryByRole('button', { name: 'Enter Crypt' })).toBeNull();
    offer(false);
    act(() => dispatch('vtt:scene:offer', null));
    expect(screen.queryByRole('button', { name: 'Enter Crypt' })).toBeNull();
  });
});
