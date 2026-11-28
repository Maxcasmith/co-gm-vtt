import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoryboardFilm } from 'shared';
import FilmPlayer from './FilmPlayer.tsx';

const VIEW = { x: 50, y: 50, zoom: 100 };
const shot = (id: string, effect: StoryboardFilm['shots'][number]['transition']['effect']) => ({
  id, beat: id, canvas: 'landscape' as const, lines: [`Line for ${id}.`], camera: { from: VIEW, to: VIEW, easing: 'linear' as const },
  layers: [{ asset: `${id}-plate`, depth: 1 }], holdMs: 500, transition: { effect, ms: effect === 'cut' ? 0 : 900 },
});
const FILM: StoryboardFilm = {
  version: 2, kind: 'character', speaker: 'a hero',
  assets: ['a', 'b', 'c', 'd'].map(id => ({ id: `${id}-plate`, role: 'plate' as const, canvas: 'landscape' as const, transparent: false, prompt: `\n${id} scene` })),
  shots: [shot('a', 'dissolve'), shot('b', 'fade-black'), shot('c', 'cut'), shot('d', 'fade-black')],
};

describe('FilmPlayer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Regression: a mid-film fade to black used to leave the curtain down for good (the next shot's lift was cancelled).
  it('plays every shot through dissolves and fades to black, then ends', async () => {
    const onEnd = vi.fn();
    const { container } = render(<FilmPlayer film={FILM} apiBase="" onEnd={onEnd} />);
    const curtain = () => container.querySelector('.storyboard-curtain')!;
    const seen = new Set<string>();
    for (let i = 0; i < 200 && !onEnd.mock.calls.length; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(250); });
      const caption = container.querySelector('.storyboard-caption')?.textContent;
      if (caption) {
        seen.add(caption);
        expect(curtain().classList.contains('storyboard-curtain--lifted')).toBe(true);
      }
    }
    expect([...seen]).toEqual(['Line for a.', 'Line for b.', 'Line for c.', 'Line for d.']);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(container.querySelectorAll('.film-stage')).toHaveLength(1);
  });

  it('holds on pause, carries on after, and can start on a later shot', async () => {
    const onEnd = vi.fn();
    const shots: number[] = [];
    const { container, rerender } = render(<FilmPlayer film={FILM} apiBase="" startAt={2} onShot={i => shots.push(i)} onEnd={onEnd} />);
    const caption = () => container.querySelector('.storyboard-caption')?.textContent;
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(caption()).toBe('Line for c.');
    rerender(<FilmPlayer film={FILM} apiBase="" startAt={2} paused onShot={i => shots.push(i)} onEnd={onEnd} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(caption()).toBe('Line for c.');
    rerender(<FilmPlayer film={FILM} apiBase="" startAt={2} onShot={i => shots.push(i)} onEnd={onEnd} />);
    for (let i = 0; i < 100 && !onEnd.mock.calls.length; i++) await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(onEnd).toHaveBeenCalledOnce();
    expect([...new Set(shots)]).toEqual([2, 3]);
  });
});
