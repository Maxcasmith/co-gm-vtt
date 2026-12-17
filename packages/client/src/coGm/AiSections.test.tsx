// The AI window's sections: each with its own switch, its areas folded inside, and neither changing the other.
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AI_AREAS, AI_GROUPS, AI_GROUPS_OFF, type GmState } from 'shared';
import AiSections from './AiSections.tsx';

/** Keeps the settings as the server does: a section's switch and an area's are separate. */
function Table({ start }: { start?: Partial<GmState> }) {
  const [gm, setGm] = useState<GmState>({ ai: AI_GROUPS_OFF, vdmTagged: false, ...start });
  return (
    <AiSections gm={gm} onSection={(g, on) => setGm(s => ({ ...s, ai: { ...s.ai, [g]: on } }))}
      onArea={(a, on) => setGm(s => ({ ...s, aiOff: on ? (s.aiOff ?? []).filter(x => x !== a) : [...s.aiOff ?? [], a] }))} />
  );
}
const section = (name: string) => within(screen.getByRole('region', { name }));

describe('the AI sections', () => {
  it('lists every section, folded, and opens one to all its areas', async () => {
    const user = userEvent.setup();
    render(<Table />);
    expect(screen.getAllByRole('switch')).toHaveLength(AI_GROUPS.length);
    const open = section('World Building').getByRole('button', { name: /World Building/ });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(section('World Building').getAllByRole('switch')).toHaveLength(1 + AI_AREAS.world.length);
  });

  it('keeps the areas picked while the section goes off and on, and lets them change meanwhile', async () => {
    const user = userEvent.setup();
    render(<Table start={{ ai: { ...AI_GROUPS_OFF, world: true } }} />);
    const world = section('World Building');
    await user.click(world.getByRole('button', { name: /World Building/ }));
    await user.click(world.getByRole('switch', { name: 'NPCs' }));
    expect(world.getByText('6 of 7 on')).toBeInTheDocument();
    await user.click(world.getByRole('switch', { name: 'World Building' }));
    expect(world.getByRole('switch', { name: 'NPCs' })).not.toBeChecked();
    expect(world.getByRole('switch', { name: 'Factions' })).toBeChecked();
    await user.click(world.getByRole('switch', { name: 'Factions' }));
    await user.click(world.getByRole('switch', { name: 'World Building' }));
    expect(world.getByRole('switch', { name: 'World Building' })).toBeChecked();
    expect(world.getByText('5 of 7 on')).toBeInTheDocument();
  });

  it('says so while the VDM is tagged in', () => {
    render(<Table start={{ vdmTagged: true }} />);
    expect(screen.getByRole('status')).toHaveTextContent('all AI is on');
  });
});
