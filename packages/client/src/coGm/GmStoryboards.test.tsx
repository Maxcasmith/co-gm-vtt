// The GM's storyboards (docs/CO-GM.md, chunk 5b): every board in the game — its opening one and each hero's — listed
// down the side with how far each has got, and the one picked open in the storyboard builder beside it.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGmStoryboards } from './GmStoryboards.tsx';

/** Both parts, as the seat lays them: the list (the Context window) and the builder (the Storyboards window). */
function GmStoryboards(props: { campaignId: string; platform: 'desktop' }) {
  const { list, builder } = useGmStoryboards(props);
  return <>{list}{builder}</>;
}

const opened: { title: string; kind: string; hasPortrait?: boolean; music?: unknown; call?: unknown; onSaved?: () => void }[] = [];
vi.mock('../storyboard/BoardBuilder.tsx', () => ({
  default: (p: { title: string; kind: string; hasPortrait?: boolean; music?: unknown; call?: unknown; onClose: () => void; onSaved?: () => void }) => { opened.push(p); return <button onClick={p.onClose}>builder open</button>; },
}));

let ariaStatus = 'draft';
const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/boards') ? [
  { who: 'game', name: 'Opening', made: false, status: 'none', portrait: false, music: null },
  { who: 'aria', name: 'Aria', made: true, status: ariaStatus, portrait: true, music: { url: '/api/campaigns/g/party/aria/storyboard-music/x.mp3', name: 'Low Tide' } },
  { who: 'bex', name: 'Bex', made: true, status: 'done', portrait: false, music: null },
] : null), { status: 200 }));

beforeEach(() => {
  opened.length = 0;
  ariaStatus = 'draft';
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("the GM's storyboards", () => {
  it('lists every board edged by how far it has got, with the opening one open to start', async () => {
    render(<GmStoryboards campaignId="g" platform="desktop" />);
    const list = await screen.findByRole('navigation', { name: 'Storyboards' });
    expect(await screen.findByRole('button', { name: 'Opening (not made yet)' })).toHaveClass('gm-boards-item--none');
    expect(screen.getByRole('button', { name: 'Aria (draft)' })).toHaveClass('gm-boards-item--draft');
    expect(screen.getByRole('button', { name: 'Bex (done)' })).toHaveClass('gm-boards-item--done');
    expect(list).toBeInTheDocument();
    await waitFor(() => expect(opened.at(-1)).toMatchObject({ title: 'The opening storyboard', kind: 'campaign', hasPortrait: false }));
    expect(screen.getByRole('button', { name: 'Opening (not made yet)' })).toHaveAttribute('aria-current', 'true');
  });

  it("opens a hero's board beside the list", async () => {
    render(<GmStoryboards campaignId="g" platform="desktop" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Aria (draft)' }));
    expect(opened.at(-1)).toMatchObject({ title: "Aria's storyboard", kind: 'character', hasPortrait: true });
    expect(opened.at(-1)!.music).toMatchObject({ props: { endpoint: '/api/campaigns/g/party/aria/storyboard-music', value: { name: 'Low Tide' } } });
  });

  it('opens the board held from last time again on a reload', async () => {
    const first = render(<GmStoryboards campaignId="g" platform="desktop" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Aria (draft)' }));
    first.unmount();
    render(<GmStoryboards campaignId="g" platform="desktop" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Aria (draft)' })).toHaveAttribute('aria-current', 'true'));
  });

  it('a save reads the list again, so the edge shows how far the board has got', async () => {
    render(<GmStoryboards campaignId="g" platform="desktop" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Aria (draft)' }));
    ariaStatus = 'done';
    act(() => opened.at(-1)!.onSaved!());
    expect(await screen.findByRole('button', { name: 'Aria (done)' })).toHaveClass('gm-boards-item--done');
  });

  it("keeps the open board's edits when its music changes (the board isn't read again)", async () => {
    render(<GmStoryboards campaignId="g" platform="desktop" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Aria (draft)' }));
    const before = opened.at(-1)!;
    act(() => (before.music as { props: { onChange: (m: unknown) => void } }).props.onChange({ url: '/x.mp3', name: 'Other' }));
    expect(opened.at(-1)!.call).toBe(before.call);
    expect(opened.at(-1)!.music).toMatchObject({ props: { value: { name: 'Other' } } });
  });
});
