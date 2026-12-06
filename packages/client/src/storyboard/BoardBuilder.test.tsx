// The storyboard builder (docs/CO-GM.md, chunk 5b): a board made or changed by hand — pictures uploaded or drawn,
// shots laid out — or written whole by the AI, previewed, and saved to the file it always lived in.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoryboardFilm } from 'shared';
import BoardBuilder from './BoardBuilder.tsx';
import type { BoardCall } from './boardApi.ts';

vi.mock('../FilmPlayer.tsx', () => ({
  default: ({ film, onEnd }: { film: StoryboardFilm; onEnd: () => void }) => <button onClick={onEnd}>{`film playing ${film.shots.length} shot(s)`}</button>,
}));

const BASE = '/api/campaigns/g/party/aria/storyboard-asset/';
const SAVED: StoryboardFilm = {
  version: 2, kind: 'character', speaker: 'Aria',
  assets: [{ id: 'harbour', role: 'plate', canvas: 'landscape', transparent: false, prompt: 'a grey harbour', url: `${BASE}storyboard-harbour.png` }],
  shots: [{
    id: 's1', beat: 'she leaves', canvas: 'landscape', lines: ['I left at dawn.'],
    camera: { from: { x: 50, y: 50, zoom: 100 }, to: { x: 55, y: 50, zoom: 120 }, easing: 'ease-in-out' },
    layers: [{ asset: 'harbour', depth: 1 }], holdMs: 800, transition: { effect: 'dissolve', ms: 600 },
  }],
};

let call: ReturnType<typeof vi.fn> & BoardCall;
const sent = (path: string, method: string) => call.mock.calls.filter(([p, m]) => p === path && m === method).map(c => c[2]);
const builder = (saved: StoryboardFilm | null, slides?: { url: string; caption: string }[]) => {
  call = vi.fn(async (path: string, method: string, body?: unknown) => {
    if (method === 'GET') return slides ? { slides } : saved && { film: saved };
    if (path === '/pictures') return { url: `${BASE}storyboard-up-1.png` };
    if (path === '/write') return { film: { ...SAVED, shots: [SAVED.shots[0]!, { ...SAVED.shots[0]!, id: 's2', beat: 'the sea' }] } };
    if (path === '/draw') { const { film } = body as { film: StoryboardFilm }; return { film: { ...film, assets: film.assets.map(a => ({ ...a, url: `${BASE}storyboard-drawn.png` })) } }; }
    return { ok: true };
  }) as never;
  return render(<BoardBuilder title="Aria's storyboard" kind="character" speaker="Aria" call={call} music={<p>the music field</p>} onClose={() => {}} />);
};

beforeEach(() => vi.clearAllMocks());

