import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Character, RestChoiceAnswer, RestChoiceFeature, Spell } from 'shared';
import { gridSwaps, restChoiceFeatures, restChoicesError, spellSlotsLeft, spellSlotTable } from 'shared';
import { Button } from './components/Button/Button.tsx';
import ChoicePicker from './character-creation/ChoicePicker.tsx';
import TileGrid from './character-creation/TileGrid.tsx';
import { API } from './characterSheet/helpers.tsx';
import { dispatch, on } from './events.ts';

/**
 * After a rest, every feature this character may change (shared rules/restChoices.ts), laid out like the Level Up
 * screen. Open while the server has pendingRestChoices set; Cancel keeps everything, Confirm sends the picks — both
 * behind a "locked until your next rest" check. The server re-checks every pick.
 */
export function RestChoicesOverlay({ character }: { character: Character }) {
  const pending = character.pendingRestChoices;
  const [allSpells, setAllSpells] = useState<Spell[]>([]);
  const [answer, setAnswer] = useState<RestChoiceAnswer>({});
  const [confirming, setConfirming] = useState<'cancel' | 'confirm' | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    if (!pending || allSpells.length) return;
    fetch(`${API}/api/spells`).then(r => r.json()).then((all: Spell[]) => setAllSpells(all)).catch(() => {});
  }, [pending, allSpells.length]);

  useEffect(() => on('vtt:rest:choices:result', result => {
    if (!result.ok) setRefusal(result.error);
    else { setAnswer({}); setRefusal(null); }
  }), []);

  const features = useMemo(
    () => (pending && allSpells.length ? restChoiceFeatures(character, pending.restType, allSpells).filter(f => pending.keys.includes(f.key)) : []),
    [character, pending, allSpells],
  );
  if (!pending || !features.length) return null;

  const restName = pending.restType === 'long' ? 'Long Rest' : 'Short Rest';
  const nextRest = pending.restType === 'long' ? 'Long Rest' : 'Short or Long Rest';
  const valueOf = (f: RestChoiceFeature) => answer[f.key] ?? (f.target.type === 'arcaneRecovery' ? [] : f.current);
  const set = (key: string, value: RestChoiceAnswer[string]) => setAnswer(prev => ({ ...prev, [key]: value }));
  const invalid = restChoicesError(features, answer);

  function submit(kind: 'cancel' | 'confirm') {
    setConfirming(null);
    dispatch('vtt:rest:choices:submit', { answer: kind === 'cancel' ? {} : answer });
  }

  return (
    <div className="sheet-scrim">
      <div className="sheet-panel level-up-panel">
        <div className="sheet-topbar">
          <div className="sheet-identity">
            <p className="sheet-name">After the {restName}</p>
            <p className="sheet-subtitle">{character.name} · choose what to change before you set out</p>
          </div>
        </div>

        <div className="sheet-content level-up-content">
          {features.map(f => (
            <div key={f.key} className="level-up-section">
              {f.target.type === 'grid' ? (
                <PrepareTiles feature={f} spells={allSpells} value={valueOf(f) as (string | null)[]} onChange={next => set(f.key, next)} />
              ) : f.target.type === 'arcaneRecovery' ? (
                <ArcaneRecovery character={character} feature={f} budget={f.target.budget} value={valueOf(f) as number[]} onChange={next => set(f.key, next)} />
              ) : (
                <>
                  <p className="level-up-hp-total">{f.description}</p>
                  <ChoicePicker
                    title={f.label}
                    options={[...f.current.filter((n): n is string => n !== null), ...f.options].map(name => ({ name, description: describe(f, name, allSpells) }))}
                    selected={valueOf(f) as string[]}
                    {...(f.current.length > 1 ? { max: f.current.length } : {})}
                    onToggle={name => set(f.key, toggled(f, valueOf(f) as string[], name))}
                  />
                </>
              )}
            </div>
          ))}
        </div>

        <div className="level-up-actions">
          {(refusal ?? invalid) && <p className="modal-error">{refusal ?? invalid}</p>}
          <Button variant="ghost" className="sheet-rest-btn" onClick={() => setConfirming('cancel')}>Cancel</Button>
          <Button
            variant="ghost"
            className={`sheet-levelup-btn${invalid ? '' : ' sheet-levelup-btn--ready'}`}
            disabled={!!invalid}
            onClick={() => setConfirming('confirm')}
          >
            Confirm
          </Button>
        </div>
      </div>

      {confirming && createPortal(
        <div className="modal-overlay modal-overlay--above-sheet" onClick={() => setConfirming(null)}>
          <dialog className="modal campaign-modal" open onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{confirming === 'cancel' ? 'Keep your current choices?' : 'Lock in these choices?'}</h2>
            </div>
            <div className="modal-form">
              <p>You won't be able to change {confirming === 'cancel' ? 'these' : 'them'} again until you finish your next {nextRest}.</p>
            </div>
            <div className="modal-actions">
              <Button variant="outline" color="secondary" onClick={() => setConfirming(null)}>Back</Button>
              <Button onClick={() => submit(confirming)}>{confirming === 'cancel' ? 'Keep Them' : 'Confirm'}</Button>
            </div>
          </dialog>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** A picker option's detail text: the feature's own description of it, or the spell's. */
function describe(f: RestChoiceFeature, name: string, spells: Spell[]): string {
  if (f.describe?.[name]) return f.describe[name];
  const s = spells.find(x => x.name === name);
  return s ? `${s.levelLabel} ${s.school} · ${s.castingTime} · ${s.range}. ${s.text}` : '';
}

/** ChoicePicker's toggle: single-pick features overwrite; multi-pick ones add (up to the count) or remove. */
function toggled(f: RestChoiceFeature, value: string[], name: string): string[] {
  if (f.current.length <= 1) return [name];
  return value.includes(name) ? value.filter(n => n !== name) : [...value, name];
}

/**
 * A class's prepared spells as character creation's spell tiles: selected = prepared. Click a prepared one to drop it,
 * an unprepared one to fill a free slot. Full grid or no changes left: the rest dim (still hoverable for details).
 */
function PrepareTiles({ feature, spells, value, onChange }: { feature: RestChoiceFeature; spells: Spell[]; value: (string | null)[]; onChange: (next: (string | null)[]) => void }) {
  const [hovered, setHovered] = useState<Spell | null>(null);
  const prepared = value.filter((n): n is string => n !== null);
  const names = [...feature.current.filter((n): n is string => n !== null), ...feature.options];
  const tiles = names.map(n => spells.find(s => s.name === n)).filter((s): s is Spell => !!s).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  const swaps = gridSwaps(feature.current, value);
  const full = prepared.length >= value.length;
  const outOfSwaps = feature.maxSwaps !== null && swaps >= feature.maxSwaps;

  function toggle(name: string) {
    if (prepared.includes(name)) {
      const kept = prepared.filter(n => n !== name);
      return onChange([...kept, ...Array<null>(value.length - kept.length).fill(null)]);
    }
    const isNew = !feature.current.includes(name);
    if (full || (isNew && outOfSwaps)) return;
    const slot = value.indexOf(null);
    onChange(value.map((n, i) => (i === slot ? name : n)));
  }

  return (
    <section className="spells-section">
      <div className="spells-section-header">
        <h3 className="spells-section-title">{feature.label}</h3>
        <span className="spells-section-counts">
          <span className={full ? 'spells-count spells-count--full' : 'spells-count'}>{prepared.length}/{value.length} prepared</span>
          {feature.maxSwaps !== null && <span className={outOfSwaps ? 'spells-count spells-count--full' : 'spells-count'}>{swaps}/{feature.maxSwaps} changed</span>}
        </span>
      </div>
      <p className="level-up-hp-total">{feature.description}</p>
      <div className="spells-tile-scroll">
        <TileGrid
          items={tiles.map(s => ({
            id: s.name,
            name: s.name,
            dimmed: !prepared.includes(s.name) && (full || (!feature.current.includes(s.name) && outOfSwaps)),
            meta: (
              <span className="spells-tile-tags">
                <span className="spells-tag">{s.levelLabel}</span>
                <span className="spells-tag">{s.school}</span>
                {s.isRitual && <span className="spells-tag spells-tag--ritual">Ritual</span>}
              </span>
            ),
          }))}
          selectedId={prepared}
          onSelect={toggle}
          onHover={name => setHovered(spells.find(s => s.name === name) ?? null)}
        />
      </div>
      {hovered ? (
        <div className="spells-detail">
          <div className="spells-detail-header">
            <span className="spells-detail-name">{hovered.name}</span>
            <span className="spells-detail-level">{hovered.levelLabel} · {hovered.school}{hovered.isRitual ? ' (Ritual)' : ''}</span>
          </div>
          <dl className="spells-detail-stats">
            <dt>Casting Time</dt><dd>{hovered.castingTime}</dd>
            <dt>Range</dt><dd>{hovered.range}</dd>
            <dt>Components</dt><dd>{hovered.components}</dd>
            <dt>Duration</dt><dd>{hovered.duration}</dd>
          </dl>
          <p className="spells-detail-text">{hovered.text}</p>
        </div>
      ) : (
        <p className="spells-empty">Hover a spell to see its details — click it to prepare it, click again to unprepare it.</p>
      )}
    </section>
  );
}

/** Arcane Recovery: how many spent slots of each level (1st–5th) to recover, within the level budget — the Level Up screen's steppers. */
function ArcaneRecovery({ character, feature, budget, value, onChange }: { character: Character; feature: RestChoiceFeature; budget: number; value: number[]; onChange: (next: number[]) => void }) {
  const used = character.spellSlotsUsed ?? [];
  const max = spellSlotTable(character).slots;
  const left = spellSlotsLeft(character).slots;
  const spent = value.reduce((sum, n, i) => sum + n * (i + 1), 0);
  const step = (i: number, d: number) => onChange(Array.from({ length: 5 }, (_, j) => Math.max(0, (value[j] ?? 0) + (j === i ? d : 0))));
  return (
    <>
      <p className="level-up-section-title">{feature.label} · {spent}/{budget} levels</p>
      <p className="level-up-hp-total">{feature.description}</p>
      <div className="level-up-abilities">
        {[0, 1, 2, 3, 4].filter(i => (used[i] ?? 0) > 0 && (max[i] ?? 0) > 0).map(i => (
          <div key={i} className="level-up-ability">
            <span className="level-up-ability-name">Level {i + 1}</span>
            <span className="level-up-ability-score">{left[i] ?? 0}/{max[i]}{(value[i] ?? 0) > 0 && ` → ${(left[i] ?? 0) + (value[i] ?? 0)}`}</span>
            <Button variant="ghost" className="sheet-rest-btn" disabled={!(value[i] ?? 0)} onClick={() => step(i, -1)}>−</Button>
            <Button variant="ghost" className="sheet-rest-btn" disabled={(value[i] ?? 0) >= (used[i] ?? 0) || spent + i + 1 > budget} onClick={() => step(i, 1)}>+</Button>
          </div>
        ))}
      </div>
    </>
  );
}
