import { useEffect, useMemo, useState } from 'react';
import type { ArenaTile, GmPaletteProp, GmUpload } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { API, gmFetch, gmPost } from './gmFetch.ts';
import type { EditorState } from './arenaPress.ts';
import { base64Of } from '../base64Of.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  state: EditorState;
  set: (patch: Partial<EditorState>) => void;
}

const titled = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
const has = (text: string, find: string) => text.toLowerCase().includes(find.trim().toLowerCase());

/** What the tool in hand draws with: every stored tileset's materials (paint), the prop catalogue by setting and
 * category (prop), or the game's upload folder (image). */
export default function ArenaPalette({ campaignId, platform, state, set }: Props) {
  const [tiles, setTiles] = useState<Record<string, Record<string, string[]>>>({});
  const [props, setProps] = useState<GmPaletteProp[]>([]);
  const [uploads, setUploads] = useState<GmUpload[]>([]);
  const [find, setFind] = useState('');
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    void fetch(`${API}/api/tilesets/manifest`).then(r => r.json()).then(setTiles, () => {});
    void gmFetch<{ props: GmPaletteProp[] }>(campaignId, 'palette', platform).then(r => setProps(r.props), () => {});
    void gmFetch<GmUpload[]>(campaignId, 'uploads', platform).then(setUploads, () => {});
  }, [campaignId, platform]);

  // Props by "setting / tone", then category.
  const groups = useMemo(() => {
    const out = new Map<string, Map<string, GmPaletteProp[]>>();
    for (const p of props.filter(p => has(`${p.noun} ${p.category}`, find))) {
      const bucket = `${titled(p.setting)} / ${titled(p.tone)}`;
      const cats = out.get(bucket) ?? new Map<string, GmPaletteProp[]>();
      cats.set(p.category, [...(cats.get(p.category) ?? []), p]);
      out.set(bucket, cats);
    }
    return out;
  }, [props, find]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setFailed(null);
    try {
      const made = await gmPost<GmUpload>(campaignId, 'uploads', { base64image: await base64Of(file) }, platform);
      setUploads(u => [...u, made]);
      set({ image: made });
    } catch {
      setFailed('That image could not be uploaded: a PNG, JPEG or WebP up to 10 MB.');
    }
  };

  if (state.tool === 'paint') {
    const pickedTile = (t: ArenaTile) => state.tile?.theme === t.theme && state.tile.material === t.material;
    return (
      <section className="gm-panel arena-palette" aria-label="Tiles">
        <input type="search" className="modal-input" aria-label="Find a tile" placeholder="Find a tile…" value={find} onChange={e => setFind(e.target.value)} />
        {Object.entries(tiles).map(([theme, materials]) => {
          const shown = Object.entries(materials).filter(([m]) => m !== 'source' && m !== 'source_extended' && has(`${theme} ${m}`, find));
          return shown.length ? (
            <div key={theme} className="arena-palette-group">
              <h4 className="arena-palette-heading">{titled(theme)}</h4>
              <div className="arena-palette-grid">
                {shown.map(([material, urls]) => (
                  <button key={material} type="button" className="arena-swatch" aria-label={`${theme}: ${material}`} aria-pressed={pickedTile({ theme, material })}
                    onClick={() => set({ tile: { theme, material } })}>
                    {urls[0] && <img src={`${API}${urls[0]}`} alt="" />}
                    <span>{material}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null;
        })}
      </section>
    );
  }

  if (state.tool === 'prop') {
    return (
      <section className="gm-panel arena-palette" aria-label="Props">
        <input type="search" className="modal-input" aria-label="Find a prop" placeholder="Find a prop…" value={find} onChange={e => setFind(e.target.value)} />
        {[...groups].map(([bucket, cats]) => (
          <div key={bucket} className="arena-palette-group">
            <h4 className="arena-palette-heading">{bucket}</h4>
            {[...cats].map(([category, list]) => (
              <div key={category}>
                <h5 className="arena-palette-sub">{titled(category)}</h5>
                <div className="arena-palette-grid">
                  {list.map(p => (
                    <button key={p.url} type="button" className="arena-swatch" aria-label={titled(p.noun)} aria-pressed={state.prop?.url === p.url} onClick={() => set({ prop: p })}>
                      <img src={`${API}${p.url}`} alt="" />
                      <span>{titled(p.noun)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>
    );
  }

  if (state.tool === 'image') {
    return (
      <section className="gm-panel arena-palette" aria-label="Images">
        <label className="arena-upload">
          <span>Upload an image</span>
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void upload(e.target.files?.[0])} />
        </label>
        {failed && <p className="gm-refusal" role="alert">{failed}</p>}
        <div className="arena-palette-grid">
          {uploads.map(u => (
            <button key={u.file} type="button" className="arena-swatch" aria-label={u.file} aria-pressed={state.image?.file === u.file} onClick={() => set({ image: u })}>
              <img src={`${API}${u.url}`} alt="" />
            </button>
          ))}
        </div>
        <p className="gm-empty">Drag a box on the map to lay the picked image there.</p>
      </section>
    );
  }
  return null;
}
