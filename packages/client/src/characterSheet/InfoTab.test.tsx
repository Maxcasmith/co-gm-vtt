// A hero's own player edits their storyboard from the sheet, in any game (docs/CO-GM.md, chunk 5b); no one else's
// sheet offers it.
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from 'shared';
import { InfoTab } from './InfoTab.tsx';

const opened: { title: string; hasPortrait?: boolean; music?: unknown }[] = [];
vi.mock('../login.ts', () => ({ readLogin: () => ({ campaignId: 'g', characterId: 'aria', name: 'Aria', portraitPath: '', token: 't0k' }) }));
vi.mock('../storyboard/BoardBuilder.tsx', () => ({
  default: (p: { title: string; hasPortrait?: boolean; music?: unknown; onClose: () => void }) => { opened.push(p); return <button onClick={p.onClose}>builder open</button>; },
}));

const hero = { id: 'aria', campaignId: 'g', name: 'Aria', backstory: 'Left at dawn.', portraitPath: 'party/aria/portrait.png' } as Character;

beforeEach(() => {
  opened.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => null })));
});
afterEach(() => vi.unstubAllGlobals());

describe("the sheet's storyboard", () => {
  it("lets the hero's own player make or edit it", async () => {
    render(<InfoTab character={hero} onPlay={() => {}} showBackstory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Storyboard' }));
    expect(opened.at(-1)).toMatchObject({ title: "Aria's storyboard", hasPortrait: true });
    expect(opened.at(-1)!.music).toMatchObject({ props: { endpoint: '/api/campaigns/g/party/aria/storyboard-music', headers: { 'x-character-token': 't0k' } } });
    fireEvent.click(screen.getByRole('button', { name: 'builder open' }));
    expect(screen.queryByRole('button', { name: 'builder open' })).toBeNull();
  });

  it("isn't offered on another hero's sheet", () => {
    render(<InfoTab character={{ ...hero, id: 'bex', name: 'Bex' }} onPlay={() => {}} showBackstory />);
    expect(screen.queryByRole('button', { name: 'Edit Storyboard' })).toBeNull();
  });
});
