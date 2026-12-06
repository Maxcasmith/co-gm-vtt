// The storyboard builder's edits (docs/CO-GM.md, chunk 5b): pure changes to a film, so what Save sends is always one
// the server takes (api storyboard/filmSchema.ts).
import { describe, expect, it } from 'vitest';
import { filmFromSlides, addPicture, addShot, blankFilm, cameraMove, moveShot, setCameraMove, shotsUsing, removePicture, removeShot, saveProblem, setReference, updatePicture, updateShot } from './boardOps.ts';

describe('the storyboard builder', () => {
  it('starts a blank board with no shots, which cannot be saved yet', () => {
    const film = blankFilm('character', 'Aria');
    expect(film).toEqual({ version: 2, kind: 'character', speaker: 'Aria', assets: [], shots: [] });
    expect(saveProblem(film)).toBe('Add a shot first');
  });

  it('adds a picture with an id of its own, and a shot that shows the first background', () => {
    let film = addPicture(blankFilm('campaign', ''), { prompt: 'A ferry on a slow river', url: '/x/storyboard-up-1.png' });
    film = addPicture(film, { prompt: 'A ferry on a slow river' });
    expect(film.assets.map(a => a.id)).toEqual(['a-ferry-on-a-slow-river', 'a-ferry-on-a-slow-river-2']);
    expect(film.assets[0]).toMatchObject({ role: 'plate', canvas: 'landscape', transparent: false, url: '/x/storyboard-up-1.png' });
    film = addShot(film);
    expect(film.shots[0]!.layers).toEqual([{ asset: 'a-ferry-on-a-slow-river', depth: 1 }]);
    expect(saveProblem(film)).toBeNull();
    expect(updatePicture(film, 'a-ferry-on-a-slow-river-2', { role: 'subject' }).assets.map(a => a.role)).toEqual(['plate', 'subject']);
  });

  it('names a picture with no prompt, and keeps ids to the allowed form', () => {
    const film = addPicture(blankFilm('character', 'Aria'), { prompt: '' });
    expect(film.assets[0]!.id).toBe('picture');
    expect(addPicture(film, { prompt: '', name: 'Old Quay' }).assets[1]!.id).toBe('old-quay');
    expect(addPicture(blankFilm('character', 'A'), { prompt: '!!! ' + 'x'.repeat(80) }).assets[0]!.id).toMatch(/^[\w-]{1,60}$/);
  });

  it('edits, moves and removes shots', () => {
    let film = addShot(addShot(addPicture(blankFilm('character', 'Aria'), { prompt: 'harbour' })));
    const [a, b] = film.shots.map(s => s.id);
    expect(a).not.toBe(b);
    film = updateShot(film, b!, { lines: ['I left at dawn.'] });
    expect(film.shots[1]!.lines).toEqual(['I left at dawn.']);
    film = moveShot(film, b!, -1);
    expect(film.shots.map(s => s.id)).toEqual([b, a]);
    expect(moveShot(film, b!, -1)).toBe(film); // already first
    film = removeShot(film, b!);
    expect(film.shots.map(s => s.id)).toEqual([a]);
  });

  it('removing a picture takes it off every shot and every reference, and says when a shot is left empty', () => {
    let film = addPicture(addPicture(blankFilm('character', 'Aria'), { prompt: 'harbour' }), { prompt: 'ship', role: 'subject' });
    film = { ...film, assets: film.assets.map(a => (a.id === 'ship' ? { ...a, reference: 'harbour' } : a)) };
    film = addShot(film);
    film = updateShot(film, film.shots[0]!.id, { layers: [{ asset: 'harbour', depth: 1 }, { asset: 'ship', depth: 1.2 }] });
    const noShip = removePicture(film, 'ship');
    expect(noShip.shots[0]!.layers).toEqual([{ asset: 'harbour', depth: 1 }]);
    expect(setReference(film, 'ship', null).assets[1]).not.toHaveProperty('reference');
    expect(setReference(film, 'harbour', 'portrait').assets[0]!.reference).toBe('portrait');
    const noHarbour = removePicture(film, 'harbour');
    expect(noHarbour.assets[0]!.reference).toBeUndefined();
    expect(saveProblem(removePicture(noShip, 'harbour'))).toBe('Shot 1 shows no picture');
  });

  it('a shot paired with a removed shot loses the pairing', () => {
    let film = addShot(addShot(addPicture(blankFilm('character', 'Aria'), { prompt: 'harbour' })));
    film = updateShot(film, film.shots[1]!.id, { pairOf: film.shots[0]!.id });
    expect(removeShot(film, film.shots[0]!.id).shots[0]!.pairOf).toBeUndefined();
  });
});

describe('an old slideshow board', () => {
  it('becomes a film: a shot per slide, its caption read a sentence a line', () => {
    const film = filmFromSlides([
      { url: '/api/campaigns/g/party/aria/storyboard/1', caption: 'My sister coughed. The healer came at dawn.' },
      { url: '/api/campaigns/g/party/aria/storyboard/2', caption: '' },
    ], 'character', 'Aria');
    expect(film.assets.map(a => [a.id, a.url])).toEqual([['slide-1', '/api/campaigns/g/party/aria/storyboard/1'], ['slide-2', '/api/campaigns/g/party/aria/storyboard/2']]);
    expect(film.shots.map(s => s.layers[0]!.asset)).toEqual(['slide-1', 'slide-2']);
    expect(film.shots[0]!.lines).toEqual(['My sister coughed.', 'The healer came at dawn.']);
    expect(film.shots[1]!.lines).toEqual([]);
    expect(saveProblem(film)).toBeNull();
  });
});

describe('a plain camera move', () => {
  it("is read off the camera, set over the shot's own easing, and none when set by hand", () => {
    let film = addShot(addPicture(blankFilm('character', 'Aria'), { prompt: 'harbour' }));
    const id = film.shots[0]!.id;
    expect(cameraMove(film.shots[0]!.camera)).toBe('push');
    film = updateShot(film, id, { camera: { ...film.shots[0]!.camera, easing: 'linear' } });
    film = setCameraMove(film, id, 'pan-left');
    expect(film.shots[0]!.camera).toMatchObject({ from: { x: 65 }, to: { x: 35 }, easing: 'linear' });
    expect(cameraMove(film.shots[0]!.camera)).toBe('pan-left');
    film = updateShot(film, id, { camera: { ...film.shots[0]!.camera, to: { x: 40, y: 50, zoom: 125 } } });
    expect(cameraMove(film.shots[0]!.camera)).toBeNull();
    expect(shotsUsing(film, 'harbour')).toEqual([1]);
  });
});
