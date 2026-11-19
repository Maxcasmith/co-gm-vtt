import { createPortal } from 'react-dom';
import type { Character, EnemySkill } from 'shared';
import { enemyMoveSummary, resourceCurrent } from 'shared';
import TileGrid from './character-creation/TileGrid.tsx';
import { Button } from './components/Button/Button.tsx';

const HUNTERS_MARK = "Hunter's Mark";

/**
 * Favored Enemy with homebrew Enemy Skill moves learned: Hunter's Mark or one of the moves, picked from tiles like
 * Breath Weapon's shape. A learned move costs a Favored Enemy use (the server spends it — featureSpellFor), so its tiles
 * dim when none are left; Hunter's Mark can still fall back to a slot.
 */
export function FavoredEnemyModal({ character, onMark, onSkill, onClose }: {
  character: Character;
  onMark: () => void;
  onSkill: (skill: EnemySkill) => void;
  onClose: () => void;
}) {
  const usesLeft = resourceCurrent(character, 'favoredEnemy');
  const skills = character.enemySkills ?? [];
  const key = (s: EnemySkill) => `${s.from}:${s.id}`;
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <dialog className="modal campaign-modal" open onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Favored Enemy</h2>
        </div>
        <div className="modal-form">
          <TileGrid
            items={[
              { id: HUNTERS_MARK, name: HUNTERS_MARK, meta: <span className="spells-tile-tags"><span className="spells-tag">Spell</span></span> },
              ...skills.map(s => ({
                id: key(s),
                name: s.name,
                dimmed: usesLeft <= 0,
                meta: (
                  <span className="spells-tile-tags">
                    <span className="spells-tag">{s.from}</span>
                    <span className="spells-tag">{enemyMoveSummary(s.move)}</span>
                  </span>
                ),
              })),
            ]}
            selectedId=""
            onSelect={id => {
              if (id === HUNTERS_MARK) return onMark();
              const skill = skills.find(s => key(s) === id);
              if (skill && usesLeft > 0) onSkill(skill);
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
