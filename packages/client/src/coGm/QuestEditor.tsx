import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DENOMINATIONS, type CurrencyDenomination, type GmWorldListing, type Quest, type QuestlineStatus } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import { useQuestEditor, type GoalDraft, type QuestDraft } from './useQuestEditor.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The game's Quests and Plot Hooks area (or the VDM tagged in): the AI may write a quest. */
  aiOn: boolean;
  /** A quest opened from elsewhere, until it's open here; a questline's store changing; a saved quest's record, under it
   * (GmCatalog). */
  wanted?: string | null;
  onWantedOpen?: () => void;
  onSaved?: () => void;
  record?: (questId: string) => ReactNode;
}

const QUEST_STATUS: { value: Quest['status']; label: string }[] = [
  { value: 'undiscovered', label: 'Hidden from players' },
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Done' },
  { value: 'failed', label: 'Failed' },
];
/** Resolved only through Resolve and Pay. */
const LINE_STATUS: { value: QuestlineStatus; label: string }[] = [
  { value: 'dormant', label: 'Not started' },
  { value: 'active', label: 'Under way' },
  { value: 'complete', label: 'Goals met, not handed in' },
  { value: 'lost', label: 'Lost' },
];

/** A list of goals: the state of the world that marks it done, and (for a quest) the task players are shown. */
function Goals({ goals, withTask, onChange, label }: { goals: GoalDraft[]; withTask: boolean; onChange: (g: GoalDraft[]) => void; label: string }) {
  const set = (i: number, g: GoalDraft) => onChange(goals.map((x, j) => (j === i ? g : x)));
  return (
    <fieldset className="gm-quest-goals">
      <legend>{label}</legend>
      {goals.map((g, i) => (
        <div key={g.id ?? i} className="gm-row">
          <Input label="Done when" placeholder="The bridge stands again" value={g.text} onChange={e => set(i, { ...g, text: e.target.value })} />
          {withTask && <Input label="Players see" placeholder="Rebuild the bridge" value={g.task ?? ''} onChange={e => set(i, { ...g, task: e.target.value })} />}
          <Button size="sm" variant="ghost" color="danger" aria-label={`Remove goal ${i + 1}`} onClick={() => onChange(goals.filter((_, j) => j !== i))}>✕</Button>
        </div>
      ))}
      <Button size="sm" variant="ghost" aria-label={`Add to ${label}`} onClick={() => onChange([...goals, { text: '' }])}>Add Goal</Button>
    </fieldset>
  );
}

const pickOf = (list: GmWorldListing[], label: string, value: string | undefined, onChange: (v: string) => void) => (
  <Select label={label} value={value ?? ''} onChange={e => onChange(e.target.value)}>
    <option value="">None</option>
    {list.map(l => <option key={l.slug} value={l.slug}>{l.name}</option>)}
  </Select>
);

/**
 * The quest editor (docs/CO-GM.md, Quests): questlines and their quests, written by hand or from an idea by the AI,
 * saved into the stores the VDM writes. A quest is hidden from players until set Open; Resolve and Pay hands the
 * questline in and pays its coin to the party, once.
 */
