// The shot editor (docs/CO-GM.md, chunk 5b): plain choices up front — a camera move, weather that gets heavier each
// click — and the exact numbers, a layer's fades among them, folded under Fine-tune.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StoryboardFilm } from 'shared';
import ShotEditor from './ShotEditor.tsx';

const FILM: StoryboardFilm = {
  version: 2, kind: 'character', speaker: 'Aria',
  assets: [{ id: 'harbour', role: 'plate', canvas: 'landscape', transparent: false, prompt: 'a harbour' }],
  shots: [{
    id: 's1', beat: '', canvas: 'landscape', lines: [], camera: { from: { x: 50, y: 50, zoom: 100 }, to: { x: 50, y: 50, zoom: 110 }, easing: 'linear' },
    layers: [{ asset: 'harbour', depth: 1 }], holdMs: 800, transition: { effect: 'cut', ms: 0 },
  }],
};

describe('a layer fade', () => {
  it('is turned on, timed as a share of the shot, and turned off again', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ShotEditor film={FILM} shot={FILM.shots[0]!} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText('Layer 1 fades in'));
    const on = onChange.mock.calls.at(-1)![0] as StoryboardFilm;
    expect(on.shots[0]!.layers[0]!.fadeIn).toEqual({ at: 0, ms: 800 });

    rerender(<ShotEditor film={on} shot={on.shots[0]!} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Layer 1 fades in at (% of the shot)'), { target: { value: '40' } });
    expect((onChange.mock.calls.at(-1)![0] as StoryboardFilm).shots[0]!.layers[0]!.fadeIn).toEqual({ at: 0.4, ms: 800 });

    fireEvent.click(screen.getByLabelText('Layer 1 fades in'));
    expect((onChange.mock.calls.at(-1)![0] as StoryboardFilm).shots[0]!.layers[0]).not.toHaveProperty('fadeIn');
  });
});

describe('the plain choices', () => {
  it('sets a camera move, and says when the camera was set by hand', () => {
    const onChange = vi.fn();
    render(<ShotEditor film={FILM} shot={FILM.shots[0]!} onChange={onChange} />);
    expect(screen.getByLabelText('Camera')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Camera'), { target: { value: 'tilt-up' } });
    expect((onChange.mock.calls.at(-1)![0] as StoryboardFilm).shots[0]!.camera).toMatchObject({ from: { y: 65 }, to: { y: 35 }, easing: 'linear' });
  });

  it('turns weather on light, then heavy, then off', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ShotEditor film={FILM} shot={FILM.shots[0]!} onChange={onChange} />);
    const click = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name }));
      const next = onChange.mock.calls.at(-1)![0] as StoryboardFilm;
      rerender(<ShotEditor film={next} shot={next.shots[0]!} onChange={onChange} />);
      return next.shots[0]!.effects;
    };
    expect(click('fog')).toEqual([{ kind: 'fog', strength: 'light' }]);
    expect(click('fog: light')).toEqual([{ kind: 'fog', strength: 'heavy' }]);
    expect(click('fog: heavy')).toEqual([]);
  });
});
