import { useEffect, useState } from 'react';
import type { Character, Weapon } from 'shared';
import { equippedShield, plantedShieldId, shieldBashFor, shieldHas } from 'shared';
import { dispatch, on } from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { Button } from './components/Button/Button.tsx';
import ItemIcon from './ItemIcon.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

/** The equipped shield's own hotbar buttons (shared/rules/shields.ts): Block (Action), Bash (an attack), and Cover's
 * Plant / Pick Up (Bonus Actions). Nothing without a shield. */
export function CombatShieldButtons({ character, btnClass, actionUsable, attackUsable, bonusUsable, targeting, onBash }: {
  character: Character;
  btnClass: (spent: boolean, active?: boolean) => string;
  actionUsable: boolean;
  attackUsable: boolean;
  bonusUsable: boolean;
  targeting: TargetingStartPayload | null;
  onBash: (weapon: Weapon) => void;
}) {
  const shield = equippedShield(character);
  // The planted prop is on the map the server broadcasts — its presence is the truth, not a local flag.
  const [planted, setPlanted] = useState(false);
  useEffect(() => on('vtt:dungeon:loaded', d => setPlanted(d.entities.some(e => e.id === plantedShieldId(character.id)))), [character.id]);
  if (!shield) return null;
  const bash = shieldBashFor(character);
  const canCover = shieldHas(shield, 'Cover');
  const plantTargeting = targeting?.kind === 'ability' && targeting.abilityKey === 'plantShield';

  return (
    <>
      <Tooltip as={Button} text={`Block — add ${shield.name}'s AC to yours again until the start of your next turn`}
        variant="ghost"
        data-action-cost="action"
        className={btnClass(!actionUsable)}
        onClick={() => actionUsable && dispatch('vtt:combat:shield', { actorId: character.id, use: 'block' })}
      >
        <ItemIcon className="combat-dock-weapon-icon" name="Block" alt="Block" />
      </Tooltip>
      {bash && (
        <Tooltip as={Button} text={`${bash.name} — ${bash.description}`}
          variant="ghost"
          data-action-cost="action"
          className={btnClass(!attackUsable, targeting?.kind === 'weapon' && targeting.weapon.id === bash.id)}
          onClick={() => onBash(bash)}
        >
          <ItemIcon className="combat-dock-weapon-icon" name="Shield Bash" alt="Shield Bash" />
        </Tooltip>
      )}
      {canCover && !planted && (
        <Tooltip as={Button} text="Plant — set the shield in a square next to you: Three-Quarters Cover through it. Your Speed is 0 until you pick it up."
          variant="ghost"
          data-action-cost="bonusAction"
          className={btnClass(!bonusUsable, plantTargeting)}
          onClick={() => bonusUsable && dispatch('vtt:targeting:start', { kind: 'ability', abilityKey: 'plantShield', label: 'Plant shield', casterId: character.id, actionCost: 'bonusAction' })}
        >
          <ItemIcon className="combat-dock-weapon-icon" name="Plant Shield" alt="Plant shield" />
        </Tooltip>
      )}
      {canCover && planted && (
        <Tooltip as={Button} text="Pick Up — take the planted shield back up"
          variant="ghost"
          data-action-cost="bonusAction"
          className={btnClass(!bonusUsable)}
          onClick={() => bonusUsable && dispatch('vtt:combat:shield', { actorId: character.id, use: 'pickUp' })}
        >
          <ItemIcon className="combat-dock-weapon-icon" name="Pick Up Shield" alt="Pick up shield" />
        </Tooltip>
      )}
    </>
  );
}
