import { GM_WORLD_FIELDS, SPECIES, type GmFactionForm, type GmPlaceForm, type GmWorldForm, type GmWorldKind, type GmWorldListing } from 'shared';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import { factionColour } from './drawFactions.ts';

/** How each field shows: its label, and whether it's prose or a pick of the game's places. */
export const FIELD: Record<string, { label: string; long?: boolean; place?: boolean }> = {
  name: { label: 'Name' }, role: { label: 'Role' }, race: { label: 'Race' }, gender: { label: 'Gender' }, occupation: { label: 'Occupation' },
  foundAt: { label: 'Found at', place: true }, personality: { label: 'Personality', long: true }, motivation: { label: 'Motivation', long: true },
  secret: { label: 'Secret', long: true }, faction: { label: 'Faction' }, crossFactionTie: { label: 'Tie to another faction', long: true },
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

/** A person's fields that are a pick: the race (the faces know these species), gender (Male or Female, as the faces and
 * voices read it) and faction (by name, as the profile line holds it). */
const NPC_GENDERS = ['Male', 'Female'];

/** One entry's fields, the lines of its profile (api worldProfiles.ts). */
export default function WorldForm({ kind, slug, form, places, people, factions, onChange, hide = [] }: Props) {
  const values = form as unknown as Record<string, string>;
  const set = (key: string, value: string) => onChange({ ...form, [key]: value } as GmWorldForm);
  const choices: Record<string, readonly string[]> = kind === 'npc'
    ? { race: SPECIES, gender: NPC_GENDERS, faction: ['Independent', ...factions.map(f => f.name)] }
    : {};
  return (
    <div className="gm-world-form">
      {GM_WORLD_FIELDS[kind].filter(key => !hide.includes(key)).map(key => {
        const f = FIELD[key]!;
        if (f.place) {
          // A person's Found at is where the GM last put them, as the list has it now: shown, never picked here.
          const placed = kind === 'npc' && key === 'foundAt';
          const person = placed ? people.find(p => p.slug === slug) : undefined;
          return (
            <Select key={key} label={f.label} value={person ? person.foundAt ?? '' : values[key]} disabled={placed} hint={placed ? 'Drag them from Folders onto a scene or settlement.' : undefined} onChange={e => set(key, e.target.value)}>
              <option value="">None</option>
              {places.filter(p => !(kind === 'location' && p.slug === slug)).map(p => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </Select>
          );
        }
        const pick = choices[key];
        if (pick) {
          // A stored value matches its choice whatever its case ("gnome" is Gnome; the faces and voices read either). One
          // not on the list (written in play, or by world gen in its own words) stays a choice.
          const stored = values[key] ?? '';
          const now = pick.find(o => o.toLowerCase() === stored.toLowerCase()) ?? stored;
          const options = now && !pick.includes(now) ? [...pick, now] : pick;
          return (
            <Select key={key} label={f.label} value={now} onChange={e => set(key, e.target.value)}>
              <option value="">—</option>
              {options.map(o => <option key={o} value={o}>{o}</option>)}
            </Select>
          );
        }
        if (f.long) return <Textarea key={key} label={f.label} rows={2} value={values[key]} onChange={e => set(key, e.target.value)} />;
        return <Input key={key} label={f.label} value={values[key]} maxLength={key === 'name' ? 120 : undefined} onChange={e => set(key, e.target.value)} />;
      })}
      {/* shortcut: a new faction shows the '' slug's default until saved, then its own slug's; pin it here to keep one. */}
      {kind === 'faction' && (
        <Input label="Map colour" type="color" className="gm-colour-input" value={factionColour(slug, (form as GmFactionForm).colour)} onChange={e => set('colour', e.target.value)} />
      )}
      {kind === 'location' && (form as GmPlaceForm).people.length > 0 && (
        <p className="gm-hint">{`People here: ${(form as GmPlaceForm).people.map(s => people.find(p => p.slug === s)?.name ?? s).join(', ')}`}</p>
      )}
    </div>
  );
}
