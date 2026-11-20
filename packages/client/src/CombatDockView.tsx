import { createPortal } from 'react-dom';
import type { BreathShape, Character, Condition, EnemyStatBlock, Spell, UnarmedMode, Weapon } from 'shared';
import { hasFreeHand, hasFeature, curableConditions, ABILITY_DEFS, METAMAGIC_COST, knownMetamagic, abilityUsesLeft, resourceCurrent, resourceMax } from 'shared';
import { dispatch} from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { Button } from './components/Button/Button.tsx';
import { PipCounter } from './components/PipCounter/PipCounter.tsx';
import ItemIcon from './ItemIcon.tsx';
import InfoTooltip from './create-campaign/InfoTooltip.tsx';
import TileGrid from './character-creation/TileGrid.tsx';
import { PactWeaponModal, startFamiliarAttack } from './characterSheet/PactActions.tsx';
import { FindFamiliarModal } from './characterSheet/FindFamiliarModal.tsx';
import { castBlocked, castSpell, componentBlockReason, spellActionCost } from './characterSheet/spellCasting.ts';
import type { CastContext, SpellChoices } from './characterSheet/spellCasting.ts';
import { SpellOptions } from './characterSheet/SpellOptions.tsx';
import { SpellCastModal } from './characterSheet/SpellCastModal.tsx';
import type { Dispatch, SetStateAction } from 'react';
import { PIPS, STANDARD_ACTIONS, ACTION_UNLOCKS } from './CombatDock.tsx';
import { CombatShieldButtons } from './CombatShieldButtons.tsx';
import type { Item, Armor, Consumable, Ammunition, AbilityDef, ActionResource, ResourceDef, SpellSlotTable } from 'shared';
import { PickTile } from './characterSheet/DamageTypeTiles.tsx';
import { ConditionIcon } from './characterSheet/ConditionIcon.tsx';
import type { Resources } from './CombatDock.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