export default function QuestEditor({ campaignId, platform, aiOn, record, ...asked }: Props) {
  const q = useQuestEditor(campaignId, platform, asked);
  const sections = useRef(new Map<string, HTMLElement>());
  // A questline holds several quests: the one asked for is brought into view.
  useEffect(() => { if (q.shown) sections.current.get(q.shown)?.scrollIntoView?.({ block: 'nearest' }); }, [q.shown]);
  const [idea, setIdea] = useState('');
  const o = q.open;
  const line = o?.line;
  const resolved = line?.status === 'resolved';
  const editLine = (patch: Partial<NonNullable<typeof line>>) => o && q.edit({ ...o, line: { ...o.line, ...patch } });
  const editQuest = (i: number, patch: Partial<QuestDraft>) => o && q.edit({ ...o, quests: o.quests.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const coin = line?.reward?.coin;
  const setReward = (text: string, amount: number, denom: CurrencyDenomination) => editLine({ reward: { ...line?.reward, text, ...(amount > 0 ? { coin: { denom, amount } } : { coin: undefined }) } });

  return (
    <div className="gm-quests">
      <div className="gm-quest-list">
        <Button size="sm" variant="outline" onClick={q.newLine}>New Questline</Button>
        <ul className="gm-world-list" aria-label="Questlines">
          {q.lines.map(l => (
            <li key={l.line.id}><Button size="sm" variant={line?.id === l.line.id ? 'fill' : 'ghost'} onClick={() => q.pick(l)}>{l.line.name}</Button></li>
          ))}
        </ul>
      </div>

      <div className="gm-quest-form">
        {q.error && <p className="gm-refusal" role="alert">{q.error}</p>}
        {q.busy && <p className="gm-hint">Working…</p>}
        {aiOn && (
          <div className="gm-row">
            <Textarea label="Idea for the AI" rows={2} maxLength={1000} placeholder="Someone keeps stealing the town's well rope" value={idea} onChange={e => setIdea(e.target.value)} />
            <Button size="sm" variant="outline" color="secondary" disabled={!!q.busy || !idea.trim()} onClick={() => q.ai(idea)}>AI: Write Quest</Button>
          </div>
        )}
        {o && line ? (
          <>
            <div className="gm-row">
              <Input label="Questline name" value={line.name} onChange={e => editLine({ name: e.target.value })} />
              {resolved
                ? <p className="gm-hint">Handed in and paid.</p>
                : (
                  <Select label="Questline status" value={line.status} onChange={e => editLine({ status: e.target.value as QuestlineStatus })}>
                    {LINE_STATUS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </Select>
                )}
            </div>
            <Goals label="Questline goals" goals={line.goals} withTask={false} onChange={goals => editLine({ goals })} />
            <div className="gm-row">
              <Input label="Reward" placeholder="A purse of gold and the mayor's thanks" value={line.reward?.text ?? ''} onChange={e => setReward(e.target.value, coin?.amount ?? 0, coin?.denom ?? 'gold')} />
              <Input label="Coin paid" type="number" min={0} value={coin?.amount ?? 0} onChange={e => setReward(line.reward?.text ?? '', Math.max(0, Math.round(Number(e.target.value) || 0)), coin?.denom ?? 'gold')} />
              <Select label="Coin" value={coin?.denom ?? 'gold'} onChange={e => setReward(line.reward?.text ?? '', coin?.amount ?? 0, e.target.value as CurrencyDenomination)}>
                {DENOMINATIONS.map(d => <option key={d} value={d}>{d}</option>)}
              </Select>
              {pickOf(q.people, 'Handed in to', line.resolver?.kind === 'npc' ? line.resolver.id : undefined, id => editLine({ resolver: id ? { kind: 'npc', id } : undefined }))}
            </div>

            {o.quests.map((x, i) => (
              <section key={x.id || i} className="gm-panel" aria-label={`Quest ${i + 1}`}
                ref={el => { if (el && x.id) sections.current.set(x.id, el); else if (x.id) sections.current.delete(x.id); }}>
                <div className="gm-row">
                  <Input label="Quest name" value={x.name} onChange={e => editQuest(i, { name: e.target.value })} />
                  <Select label="Status" value={x.status ?? 'undiscovered'} onChange={e => editQuest(i, { status: e.target.value as Quest['status'] })}>
                    {QUEST_STATUS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </Select>
                </div>
                <Textarea label="What players are told" rows={3} value={x.description} onChange={e => editQuest(i, { description: e.target.value })} />
                <div className="gm-row">
                  {pickOf(q.people, 'Who', x.relatedNpc, v => editQuest(i, { relatedNpc: v || undefined }))}
                  {pickOf(q.places, 'Where', x.relatedLocation, v => editQuest(i, { relatedLocation: v || undefined }))}
                </div>
                <Goals label="Quest goals" goals={x.goals} withTask onChange={goals => editQuest(i, { goals })} />
                {x.id && record?.(x.id)}
              </section>
            ))}

            <div className="gm-row">
              <Button size="sm" variant="ghost" onClick={q.addQuest}>Add Quest</Button>
              <Button disabled={!line.name.trim() || !!q.busy} onClick={q.save}>Save</Button>
              {line.id && !resolved && <Button variant="outline" disabled={!!q.busy} onClick={q.resolve}>Resolve and Pay</Button>}
              <Button variant="ghost" color="danger" disabled={!!q.busy} onClick={q.remove}>Delete</Button>
            </div>
          </>
        ) : <p className="gm-hint">Pick a questline, start a new one, or have the AI write one.</p>}
      </div>
    </div>
  );
}
