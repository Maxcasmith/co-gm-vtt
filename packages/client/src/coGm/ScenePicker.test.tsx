// The GM's scene picker (docs/CO-GM.md, chunk 4c): where each group is, the scenes connected to it first, and taking a
// group onto a scene or off the table.
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GmScenes } from 'shared';
import ScenePicker from './ScenePicker.tsx';

const BOARD: GmScenes = {
  scenes: [{ id: 'crypt', name: 'Crypt' }, { id: 'hall', name: 'Hall' }, { id: 'vault', name: 'Vault' }],
  groups: { blue: { at: 'crypt', connected: ['hall'] }, red: { at: null, connected: [] } },
};

function setup() {
  const send = vi.fn();
  render(<ScenePicker board={BOARD} send={send} />);
  return send;
}

describe('the scene picker', () => {
  it('says where each group is', () => {
    setup();
    expect(screen.getByText('Blue is on Crypt')).toBeTruthy();
    expect(screen.getByText('Red is off the table')).toBeTruthy();
  });

  it('puts the scenes connected to a group first, then all the others', () => {
    setup();
    const pick = screen.getByRole('combobox', { name: 'Scene for Blue' });
    expect(within(within(pick).getByRole('group', { name: 'Connected' })).getAllByRole('option').map(o => o.textContent)).toEqual(['Hall']);
    expect(within(within(pick).getByRole('group', { name: 'All' })).getAllByRole('option').map(o => o.textContent)).toEqual(['Vault']);
  });

  it('takes a group onto the picked scene, and off the table', async () => {
    const send = setup();
    expect(screen.getByRole('button', { name: 'Take Blue here' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Scene for Blue' }), 'hall');
    await userEvent.click(screen.getByRole('button', { name: 'Take Blue here' }));
    expect(send).toHaveBeenCalledWith('gm:scene:table', { track: 'blue', sceneId: 'hall' });
    await userEvent.click(screen.getByRole('button', { name: 'Take Blue off the scene' }));
    expect(send).toHaveBeenCalledWith('gm:scene:table', { track: 'blue', sceneId: null });
    expect(screen.getByRole('button', { name: 'Take Red off the scene' })).toBeDisabled();
  });

  it("shows the GM a group's scene again (after a reload, or a restart that lost it)", async () => {
    const send = setup();
    await userEvent.click(screen.getByRole('button', { name: "Show Blue's scene" }));
    expect(send).toHaveBeenCalledWith('gm:scene:table', { track: 'blue', sceneId: 'crypt' });
    expect(screen.queryByRole('button', { name: "Show Red's scene" })).toBeNull();
  });
});
