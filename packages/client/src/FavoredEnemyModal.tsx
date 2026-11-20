import { createPortal } from 'react-dom';
import type { ActionResource, Character, EnemySkill } from 'shared';
import { enemyMoveSummary, enemySkillSpell, resourceCurrent } from 'shared';
import TileGrid from './character-creation/TileGrid.tsx';
import { Button } from './components/Button/Button.tsx';

const HUNTERS_MARK = "Hunter's Mark";

/**
 * Favored Enemy with homebrew Hunter's Echo moves learned: Hunter's Mark or one of the moves, picked from tiles like
 * Breath Weapon's shape. A learned move costs a Favored Enemy use (the server spends it — featureSpellFor), so its tiles
 * dim when none are left; Hunter's Mark can still fall back to a slot. Each tile's left border is its action cost, and a
 * tile whose cost (the action, a use, a slot) isn't there is dimmed and does nothing.
 */
export function FavoredEnemyModal({ character, markCost, markFree, canMark, actionLeft, onMark, onSkill, onClose }: {
  character: Character;
  /** Hunter's Mark's action cost, and whether it's free (a Favored Enemy use, or moving a live mark) or takes a slot. */
  markCost: ActionResource;
  markFree: boolean;
  /** Hunter's Mark can be cast now: its action is there and a use or a slot is. */
  canMark: boolean;
  /** The Action a learned move takes is still there this turn. */
  actionLeft: boolean;
  onMark: () => void;
  onSkill: (skill: EnemySkill) => void;
  onClose: () => void;
}) {
  const usesLeft = resourceCurrent(character, 'favoredEnemy');
  const skills = character.enemySkills ?? [];
  const key = (s: EnemySkill) => `${s.from}:${s.id}`;
  const skillReady = usesLeft > 0 && actionLeft;
  const costLabel = (cost: ActionResource) => (cost === 'bonusAction' ? 'Bonus Action' : cost === 'reaction' ? 'Reaction' : 'Action');
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <dialog className="modal campaign-modal" open onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Favored Enemy</h2>
        </div>
        <div className="modal-form">
          <TileGrid
            items={[
              {
                id: HUNTERS_MARK, name: HUNTERS_MARK, accent: markCost, dimmed: !canMark,
                meta: (
                  <span className="spells-tile-tags">
                    <span className="spells-tag">{costLabel(markCost)}</span>
                    <span className="spells-tag">{markFree ? 'Favored Enemy use' : 'Spell slot'}</span>
                  </span>
                ),
              },
              ...skills.map(s => ({
                id: key(s),
                name: s.name,
                accent: 'action',
                tooltip: enemySkillSpell(s).text,
                dimmed: !skillReady,
                meta: (
                  <span className="spells-tile-tags">
                    <span className="spells-tag">Action</span>
                    <span className="spells-tag">{s.from}</span>
                    <span className="spells-tag">{enemyMoveSummary(s.move)}</span>
                  </span>
                ),
              })),
            ]}
            selectedId=""
            onSelect={id => {
              if (id === HUNTERS_MARK) { if (canMark) onMark(); return; }
              const skill = skills.find(s => key(s) === id);
              if (skill && skillReady) onSkill(skill);
            }}
          />
        </div>
        <div className="modal-actions">
          <span className="spells-tag">{usesLeft} Favored Enemy use{usesLeft === 1 ? '' : 's'} left</span>
          <Button variant="outline" color="secondary" onClick={onClose}>Cancel</Button>
        </div>
      </dialog>
    </div>,
    document.body,
  );
}
