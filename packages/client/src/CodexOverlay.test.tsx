// A co-GM player's codex (docs/CO-GM.md, chunk 3): the people, places, factions and lore the GM has told them about,
// asked for when it opens and kept current while it's open.
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { CodexEntry } from 'shared';
import CodexOverlay from './CodexOverlay.tsx';

type Handler = (...args: unknown[]) => void;
function fakeSocket() {
  const handlers = new Map<string, Handler>();
  const sent: string[] = [];
  const socket = {
    on: (e: string, fn: Handler) => { handlers.set(e, fn); return socket; },
    off: (e: string) => { handlers.delete(e); return socket; },
    emit: (e: string) => { sent.push(e); return socket; },
  };
  return { socket, handlers, sent, send: (entries: CodexEntry[]) => act(() => handlers.get('codex:entries')?.(entries)) };
}
const ODILE: CodexEntry = { key: 'npc/odile-varn', kind: 'npc', name: 'Odile Varn', portrait: '/faces/odile.png', lines: [{ label: 'Role', text: 'Ferry keeper' }] };
const HISTORY: CodexEntry = { key: 'lore/History', kind: 'lore', name: 'History', lines: [{ label: 'History', text: 'The river rose.' }] };

const show = (s: ReturnType<typeof fakeSocket>, open = true) =>
  render(<CodexOverlay open={open} onClose={() => {}} socketRef={{ current: s.socket as never }} />);

describe('the codex', () => {
  it('asks for it on opening and shows each entry under its kind', () => {
    const s = fakeSocket();
    show(s);
    expect(s.sent).toEqual(['codex:get']);
    s.send([ODILE, HISTORY]);
    expect(screen.getByRole('heading', { name: 'People' })).toBeTruthy();
    expect(screen.getByText('Odile Varn')).toBeTruthy();
    expect(screen.getByText('Ferry keeper')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Odile Varn' })).toHaveAttribute('src', '/faces/odile.png');
    expect(screen.getByRole('heading', { name: 'Lore' })).toBeTruthy();
    expect(screen.getByText('The river rose.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Places' })).toBeNull();
  });

  it('says so when the GM has told them nothing yet, and updates while open', () => {
    const s = fakeSocket();
    show(s);
    s.send([]);
    expect(screen.getByText('Nothing yet. What you learn in play appears here.')).toBeTruthy();
    s.send([ODILE]);
    expect(screen.getByText('Odile Varn')).toBeTruthy();
  });

  it('is nothing while closed', () => {
    const s = fakeSocket();
    show(s, false);
    expect(s.sent).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
