import { useEffect, useState, type ChangeEvent } from 'react';
import { faceLineages, formatDate, isSrdPeople, playable, type NpcFaceGender, type NpcFaceMap, type NpcFaceSet } from 'shared';
import { Button } from './components/Button/Button.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import { useAppMeta } from './AppMetaContext.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;
const GENDERS: NpcFaceGender[] = ['Male', 'Female'];

interface Props {
  adminToken: string;
  onHome: () => void;
}

interface Selected { gender: NpcFaceGender; setId: string }

const faceSrc = (species: string, gender: NpcFaceGender, setId: string, face: string) =>
  `${API}/api/npc-faces/${encodeURIComponent(species)}/${gender}/${setId}/${face}`;

// NPC face sets (api npcFaces.ts): species on the left, that species' lineage tabs and Male and Female sets in the
// middle, the chosen set's 25 faces on the right. A friendly humanoid NPC in a dungeon wears one of these as its token.
// Non-SRD species and lineages only show in development, badged so the release essentials stand out.
export default function AdminFacesPage({ adminToken, onHome }: Props) {
  const { enabledSources } = useAppMeta();
  const { species: allSpecies } = playable(enabledSources);
  const [map, setMap] = useState<NpcFaceMap>({});
  const [hasStyleRef, setHasStyleRef] = useState(false);
  const [styleRefVersion, setStyleRefVersion] = useState(0);
  const [species, setSpecies] = useState(allSpecies[0] ?? '');
  const [lineage, setLineage] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [generating, setGenerating] = useState<NpcFaceGender | null>(null);
  const [error, setError] = useState('');
  const headers = { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) };

  useEffect(() => {
    fetch(`${API}/api/npc-faces`, { headers: { ...adminTokenHeader(adminToken) } })
      .then(r => r.json() as Promise<{ map: NpcFaceMap; hasStyleRef: boolean }>)
      .then(d => { setMap(d.map); setHasStyleRef(d.hasStyleRef); })
      .catch(() => setError('Could not load face sets'));
  }, [adminToken]);

  async function send(url: string, init: RequestInit): Promise<{ map?: NpcFaceMap; id?: string } | null> {
    setError('');
    const r = await fetch(`${API}${url}`, { headers, ...init });
    const data = await r.json() as { map?: NpcFaceMap; id?: string; error?: string };
    if (!r.ok) { setError(data.error ?? 'Request failed'); return null; }
    if (data.map) setMap(data.map);
    return data;
  }

  async function generate(gender: NpcFaceGender) {
    setGenerating(gender);
    const data = await send('/api/npc-faces/generate', { method: 'POST', body: JSON.stringify({ species, gender, subspecies: activeLineage }) }).catch(() => null);
    setGenerating(null);
    if (data?.id) setSelected({ gender, setId: data.id });
  }

  async function erase(gender: NpcFaceGender, setId: string, face?: string) {
    if (!face && !window.confirm('Delete this whole face set?')) return;
    const data = await send(`/api/npc-faces/${encodeURIComponent(species)}/${gender}/${setId}${face ? `/${face}` : ''}`, { method: 'DELETE' });
    if (data && !face && selected?.setId === setId) setSelected(null);
  }

  function uploadStyleRef(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const base64image = String(reader.result).split(',')[1] ?? '';
      const ok = await send('/api/npc-faces/style-ref', { method: 'POST', body: JSON.stringify({ base64image }) });
      if (ok) { setHasStyleRef(true); setStyleRefVersion(v => v + 1); }
    };
    reader.readAsDataURL(file);
  }

  const lineages = faceLineages(species, enabledSources);
  // A species with lineages always has one picked — sets are per lineage (a Drow never shares a High Elf's faces).
  const activeLineage = lineages.some(l => l.name === lineage) ? lineage : lineages[0]?.name;
  const setsFor = (gender: NpcFaceGender): NpcFaceSet[] => (map[species]?.[gender] ?? []).filter(s => s.subspecies === activeLineage);
  const lineageCount = (name: string) => GENDERS.reduce((n, g) => n + (map[species]?.[g] ?? []).filter(s => s.subspecies === name).length, 0);
  const nonSrd = <span className="faces-non-srd">non-SRD</span>;
  const current = selected && setsFor(selected.gender).find(s => s.id === selected.setId);

  async function eraseStyleRef() {
    if (await send('/api/npc-faces/style-ref', { method: 'DELETE' })) setHasStyleRef(false);
  }

  const styleRef = (
    <div className="faces-style-ref">
      <Tooltip as="label" text="Generations copy this image's art style" className="faces-style-ref">
        {hasStyleRef
          ? <img src={`${API}/api/npc-faces/style-ref?v=${styleRefVersion}`} alt="Style reference" className="faces-style-ref-img" onError={() => setHasStyleRef(false)} />
          : <span className="faces-style-ref-empty">No style ref</span>}
        <span className="btn btn--outline btn--secondary btn--sm">{hasStyleRef ? 'Replace style ref' : 'Upload style ref'}</span>
        <input type="file" accept="image/*" className="faces-file-input" onChange={uploadStyleRef} />
      </Tooltip>
      {hasStyleRef && <Button size="sm" variant="outline" color="danger" onClick={eraseStyleRef}>Erase style ref</Button>}
    </div>
  );

  return (
    <AdminPageShell title="NPC Faces" onHome={onHome} actions={styleRef}>
      {error && <p className="admin-error faces-error">{error}</p>}
      <div className="faces-layout">
        <nav className="faces-col admin-table-card" aria-label="Species">
          {allSpecies.map(s => (
            <Button key={s} variant="ghost" className="faces-row" aria-pressed={s === species} onClick={() => { setSpecies(s); setSelected(null); }}>
              <span>{s} {!isSrdPeople(s) && nonSrd}</span>
              <span className="admin-module-counts">{GENDERS.reduce((n, g) => n + (map[s]?.[g]?.length ?? 0), 0)}</span>
            </Button>
          ))}
        </nav>

        <div className="faces-col admin-table-card">
          {lineages.length > 0 && (
            <div className="faces-lineages" role="group" aria-label={`${species} lineage`}>
              {lineages.map(l => (
                <Button key={l.name} variant="outline" size="sm" aria-pressed={l.name === activeLineage} onClick={() => { setLineage(l.name); setSelected(null); }}>
                  {l.name} <span className="admin-module-counts">{lineageCount(l.name)}</span> {!l.srd && nonSrd}
                </Button>
              ))}
            </div>
          )}
          {GENDERS.map(gender => (
            <section key={gender} className="faces-gender">
              <div className="faces-gender-head">
                <h2 className="faces-gender-title">{gender}</h2>
                <Button size="sm" disabled={generating !== null} onClick={() => generate(gender)}>
                  {generating === gender ? 'Generating…' : 'Generate set'}
                </Button>
              </div>
              {setsFor(gender).length === 0 && <p className="admin-empty">No sets yet.</p>}
              {setsFor(gender).map((set, i) => (
                <div key={set.id} className="faces-set-row">
                  <Button variant="ghost" className="faces-row" aria-pressed={selected?.setId === set.id} onClick={() => setSelected({ gender, setId: set.id })}>
                    <span>Set {i + 1}</span>
                    <span className="admin-module-counts">{set.faces.length} faces · {formatDate(set.createdAt)}</span>
                  </Button>
                  <Button size="sm" variant="ghost" color="danger" aria-label={`Delete ${gender} set ${i + 1}`} onClick={() => erase(gender, set.id)}>✕</Button>
                </div>
              ))}
            </section>
          ))}

        </div>

        <div className="faces-detail admin-table-card">
          {!current || !selected
            ? <p className="admin-empty">Pick a face set.</p>
            : (
              <>
                <div className="faces-gender-head">
                  <h2 className="faces-gender-title">{activeLineage ?? species} · {selected.gender}</h2>
                  <Button size="sm" variant="outline" color="danger" onClick={() => erase(selected.gender, current.id)}>Delete set</Button>
                </div>
                <div className="faces-grid">
                  {current.faces.map(face => (
                    <div key={face} className="faces-cell">
                      <img src={faceSrc(species, selected.gender, current.id, face)} alt={face} className="admin-gallery-img" />
                      <Button size="sm" variant="fill" color="danger" className="faces-erase" aria-label={`Erase ${face}`} onClick={() => erase(selected.gender, current.id, face)}>✕</Button>
                    </div>
                  ))}
                </div>
              </>
            )}

        </div>
      </div>
    </AdminPageShell>
  );
}