describe('the storyboard builder', () => {
  it('opens the saved board and saves it back, changed', async () => {
    builder(SAVED);
    const shot = await screen.findByRole('button', { name: /Shot 1: she leaves/ });
    fireEvent.click(shot);
    fireEvent.change(screen.getByLabelText('Narration (a line each)'), { target: { value: 'I left at dawn.\nThe gulls followed.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('', 'PUT')).toHaveLength(1));
    expect((sent('', 'PUT')[0] as { film: StoryboardFilm }).film.shots[0]!.lines).toEqual(['I left at dawn.', 'The gulls followed.']);
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('builds a board from nothing: an uploaded picture, a shot showing it', async () => {
    builder(null);
    expect(await screen.findByText('Add a shot first')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'quay.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload a new picture'), { target: { files: [file] } });
    await waitFor(() => expect(sent('/pictures', 'POST')).toHaveLength(1));
    expect(await screen.findByRole('group', { name: 'Picture quay' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a shot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('', 'PUT')).toHaveLength(1));
    const film = (sent('', 'PUT')[0] as { film: StoryboardFilm }).film;
    expect(film.assets[0]).toMatchObject({ id: 'quay', url: `${BASE}storyboard-up-1.png` });
    expect(film.shots[0]!.layers).toEqual([{ asset: 'quay', depth: 1 }]);
  });

  it('has the AI write the whole board from a brief, not saved until Save', async () => {
    builder(SAVED);
    await screen.findByRole('button', { name: /Shot 1/ });
    fireEvent.change(screen.getByLabelText('Brief (optional)'), { target: { value: 'A harbour girl goes to sea.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write it for me' }));
    expect(await screen.findByRole('button', { name: /Shot 2: the sea/ })).toBeTruthy();
    expect(sent('/write', 'POST')).toEqual([{ material: 'A harbour girl goes to sea.' }]);
    expect(sent('', 'PUT')).toHaveLength(0);
  });

  it('has the AI draw one picture, sending the board as it stands', async () => {
    builder(SAVED);
    const pic = await screen.findByRole('group', { name: 'Picture harbour' });
    fireEvent.click(within(pic).getByRole('button', { name: 'Redraw' }));
    await waitFor(() => expect(sent('/draw', 'POST')).toHaveLength(1));
    expect(sent('/draw', 'POST')[0]).toMatchObject({ asset: 'harbour', film: { shots: [{ id: 's1' }] } });
    await waitFor(() => expect(within(pic).getByRole('img').getAttribute('src')).toContain('storyboard-drawn.png'));
  });

  it("shows the server's refusal", async () => {
    builder(SAVED);
    await screen.findByRole('button', { name: /Shot 1/ });
    call.mockImplementationOnce(async () => { throw new Error('AI is off for Recaps in this game'); });
    fireEvent.click(screen.getByRole('button', { name: 'Write it for me' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'AI is off for Recaps in this game');
  });

  it('opens an old slideshow board as a film made from its slides, saved only on Save', async () => {
    builder(null, [{ url: '/api/campaigns/g/party/aria/storyboard/1', caption: 'I left at dawn.' }]);
    expect(await screen.findByText(/Made from the old slideshow/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Shot 1/ })).toBeTruthy();
    expect(sent('', 'PUT')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('', 'PUT')).toHaveLength(1));
    expect((sent('', 'PUT')[0] as { film: StoryboardFilm }).film.assets[0]!.url).toBe('/api/campaigns/g/party/aria/storyboard/1');
  });

  it("shows the board's music", async () => {
    builder(SAVED);
    expect(within(await screen.findByRole('region', { name: 'Music' })).getByText('the music field')).toBeTruthy();
  });

  it('previews the board as it will play', async () => {
    builder(SAVED);
    await screen.findByRole('button', { name: /Shot 1/ });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(screen.getByRole('button', { name: /film playing/ }));
    expect(screen.queryByRole('button', { name: /film playing/ })).toBeNull();
  });

  it('plays just the open shot', async () => {
    builder({ ...SAVED, shots: [SAVED.shots[0]!, { ...SAVED.shots[0]!, id: 's2', beat: 'the sea' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Play this shot' }));
    expect(screen.getByRole('button', { name: 'film playing 1 shot(s)' })).toBeTruthy();
  });

  it('has the AI draw every picture not drawn yet, one after another, each sent the board as the last left it', async () => {
    const undrawn = { ...SAVED.assets[0]!, url: undefined };
    builder({ ...SAVED, assets: [{ ...undrawn, id: 'harbour' }, { ...undrawn, id: 'gulls', prompt: 'gulls' }] });
    const pictures = await screen.findByRole('listitem', { name: '2. Pictures' });
    expect(within(pictures).getByText('0 of 2 drawn')).toBeTruthy();
    fireEvent.click(within(pictures).getByRole('button', { name: 'Draw the missing ones' }));
    await waitFor(() => expect(within(pictures).getByText('2 of 2 drawn')).toBeTruthy());
    // The mock draws every picture at once, so the second call is sent a board that's already drawn.
    expect(sent('/draw', 'POST').map(b => (b as { asset: string }).asset)).toEqual(['harbour', 'gulls']);
    expect((sent('/draw', 'POST')[1] as { film: StoryboardFilm }).film.assets[0]!.url).toContain('storyboard-drawn.png');
  });
});
