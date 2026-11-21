import { useEffect, useState, type FormEvent } from 'react';
import type { Reminder, ReminderRepeat } from 'shared';
import { REMINDER_LEADS, REMINDER_NOTES_MAX, REMINDER_REPEATS, REMINDER_TITLE_MAX } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { Input } from './components/Input/Input.tsx';
import { Select } from './components/Select/Select.tsx';
import { Textarea } from './components/Textarea/Textarea.tsx';

export type ReminderDraft = Omit<Reminder, 'id'> & { id?: string };

const LEAD_LABELS: Record<typeof REMINDER_LEADS[number], string> = { 0: 'At the time', 900: '15 minutes before', 3600: '1 hour before', 86400: '1 day before', 604800: '1 week before' };
const REPEAT_LABELS: Record<ReminderRepeat, string> = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };

const DAY = 86400;
const pad = (n: number) => String(n).padStart(2, '0');
const toClock = (secs: number) => `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs % 3600 / 60))}`;

interface Props {
  /** The reminder to edit, or a new one's starting values. The time field moves it within its own (first) day. */
  draft: ReminderDraft;
  onSave: (draft: ReminderDraft) => void;
  onDelete: (id: string) => void;
  onCancel: () => void;
}

/** Create or edit one reminder, in a modal over the calendar: its title, time, how far ahead it pings, repeat and notes. */
export default function ReminderForm({ draft, onSave, onDelete, onCancel }: Props) {
  const dayStart = Math.floor(draft.at / DAY) * DAY;
  const [form, setForm] = useState({ ...draft, clock: toClock(draft.at - dayStart) });
  const [h, m] = form.clock.split(':').map(Number);
  const valid = form.title.trim() !== '' && Number.isFinite(h) && Number.isFinite(m);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const { id, notes, beforeSecs, repeat } = form;
    onSave({ ...(id ? { id } : {}), title: form.title.trim(), ...(notes ? { notes } : {}), beforeSecs, repeat, at: dayStart + Math.min(DAY - 60, h! * 3600 + m! * 60) });
  }

  // Escape closes this, not the calendar under it (CalendarOverlay listens on window too, without capture).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onCancel(); }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  return (
    <div className="modal-overlay modal-overlay--above-sheet" onClick={onCancel}>
      <dialog className="modal reminder-form" open aria-labelledby="reminder-form-title" onClick={e => e.stopPropagation()}>
        <form onSubmit={submit}>
          <h2 className="modal-title" id="reminder-form-title">{draft.id ? 'Edit reminder' : 'New reminder'}</h2>
          <Input label="Title" value={form.title} maxLength={REMINDER_TITLE_MAX} autoFocus required onChange={e => setForm({ ...form, title: e.target.value })} />
          <Input label="Time" type="time" value={form.clock} required onChange={e => setForm({ ...form, clock: e.target.value })} />
          <Select label="Remind me" value={form.beforeSecs} onChange={e => setForm({ ...form, beforeSecs: Number(e.target.value) })}>
            {REMINDER_LEADS.map(s => <option key={s} value={s}>{LEAD_LABELS[s]}</option>)}
          </Select>
          <Select label="Repeat" value={form.repeat} onChange={e => setForm({ ...form, repeat: e.target.value as ReminderRepeat })}>
            {REMINDER_REPEATS.map(r => <option key={r} value={r}>{REPEAT_LABELS[r]}</option>)}
          </Select>
          <Textarea label="Notes" value={form.notes ?? ''} maxLength={REMINDER_NOTES_MAX} rows={3} onChange={e => setForm({ ...form, notes: e.target.value })} />
          <div className="modal-actions">
            {draft.id && <Button type="button" variant="outline" color="danger" onClick={() => onDelete(draft.id!)}>Delete</Button>}
            <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
            <Button type="submit" disabled={!valid}>Save</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
