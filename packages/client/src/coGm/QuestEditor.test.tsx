// The GM's quest editor (docs/CO-GM.md, Quests): questlines written by hand or from an idea, saved through the game's
// routes (api coGm/questRoutes.ts); the AI field only with World Building on.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GmQuestline } from 'shared';
import QuestEditor from './QuestEditor.tsx';

const saved: GmQuestline = {
  line: { id: 'ql-1', name: 'The Broken Bridge', status: 'dormant', source: 'generated', questIds: ['q1'], goals: [], reward: { text: 'Thanks', coin: { denom: 'gold', amount: 30 } } },
  quests: [{ id: 'q1', questlineId: 'ql-1', name: 'Fix it', description: 'The bridge is down.', status: 'undiscovered', goals: [], log: [], addedAt: '2026-12-06' }],
};
const calls: { at: string; body?: unknown }[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const at = `${init?.method ?? 'GET'} ${url.replace(/^.*\/gm\//, '')}`;
  calls.push({ at, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (at === 'GET questlines') return new Response(JSON.stringify([saved]));
  if (at === 'POST questlines/ai') return new Response(JSON.stringify({ ...saved, line: { ...saved.line, id: '', name: 'From The Idea' } }));
  if (at === 'POST questlines/ql-1/resolve') return new Response(JSON.stringify({ ...saved, line: { ...saved.line, status: 'resolved' } }));
  if (at === 'POST questlines') return new Response(JSON.stringify(saved));
  return new Response(JSON.stringify([]));
});
vi.stubGlobal('fetch', fetchMock);
afterEach(() => { calls.length = 0; });

describe('the quest editor', () => {
  it('writes a new questline by hand and saves it, the quest hidden from players', async () => {
    const user = userEvent.setup();
    render(<QuestEditor campaignId="c1" platform="desktop" aiOn={false} />);
    expect(screen.queryByRole('button', { name: 'AI: Write Quest' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New Questline' }));
    await user.type(screen.getByLabelText('Questline name'), 'A Line');
    await user.type(screen.getByLabelText('Quest name'), 'A Quest');
    await user.click(screen.getByRole('button', { name: 'Add to Quest goals' }));
    expect(screen.getAllByLabelText('Done when')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find(c => c.at === 'POST questlines')?.body).toMatchObject({ line: { name: 'A Line' }, quests: [{ name: 'A Quest', status: 'undiscovered' }] }));
  });

  it('opens a saved questline and resolves it; once paid it offers no Resolve', async () => {
    const user = userEvent.setup();
    render(<QuestEditor campaignId="c1" platform="desktop" aiOn={false} />);
    await user.click(await screen.findByRole('button', { name: 'The Broken Bridge' }));
    expect((screen.getByLabelText('Coin paid') as HTMLInputElement).value).toBe('30');
    await user.click(screen.getByRole('button', { name: 'Resolve and Pay' }));
    expect(await screen.findByText('Handed in and paid.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resolve and Pay' })).toBeNull();
  });

  it('opens the questline of a quest asked for from elsewhere, its record under it, and says when it is done', async () => {
    const onWantedOpen = vi.fn();
    render(<QuestEditor campaignId="c2" platform="desktop" aiOn={false} wanted="q1" onWantedOpen={onWantedOpen} record={id => <p>{`On file: ${id}`}</p>} />);
    expect(((await screen.findByLabelText('Questline name')) as HTMLInputElement).value).toBe('The Broken Bridge');
    expect(screen.getByText('On file: q1')).toBeTruthy();
    expect(onWantedOpen).toHaveBeenCalled();
  });

  it('fills the draft from the AI with World Building on', async () => {
    const user = userEvent.setup();
    render(<QuestEditor campaignId="c1" platform="desktop" aiOn />);
    await user.type(screen.getByLabelText('Idea for the AI'), 'a bridge');
    await user.click(screen.getByRole('button', { name: 'AI: Write Quest' }));
    expect(((await screen.findByLabelText('Questline name')) as HTMLInputElement).value).toBe('From The Idea');
    expect(calls.find(c => c.at === 'POST questlines/ai')?.body).toEqual({ idea: 'a bridge' });
  });
});