export function CombatDockView({ canUseHealerKit, healerPicker, healerTargets, handleHealerKit, character, setHealerPicker, movementRemaining, elevationFt, isFlying, handleElevationChange, resources, targeting, ownedResources, activeResourceKey, slotTable, slotsLeft, castSpendsSlot, activeEffects, cleaveReady, btnClass, targetingWeapon, mainSlotWeapon, handleCleaveClick, actionUsable, attackUsable, handleWeaponClick, offWeapon, offhandIsTwf, nickReady, offhandReady, bonusUsable, handleOffhandClick, monkBonusStrike, handleMonkBonusClick, flurryLeft, handleFlurryClick, handleStandardAction, handleStudy, handleUnarmedMode, grappling, isProne, actionsDisabled, standCostFt, handleStandUp, isBurning, handleExtinguish, isRestrained, handleEscapeAttempt, activeBuffs, unlockUsed, handleActionUnlock, healersKit, metamagicArmed, setMetamagicArmed, choicesOf, fleetStepReady, hasClassSection, availableAbilities, chosenItems, setChosenItems, handleAbilityClick, huntersMark, huntersMarkCost, huntersMarkUnusable, targetingHuntersMark, huntersMarkActive, favoredPicks, favoredEnemyLeft, handleCastHuntersMark, hasBreathWeapon, breathBlocked, setBreathModal, hasPactOfTheBlade, pactBlocked, setPactModal, hasPactOfTheChain, familiarBlocked, familiarTargeting, hotbarSpells, castCtx, handleSpellClick, isMyTurn, turnDone, spellModal, setSpellModal, confirmSpellModal, breathModal, handleBreathShape, familiarSpell, setFamiliarSpell, pactModal, amountModal, amountModalAbility, setAmountModal, amountModalPool, amountModalCureCost, amountModalCanCure, confirmAmountModal, amountModalCanAccept }: {
  canUseHealerKit: boolean;
  healerPicker: boolean;
  healerTargets: { name: string; id: string; }[];
  handleHealerKit: (targetId: string) => void;
  character: Character;
  setHealerPicker: Dispatch<SetStateAction<boolean>>;
  movementRemaining: number;
  elevationFt: number;
  isFlying: boolean;
  handleElevationChange: (deltaFt: number) => void;
  resources: Resources;
  targeting: TargetingStartPayload | null;
  ownedResources: ResourceDef[];
  activeResourceKey: string | undefined;
  slotTable: SpellSlotTable;
  slotsLeft: { slots: number[]; pact: number; };
  castSpendsSlot: boolean;
  activeEffects: string[];
  cleaveReady: boolean;
  btnClass: (spent: boolean, active?: boolean) => string;
  targetingWeapon: { kind: "weapon"; weapon: Weapon; actionType: "action" | "bonusAction" | "reaction"; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; viaFamiliar?: true; unarmedMode?: UnarmedMode; cleave?: true; flurry?: true; } | undefined;
  mainSlotWeapon: Weapon;
  handleCleaveClick: (weapon: Weapon) => void;
  actionUsable: boolean;
  /** A weapon attack can still be made: the action, or an attack left in the Attack action (Extra Attack). */
  attackUsable: boolean;
  handleWeaponClick: (weapon: Weapon) => void;
  offWeapon: Weapon | undefined;
  offhandIsTwf: boolean;
  nickReady: boolean;
  offhandReady: boolean;
  bonusUsable: boolean;
  handleOffhandClick: (weapon: Weapon) => void;
  monkBonusStrike: Weapon | undefined;
  handleMonkBonusClick: (weapon: Weapon) => void;
  flurryLeft: number;
  handleFlurryClick: () => void;
  handleStandardAction: (action: (typeof STANDARD_ACTIONS)[number]) => void;
  handleStudy: () => void;
  handleUnarmedMode: (unarmedMode: UnarmedMode) => void;
  grappling: EnemyStatBlock[];
  isProne: boolean;
  actionsDisabled: boolean;
  standCostFt: number;
  handleStandUp: () => void;
  isBurning: boolean;
  handleExtinguish: () => void;
  isRestrained: boolean;
  handleEscapeAttempt: () => void;
  activeBuffs: string[];
  unlockUsed: (kind: keyof typeof ACTION_UNLOCKS) => boolean;
  handleActionUnlock: (kind: keyof typeof ACTION_UNLOCKS) => void;
  healersKit: Item | Weapon | Armor | Consumable | Ammunition | undefined;
  metamagicArmed: string[];
  /** What an ability's picker offers (Wild Shape's forms, Divine Intervention's spells). */
  choicesOf: (ability: AbilityDef) => string[];
  /** Fleet Step: Step of the Wind is free right now, Bonus Action or not. */
  fleetStepReady: boolean;
  setMetamagicArmed: (options: string[]) => void;
  hasClassSection: boolean;
  availableAbilities: [string, AbilityDef][];
  chosenItems: Record<string, string>;
  setChosenItems: Dispatch<SetStateAction<Record<string, string>>>;
  handleAbilityClick: (key: string, ability: (typeof ABILITY_DEFS)[string]) => void;
  huntersMark: Spell | null;
  huntersMarkCost: ActionResource | undefined;
  huntersMarkUnusable: boolean;
  targetingHuntersMark: boolean;
  huntersMarkActive: boolean;
  /** Hunter's Echo: the button opens a pick (Hunter's Mark or a learned move), so it carries no one action cost. */
  favoredPicks: boolean;
  favoredEnemyLeft: boolean;
  handleCastHuntersMark: () => void;
  hasBreathWeapon: boolean;
  breathBlocked: boolean;
  setBreathModal: Dispatch<SetStateAction<boolean>>;
  hasPactOfTheBlade: boolean;
  pactBlocked: boolean;
  setPactModal: Dispatch<SetStateAction<boolean>>;
  hasPactOfTheChain: boolean;
  familiarBlocked: boolean;
  familiarTargeting: boolean;
  hotbarSpells: Spell[];
  castCtx: CastContext;
  handleSpellClick: (spell: Spell) => void;
  isMyTurn: boolean;
  turnDone: boolean;
  spellModal: { spell: Spell; base: Spell; choices: SpellChoices; } | null;
  setSpellModal: Dispatch<SetStateAction<{ spell: Spell; base: Spell; choices: SpellChoices; } | null>>;
  confirmSpellModal: () => void;
  breathModal: boolean;
  handleBreathShape: (shape: BreathShape) => void;
  familiarSpell: Spell | null;
  setFamiliarSpell: Dispatch<SetStateAction<Spell | null>>;
  pactModal: boolean;
  amountModal: { key: string; amount: number; cure: Condition | undefined; } | null;
  amountModalAbility: AbilityDef | undefined;
  setAmountModal: Dispatch<SetStateAction<{ key: string; amount: number; cure: Condition | undefined; } | null>>;
  amountModalPool: number;
  amountModalCureCost: number | undefined;
  amountModalCanCure: boolean;
  confirmAmountModal: () => void;
  amountModalCanAccept: boolean;
}) {
return (
  <>
  <div className="combat-dock-wrapper">
    <div className="combat-dock">
      {canUseHealerKit && healerPicker && (
        <div className="combat-dock-alert-picker">
          {healerTargets.map(t => (
            <Button key={t.id} variant="ghost" className="combat-dock-luck-toggle" onClick={() => handleHealerKit(t.id)}>
              Tend {t.name === character.name ? 'self' : t.name}
            </Button>
          ))}
          <Button variant="ghost" className="combat-dock-luck-toggle" onClick={() => setHealerPicker(false)}>Cancel</Button>
        </div>
      )}

      <div className="combat-dock-pips">
        <Tooltip as="span" text="Movement remaining" className="combat-dock-speed">{movementRemaining}ft</Tooltip>
        {/* Flying: the height controls show from the ground up, so a flyer can take off. */}
        {(elevationFt > 0 || isFlying) && (
          <Tooltip as="span" text="Height off the ground" className="combat-dock-elevation">
            {isFlying && <Button variant="ghost" onClick={() => handleElevationChange(-10)} disabled={elevationFt <= 0}>-</Button>}
            {elevationFt}ft ↑
            {isFlying && <Button variant="ghost" onClick={() => handleElevationChange(10)}>+</Button>}
          </Tooltip>
        )}
        {PIPS.map(pip => (
          <PipCounter
            key={pip.key}
            color={pip.key}
            shape="circle"
            max={Math.max(1, resources[pip.key])}
            current={resources[pip.key]}
            active={targeting !== null && pip.key === (targeting.kind === 'ability' ? targeting.actionCost : targeting.actionType)}
            title={pip.title}
          />
        ))}
        {ownedResources.map(def => (
          <PipCounter
            key={def.key}
            color={def.key}
            shape="square"
            max={resourceMax(character, def.key)}
            current={resourceCurrent(character, def.key)}
            active={def.key === activeResourceKey}
            title={def.label}
          />
        ))}
        {slotTable.slots.map((max, i) => (max > 0 || (slotsLeft.slots[i] ?? 0) > 0) && (
          <PipCounter
            key={`slot${i + 1}`}
            color="spellSlot1"
            shape="square"
            max={Math.max(max, slotsLeft.slots[i] ?? 0)} // Font of Magic can create a slot past the table's
            current={slotsLeft.slots[i] ?? 0}
            active={castSpendsSlot && targeting?.kind === 'spell' && (targeting.slotLevel ?? targeting.spell.level) === i + 1}
            title={`Level ${i + 1} Spell Slots`}
          />
        ))}
        {slotTable.pact && (
          <PipCounter
            color="spellSlot1"
            shape="square"
            max={slotTable.pact.count}
            current={slotsLeft.pact}
            active={castSpendsSlot && targeting?.kind === 'spell' && (targeting.slotLevel ?? targeting.spell.level) === slotTable.pact.level}
            title={`Pact Magic Slots (level ${slotTable.pact.level})`}
          />
        )}
      </div>

      {activeEffects.length > 0 && (
        <div className="combat-effects-row">
          {activeEffects.map(effect => (
            <span key={effect} className="combat-effect-badge">{effect}</span>
          ))}
        </div>
      )}

      <div className="combat-hotbar">
        <div className="combat-hotbar-section combat-hotbar-grid">
          {cleaveReady ? (
            <Tooltip as={Button} text={`Cleave (free) — ${mainSlotWeapon.name}`}
              variant="ghost"
              data-action-cost="free"
              className={btnClass(false, !!targetingWeapon?.cleave)}
              onClick={() => handleCleaveClick(mainSlotWeapon)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name={mainSlotWeapon.iconName ?? mainSlotWeapon.name} iconPath={mainSlotWeapon.iconPath} alt={mainSlotWeapon.name} />
            </Tooltip>
          ) : (
            <Tooltip as={Button} text={mainSlotWeapon.name}
              variant="ghost"
              data-action-cost="action"
              className={btnClass(!attackUsable, targetingWeapon?.actionType === 'action' && !targetingWeapon.cleave && targetingWeapon.weapon.id === mainSlotWeapon.id)}
              onClick={() => handleWeaponClick(mainSlotWeapon)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name={mainSlotWeapon.iconName ?? mainSlotWeapon.name} iconPath={mainSlotWeapon.iconPath} alt={mainSlotWeapon.name} />
            </Tooltip>
          )}
          {offWeapon && (offhandIsTwf ? (
            <Tooltip as={Button} text={`${offWeapon.name} (off-hand${nickReady ? ', Nick: free' : ''})`}
              variant="ghost"
              data-action-cost={nickReady ? 'free' : 'bonusAction'}
              className={btnClass(!(offhandReady && (bonusUsable || nickReady)), !!targetingWeapon?.isOffhand)}
              onClick={() => handleOffhandClick(offWeapon)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name={offWeapon.iconName ?? offWeapon.name} iconPath={offWeapon.iconPath} alt={offWeapon.name} />
            </Tooltip>
          ) : (
            <Tooltip as={Button} text={offWeapon.name}
              variant="ghost"
              data-action-cost="action"
              className={btnClass(!attackUsable, targetingWeapon?.actionType === 'action' && targetingWeapon.weapon.id === offWeapon.id)}
              onClick={() => handleWeaponClick(offWeapon)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name={offWeapon.iconName ?? offWeapon.name} iconPath={offWeapon.iconPath} alt={offWeapon.name} />
            </Tooltip>
          ))}
          {flurryLeft > 0 && (
            <Tooltip as={Button} text={`Flurry of Blows: ${flurryLeft} Unarmed Strike${flurryLeft === 1 ? '' : 's'} left`}
              variant="ghost"
              data-action-cost="bonusAction"
              className={btnClass(false, !!targetingWeapon?.flurry)}
              onClick={handleFlurryClick}
            >
              <ItemIcon className="combat-dock-weapon-icon" name="Flurry of Blows" alt="Flurry of Blows" />
            </Tooltip>
          )}
          {monkBonusStrike && (
            <Tooltip as={Button} text={`${monkBonusStrike.name} (bonus action)`}
              variant="ghost"
              data-action-cost="bonusAction"
              className={btnClass(!bonusUsable, targetingWeapon?.actionType === 'bonusAction' && !targetingWeapon.isOffhand && targetingWeapon.weapon.id === monkBonusStrike.id)}
              onClick={() => handleMonkBonusClick(monkBonusStrike)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name={monkBonusStrike.name} iconPath={monkBonusStrike.iconPath} alt={monkBonusStrike.name} />
            </Tooltip>
          )}
        </div>

        <div className="combat-hotbar-section combat-hotbar-grid">
          {STANDARD_ACTIONS.map(action => (
            <Tooltip as={Button} text={action.label}
              key={action.key}
              variant="ghost"
              data-action-cost="action"
              className={btnClass(!actionUsable)}
              onClick={() => handleStandardAction(action)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name={action.label} alt={action.label} />
            </Tooltip>
          ))}
          <Tooltip as={Button} text="Study — an Investigation check on a creature within 60 ft, to see through an illusion on it"
            variant="ghost"
            data-action-cost="action"
            className={btnClass(!actionUsable, targeting?.kind === 'ability' && targeting.abilityKey === 'study')}
            onClick={handleStudy}
          >
            <ItemIcon className="combat-dock-weapon-icon" name="Study" alt="Study" />
          </Tooltip>
          <CombatShieldButtons character={character} btnClass={btnClass} actionUsable={actionUsable} attackUsable={attackUsable} bonusUsable={bonusUsable} targeting={targeting} onBash={handleWeaponClick} />
          <Tooltip as={Button} text={'Grapple — an Unarmed Strike; the target makes a Strength or Dexterity save or is Grappled' + (hasFreeHand(character) ? '' : ' (needs a free hand)')}
            variant="ghost"
            data-action-cost="action"
            className={btnClass(!attackUsable, targetingWeapon?.unarmedMode === 'grapple')}
            onClick={() => handleUnarmedMode('grapple')}
          >
            <ItemIcon className="combat-dock-weapon-icon" name="Grapple" alt="Grapple" />
          </Tooltip>
          <Tooltip as={Button} text="Shove — an Unarmed Strike; the target makes a Strength or Dexterity save or is pushed 5 feet"
            variant="ghost"
            data-action-cost="action"
            className={btnClass(!attackUsable, targetingWeapon?.unarmedMode === 'shovePush')}
            onClick={() => handleUnarmedMode('shovePush')}
          >
            <ItemIcon className="combat-dock-weapon-icon" name="Shove" alt="Shove" />
          </Tooltip>
          {grappling.map(held => (
            <Tooltip as={Button} text={`Release ${held.name} (free)`}
              key={held.id}
              variant="ghost"
              className={btnClass(false)}
              onClick={() => dispatch('vtt:combat:grapple:release', { grapplerId: character.id, targetId: held.id })}
            >
              <ItemIcon className="combat-dock-weapon-icon" name="Release" alt={`Release ${held.name}`} />
            </Tooltip>
          ))}
          {isProne && (
            <Tooltip as={Button} text={`Stand up — costs ${standCostFt} ft of movement`} variant="ghost" className={btnClass(actionsDisabled || movementRemaining < standCostFt)} onClick={handleStandUp}>
              <ItemIcon className="combat-dock-weapon-icon" name="Stand Up" alt="Stand up" />
            </Tooltip>
          )}
          {isBurning && (
            <Tooltip as={Button} text="Extinguish — drop Prone and roll on the ground" variant="ghost" data-action-cost="action" className={btnClass(!actionUsable)} onClick={handleExtinguish}>
              <ItemIcon className="combat-dock-weapon-icon" name="Extinguish" alt="Extinguish" />
            </Tooltip>
          )}
          {isRestrained && (
            <Tooltip as={Button} text="Escape" variant="ghost" data-action-cost="action" className={btnClass(!actionUsable)} onClick={handleEscapeAttempt}>
              <ItemIcon className="combat-dock-weapon-icon" name="Escape" alt="Escape" />
            </Tooltip>
          )}
          {activeBuffs.filter((kind): kind is keyof typeof ACTION_UNLOCKS => kind in ACTION_UNLOCKS).map(kind => {
            const unlock = ACTION_UNLOCKS[kind];
            const disabled = actionsDisabled || unlockUsed(kind) || (unlock.cost === 'bonusAction' ? !resources.bonusAction : movementRemaining < 10);
            return (
              <Tooltip as={Button} text={unlock.label}
                key={kind}
                variant="ghost"
                data-action-cost={unlock.cost === 'bonusAction' ? 'bonusAction' : undefined}
                className={btnClass(disabled)}
                onClick={() => handleActionUnlock(kind)}
              >
                <ItemIcon className="combat-dock-weapon-icon" name={unlock.label} alt={unlock.label} />
              </Tooltip>
            );
          })}
          {canUseHealerKit && (
            <Tooltip as={Button} text={`Healer's Kit (${healersKit?.quantity}) — expend a use to tend a creature within 5ft`}
              variant="ghost"
              data-action-cost="action"
              className={btnClass(false, healerPicker)}
              onClick={() => setHealerPicker(prev => !prev)}
            >
              <ItemIcon className="combat-dock-weapon-icon" name="Healer's Kit" alt="Healer's Kit" />
            </Tooltip>
          )}
          {/* Sorcery Incarnate (Sorcerer 7): a second option while Innate Sorcery is active — the server checks that it is. */}
          {knownMetamagic(character).length > 0 && (hasFeature(character, 'Sorcery Incarnate') ? [0, 1] : [0]).map(slot => (slot === 0 || metamagicArmed[0]) && (
            <Tooltip text={slot === 0 ? 'Metamagic for your next spell' : 'A second Metamagic (Sorcery Incarnate, while Innate Sorcery is active)'}><select
              key={slot}
              className="combat-dock-ability-select"
              value={metamagicArmed[slot] ?? ''}
              // the second select only renders once a first option is armed, so metamagicArmed[0] is set there
              onChange={e => setMetamagicArmed(slot === 0 ? (e.target.value ? [e.target.value] : []) : [metamagicArmed[0]!, ...(e.target.value ? [e.target.value] : [])])}
            >
              <option value="">{slot === 0 ? 'No Metamagic' : 'No second option'}</option>
              {knownMetamagic(character).filter(o => slot === 0 || o !== metamagicArmed[0]).map(o => (
                <option key={o} value={o} disabled={resourceCurrent(character, 'sorceryPoints') < (METAMAGIC_COST[o] ?? 0)}>{o} ({METAMAGIC_COST[o]} SP)</option>
              ))}
            </select></Tooltip>
          ))}
        </div>

        {hasClassSection && (
          <div className="combat-hotbar-section">
            {availableAbilities.map(([key, ability]) => {
              const choices = choicesOf(ability);
              return (
              <div className="combat-dock-ability-group" key={key}>
                {choices.length > 0 && (
                  <select
                    className="combat-dock-ability-select"
                    value={chosenItems[key] ?? choices[0]}
                    onChange={e => setChosenItems(prev => ({ ...prev, [key]: e.target.value }))}
                  >
                    {choices.map(name => <option key={name} value={name}>{name}</option>)}
                  </select>
                )}
                <Tooltip as={Button} text={ability.label}
                  variant="ghost"
                  data-action-cost={ability.actionCost}
                  className={`combat-dock-ability-btn${(actionsDisabled || (ability.oneAttack ? !attackUsable : ability.actionCost !== 'free' && !resources[ability.actionCost] && !(ability.fleetStep && fleetStepReady)) || abilityUsesLeft(character, ability) <= 0 || (!!ability.activeEffect && activeEffects.includes(ability.activeEffect))) ? ' combat-dock-ability-btn--spent' : ''}${targeting?.kind === 'ability' && targeting.abilityKey === key ? ' combat-dock-ability-btn--active' : ''}`}
                  onClick={() => handleAbilityClick(key, ability)}
                >
                  <ItemIcon className="combat-dock-weapon-icon" name={ability.label} alt={ability.label} />
                </Tooltip>
                {ability.resourceKey && <span className="combat-dock-ability-uses">{resourceCurrent(character, ability.resourceKey)}/{resourceMax(character, ability.resourceKey)}</span>}
              </div>
              );
            })}
            {huntersMark && (
              <div className="combat-dock-ability-group">
                <Tooltip as={Button} text={favoredPicks ? "Favored Enemy — Hunter's Mark or a Hunter's Echo" : huntersMarkActive ? "Move Hunter's Mark (free)"
                    : favoredEnemyLeft ? "Hunter's Mark (Favored Enemy — no spell slot)"
                    : huntersMarkUnusable ? "Hunter's Mark — no Favored Enemy uses or spell slots left"
                    : "Hunter's Mark (no Favored Enemy uses left — spends a spell slot)"}
                  variant="ghost"
                  data-action-cost={favoredPicks ? undefined : huntersMarkCost}
                  className={`combat-dock-ability-btn${(actionsDisabled || (favoredPicks
                    ? !(resources[huntersMarkCost!] && !huntersMarkUnusable) && !(resources.action && favoredEnemyLeft)
                    : !resources[huntersMarkCost!] || huntersMarkUnusable)) ? ' combat-dock-ability-btn--spent' : ''}${targetingHuntersMark ? ' combat-dock-ability-btn--active' : ''}`}
                  disabled={huntersMarkUnusable}
                  onClick={handleCastHuntersMark}
                >
                  <ItemIcon className="combat-dock-weapon-icon" name="Hunter's Mark" alt="Hunter's Mark" />
                </Tooltip>
                <span className="combat-dock-ability-uses">{resourceCurrent(character, 'favoredEnemy')}/{resourceMax(character, 'favoredEnemy')}</span>
              </div>
            )}
            {hasBreathWeapon && (
              <div className="combat-dock-ability-group">
                <Tooltip as={Button} text="Breath Weapon"
                  variant="ghost"
                  data-action-cost="action"
                  className={`combat-dock-ability-btn${breathBlocked ? ' combat-dock-ability-btn--spent' : ''}${targeting?.kind === 'spell' && targeting.spell.name === 'Breath Weapon' ? ' combat-dock-ability-btn--active' : ''}`}
                  onClick={() => !breathBlocked && setBreathModal(true)}
                >
                  <ItemIcon className="combat-dock-weapon-icon" name="Breath Weapon" alt="Breath Weapon" />
                </Tooltip>
                <span className="combat-dock-ability-uses">{resourceCurrent(character, 'breathWeapon')}/{resourceMax(character, 'breathWeapon')}</span>
              </div>
            )}
            {hasPactOfTheBlade && (
              <div className="combat-dock-ability-group">
                <Tooltip as={Button} text="Pact Weapon (Pact of the Blade)"
                  variant="ghost"
                  data-action-cost="bonusAction"
                  className={`combat-dock-ability-btn${pactBlocked ? ' combat-dock-ability-btn--spent' : ''}`}
                  onClick={() => !pactBlocked && setPactModal(true)}
                >
                  <ItemIcon className="combat-dock-weapon-icon" name="Pact Weapon" alt="Pact Weapon" />
                </Tooltip>
              </div>
            )}
            {hasPactOfTheChain && (
              <div className="combat-dock-ability-group">
                <Tooltip as={Button} text="Familiar Attack (Pact of the Chain)"
                  variant="ghost"
                  data-action-cost="action"
                  className={`combat-dock-ability-btn${familiarBlocked ? ' combat-dock-ability-btn--spent' : ''}${familiarTargeting ? ' combat-dock-ability-btn--active' : ''}`}
                  onClick={() => !familiarBlocked && startFamiliarAttack(character)}
                >
                  <ItemIcon className="combat-dock-weapon-icon" name="Familiar Attack" alt="Familiar Attack" />
                </Tooltip>
              </div>
            )}
          </div>
        )}

        {hotbarSpells.length > 0 && (
          <div className="combat-hotbar-section combat-hotbar-grid combat-hotbar-spells">
            {hotbarSpells.map(spell => (
              <Tooltip as={Button} text={[`${spell.name} (${spell.levelLabel})`, componentBlockReason(castCtx, spell)].filter(Boolean).join(' — ')}
                key={spell.name}
                variant="ghost"
                data-action-cost={spellActionCost(spell)}
                className={btnClass(castBlocked(castCtx, spell), targeting?.kind === 'spell' && targeting.spell.name === spell.name)}
                onClick={() => handleSpellClick(spell)}
              >
                <ItemIcon className="combat-dock-weapon-icon" name={spell.name} alt={spell.name} />
              </Tooltip>
            ))}
          </div>
        )}

        <Button
          variant="ghost"
          className={`combat-end-turn-btn${!isMyTurn ? ' combat-end-turn-btn--waiting' : ''}${turnDone ? ' combat-end-turn-btn--done' : ''}`}
          onKeyDown={e => e.code === 'Space' && e.preventDefault()}
          onClick={() => isMyTurn && dispatch('vtt:combat:turn:end', {})}
        >
          {isMyTurn ? 'End Turn' : 'Waiting…'}
        </Button>
      </div>
    </div>
  </div>

  {spellModal && (
    <SpellCastModal title={spellModal.spell.name} onCancel={() => setSpellModal(null)} onConfirm={confirmSpellModal}>
      <SpellOptions
        character={character}
        spell={spellModal.spell}
        choices={spellModal.choices}
        onChange={choices => setSpellModal(prev => prev && { ...prev, choices })}
      />
    </SpellCastModal>
  )}

  {breathModal && createPortal(
    <div className="modal-overlay" onClick={() => setBreathModal(false)}>
      <dialog className="modal campaign-modal" open onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Breath Weapon</h2>
        </div>
        <div className="modal-form">
          <TileGrid
            items={[{ id: 'cone', name: 'Cone (15ft)' }, { id: 'line', name: 'Line (30ft)' }]}
            selectedId=""
            onSelect={id => handleBreathShape(id === 'line' ? 'line' : 'cone')}
          />
        </div>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={() => setBreathModal(false)}>Cancel</Button>
        </div>
      </dialog>
    </div>,
    document.body
  )}

  {familiarSpell && (
    <FindFamiliarModal
      character={character}
      onClose={() => setFamiliarSpell(null)}
      onSummon={familiar => {
        setFamiliarSpell(null);
        castSpell(castCtx, familiarSpell, { familiar });
      }}
    />
  )}

  {pactModal && <PactWeaponModal character={character} onClose={() => setPactModal(false)} />}

  {amountModal && amountModalAbility && createPortal(
    <div className="modal-overlay" onClick={() => setAmountModal(null)}>
      <dialog className="modal campaign-modal" open onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">{amountModalAbility.label}</h2>
        </div>
        <div className="modal-form">
          <label className="modal-label">
            <span className="create-label-row">
              {amountModalAbility.amountDie ? `Dice to Spend (d${amountModalAbility.amountDie})` : 'Heal Amount (HP)'}
              <InfoTooltip text={amountModalAbility.amountDie
                ? `Roll this many d${amountModalAbility.amountDie} from your ${amountModalAbility.label} pool and regain their total (${amountModalPool} left).`
                : `Restore this many hit points to the target from your ${amountModalAbility.label} pool (${amountModalPool} remaining).`} />
            </span>
            <input
              className="modal-input"
              type="number"
              min={1}
              max={Math.max(1, amountModalPool)}
              disabled={!!amountModal.cure}
              value={amountModal.amount}
              onChange={e => {
                const amount = Math.max(1, Math.min(Number(e.target.value) || 1, amountModalPool));
                setAmountModal(prev => prev && { ...prev, amount });
              }}
            />
          </label>
          {amountModalCureCost !== undefined && (
            // Instead of healing: a condition to lift for cureCost points — Poisoned, and Restoring Touch's six (curableConditions).
            // The damage-type pick's tiles; a second click on the picked one goes back to healing.
            <div className="create-label-row">
              <span>Or cure ({amountModalCureCost} points)</span>
              <InfoTooltip text={`Instead of healing, spend ${amountModalCureCost} points from your ${amountModalAbility.label} pool to remove one condition from the target. Requires at least ${amountModalCureCost} points remaining.`} />
            </div>
          )}
          {amountModalCureCost !== undefined && (
            <div className="damage-tiles-grid">
              {curableConditions(character).map(name => (
                <PickTile
                  key={name}
                  name={name}
                  icon={<ConditionIcon className="damage-tile-icon" name={name} />}
                  picked={amountModal.cure === name}
                  locked={!amountModalCanCure}
                  lockedTitle={`${name} — needs ${amountModalCureCost} points`}
                  onPick={() => setAmountModal(prev => prev && { ...prev, cure: prev.cure === name ? undefined : name })}
                />
              ))}
            </div>
          )}
        </div>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={() => setAmountModal(null)}>Cancel</Button>
          <Button onClick={confirmAmountModal} disabled={!amountModalCanAccept}>Accept</Button>
        </div>
      </dialog>
    </div>,
    document.body
  )}
  </>
  );
}
