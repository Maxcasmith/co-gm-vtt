import { useEffect, useState } from 'react';
import type { Character, EnemySkill, StudyOption } from 'shared';
import { enemyMoveSummary, hasEnemySkill } from 'shared';
import { dispatch, on } from './events.ts';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import './styles/alert-swap.css'; // the right-docked .alert-swap-sidebar shell
import './styles/study.css';

type View =
  | { kind: 'moves'; targetId: string; targetName: string; moves: StudyOption[]; slots: number; known: EnemySkill[] }
  | { kind: 'full'; skill: EnemySkill; known: EnemySkill[] };

/**
 * The Study action, once it lands on a token (canvasPress → vtt:combat:study). A Hunter with the homebrew Hunter's Echo on gets
 * the creature's seen moves with their chance to learn (server: socketHandlers/enemySkill.ts) — or the illusion check, which
 * is what Study does for everyone else. A success with every slot full comes back here to replace a learned move or let it go.
 */
export default function StudySidebar({ character }: { character: Character }) {
  const [view, setView] = useState<View | null>(null);
  const skillOn = hasEnemySkill(character);

  useEffect(() => {
    const unsubs = [
      on('vtt:combat:study', ({ targetId, investigatorId, isCreature }) => {
        if (skillOn && isCreature) dispatch('vtt:combat:study:open', { targetId });
        else dispatch('vtt:combat:illusion:investigate', { targetId, investigatorId });
      }),
      on('vtt:combat:study:moves', payload => setView({ kind: 'moves', ...payload })),
      on('vtt:combat:study:full', payload => setView({ kind: 'full', ...payload })),
      on('vtt:combat:state', ({ active }) => { if (!active) setView(null); }),
    ];
    return () => unsubs.forEach(u => u());
  }, [skillOn]);

  if (!view) return null;

  if (view.kind === 'full') {
    const keep = (replaceId: string | null) => { dispatch('vtt:combat:study:keep', { replaceId }); setView(null); };
    return (
      <aside className="alert-swap-sidebar study-sidebar" aria-label="Hunter's Echo — slots full">
        <p className="alert-swap-eyebrow">Hunter's Echo — every slot is full</p>
        <p className="study-lede">You learned the {view.skill.from}&apos;s <strong>{view.skill.name}</strong>. Forget one move to keep it, or let it go.</p>
        <div className="study-list">
          {view.known.map(k => (
            <button key={`${k.from}:${k.id}`} type="button" className="study-move" onClick={() => keep(k.id)}>
              <span className="study-move-name">Forget {k.name} <span className="study-move-from">({k.from})</span></span>
              <span className="study-move-summary">{enemyMoveSummary(k.move)}</span>
            </button>
          ))}
        </div>
        <div className="alert-swap-actions">
          <Button variant="ghost" onClick={() => keep(null)}>Let {view.skill.name} go</Button>
        </div>
      </aside>
    );
  }

  const learn = (moveId: string) => { dispatch('vtt:combat:study:learn', { targetId: view.targetId, moveId }); setView(null); };
  const lookForIllusions = () => { dispatch('vtt:combat:illusion:investigate', { targetId: view.targetId, investigatorId: character.id }); setView(null); };
  return (
    <aside className="alert-swap-sidebar study-sidebar" aria-label={`Study ${view.targetName}`}>
      <div className="alert-swap-header">
        <p className="alert-swap-eyebrow">Study — {view.targetName}</p>
        <p className="study-lede">Hunter's Echo · {view.known.length}/{view.slots} slots used. Picking a move spends your Action and rolls Intelligence + half your Ranger level.</p>
      </div>
      {view.moves.length === 0 ? (
        <p className="study-lede">It hasn&apos;t used anything you could learn yet this fight.</p>
      ) : (
        <div className="study-list">
          {view.moves.map(m => (
            <Tooltip key={m.id} as="button" type="button" className={`study-move${m.known ? ' study-move--known' : ''}`} disabled={m.known}
              text={m.known ? 'You already know this move.' : `DC ${m.dc}\n${Math.round(m.chance * 100)}% to learn it.`} onClick={() => learn(m.id)}>
              <span className="study-move-name">{m.name}{m.known && <span className="study-move-from"> (learned)</span>}</span>
              <span className="study-move-summary">{m.summary}</span>
              <span className="study-move-odds">
                <span className="study-move-bar"><span className={`study-move-fill study-move-fill--${Math.round(m.chance * 20) * 5}`} /></span>
                <strong>{Math.round(m.chance * 100)}%</strong> <span className="study-move-from">DC {m.dc}</span>
              </span>
            </Tooltip>
          ))}
        </div>
      )}
      <div className="alert-swap-actions">
        <Button variant="ghost" onClick={lookForIllusions}>Look for illusions instead</Button>
        <Button variant="ghost" onClick={() => setView(null)}>Cancel</Button>
      </div>
    </aside>
  );
}
