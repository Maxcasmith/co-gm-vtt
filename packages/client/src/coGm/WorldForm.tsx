import { GM_WORLD_FIELDS, type GmFactionForm, type GmPlaceForm, type GmWorldForm, type GmWorldKind, type GmWorldListing } from 'shared';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import { factionColour } from './drawFactions.ts';

/** How each field shows: its label, and whether it's prose or a pick of the game's places. */
const FIELD: Record<string, { label: string; long?: boolean; place?: boolean }> = {
  name: { label: 'Name' }, role: { label: 'Role' }, race: { label: 'Race' }, gender: { label: 'Gender' }, occupation: { label: 'Occupation' },
  foundAt: { label: 'Found at', place: true }, personality: { label: 'Personality', long: true }, motivation: { label: 'Motivation', long: true },
  secret: { label: 'Secret', long: true }, faction: { label: 'Faction' }, crossFactionTie: { label: 'Tie to another faction' },
  extra: { label: 'Other lines', long: true }, description: { label: 'Description', long: true }, kind: { label: 'Kind' },
  in: { label: 'Inside', place: true }, dmNotes: { label: 'DM notes', long: true }, region: { label: 'Region', place: true },
  seat: { label: 'Seat', place: true }, goals: { label: 'Goals', long: true }, methods: { label: 'Methods', long: true },
};

interface Props {
  kind: GmWorldKind;
  slug: string;
  form: GmWorldForm;
  places: GmWorldListing[];
  people: GmWorldListing[];
  factions: GmWorldListing[];
  onChange: (form: GmWorldForm) => void;
  /** Fields shown elsewhere, or not asked here (a settlement's DM notes have their own pane; it sits inside nothing). */
  hide?: string[];
}

/** One entry's fields, the lines of its profile (api worldProfiles.ts). */
export default function WorldForm({ kind, slug, form, places, people, factions, onChange, hide = [] }: Props) {
  const values = form as unknown as Record<string, string>;
  const set = (key: string, value: string) => onChange({ ...form, [key]: value } as GmWorldForm);
  const factionList = `gm-world-factions-${slug || 'new'}`;
  return (
    <div className="gm-world-form">
      {GM_WORLD_FIELDS[kind].filter(key => !hide.includes(key)).map(key => {
        const f = FIELD[key]!;
        if (f.place) {
          return (
            <Select key={key} label={f.label} value={values[key]} onChange={e => set(key, e.target.value)}>
              <option value="">None</option>
              {places.filter(p => !(kind === 'location' && p.slug === slug)).map(p => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </Select>
          );
        }
        if (f.long) return <Textarea key={key} label={f.label} rows={2} value={values[key]} onChange={e => set(key, e.target.value)} />;
        return <Input key={key} label={f.label} value={values[key]} list={key === 'faction' ? factionList : undefined} maxLength={key === 'name' ? 120 : undefined} onChange={e => set(key, e.target.value)} />;
      })}
      {/* shortcut: a new faction shows the '' slug's default until saved, then its own slug's; pin it here to keep one. */}
      {kind === 'faction' && (
        <Input label="Map colour" type="color" className="gm-colour-input" value={factionColour(slug, (form as GmFactionForm).colour)} onChange={e => set('colour', e.target.value)} />
      )}
      {kind === 'npc' && <datalist id={factionList}>{['Independent', ...factions.map(f => f.name)].map(n => <option key={n} value={n} />)}</datalist>}
      {kind === 'location' && (form as GmPlaceForm).people.length > 0 && (
        <p className="gm-hint">{`People here: ${(form as GmPlaceForm).people.map(s => people.find(p => p.slug === s)?.name ?? s).join(', ')}`}</p>
      )}
    </div>
  );
}
