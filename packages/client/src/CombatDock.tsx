import { useState, useEffect, useRef } from 'react';
import { FavoredEnemyModal } from './FavoredEnemyModal.tsx';
import type { AbilityDef, BreathShape, Character, Condition, EnemySkill, EnemyStatBlock, Spell, UnarmedMode, Weapon } from 'shared';
import { abilityAvailable, abilityChoices, spellListAllows, abilityUsesLeft, applyMetamagics, metamagicBlocker, featureSpellFor, ownedFeatureSpells, actionCostFromCastingTime, castableSlotLevels, isWeapon, hasOriginFeat, unarmedStrikeFor, offhandAttackFor, activeMastery, spellSlotTable, spellSlotsLeft, ABILITY_DEFS, RESOURCE_DEFS, resourceCurrent, resourceMax, breathWeaponSpell, speedFt, ladderSpellNames, enemySkillSpell, hasEnemySkill } from 'shared';
import { dispatch, on } from './events.ts';
import type { TargetingStartPayload } from './events.ts';
import { PipCounter } from './components/PipCounter/PipCounter.tsx';
import { castBlocked, castSpell, defaultSpellChoices, hasSpellChoices, spellActionCost } from './characterSheet/spellCasting.ts';
import type { CastContext, SpellChoices } from './characterSheet/spellCasting.ts';
import { CombatDockView } from './CombatDockView.tsx';
import './app.css';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  character: Character;
  combatActive: boolean;
  movementRemaining: number;
  playerCurrentHp?: number;
  /** HUD actions unlocked this turn by an active actionUnlock hook (Expeditious Retreat, Jump) — see ACTION_UNLOCKS below. */
  activeBuffs?: string[];
  /** Height off the ground (Feather Fall, falling damage) — see combat:elevation:set. */
  elevationFt?: number;
  /** Connected players' names, and name→characterId, for the Healer's Kit ally picker. */
  connectedAllies?: string[];
  allyCharacterIds?: Record<string, string>;
  /** Creatures this character holds in a grapple — one free Release button each. */
  grappling?: EnemyStatBlock[];
  /** A boss finale holds the HUD: hidden, not unmounted — the turn the fight resumes on arrives as it closes, and only a mounted dock hears it. */
  hidden?: boolean;
}

// Generic table for actionUnlock's `action` strings (server, ActionUnlockHook) — a future feat
// just adds a row here and sets its hook's `action` to match, no new plumbing.
export const ACTION_UNLOCKS = {
  'dash-bonus': { label: 'Dash (Bonus)', cost: 'bonusAction' as const, grantFt: (speed: number) => speed },
  'jump':       { label: 'Jump',         cost: 'movement10'  as const, serverOwned: true }, // "Once on each of its turns" — the server counts it and grants the 30 ft (combat:unlock:use)
} satisfies Record<string, { label: string; cost: 'bonusAction' | 'movement10'; grantFt?: (speed: number) => number; serverOwned?: true }>;

export const PIPS = [
  { key: 'action',      title: 'Action'       },
  { key: 'bonusAction', title: 'Bonus Action' },
  { key: 'reaction',    title: 'Reaction'     },
] as const;

type PipKey = typeof PIPS[number]['key'];
/** Uses left this turn — counts, not flags: Action Surge makes it two actions. */
export type Resources = Record<PipKey, number>;

const ALL_AVAILABLE: Resources = { action: 1, bonusAction: 1, reaction: 1 };

// Hotbar grids fill column-first, so this order lays out Dash/Dodge on top, Disengage/Hide below.
export const STANDARD_ACTIONS = [
  { key: 'dash',      label: 'Dash'      },
  { key: 'disengage', label: 'Disengage', effect: 'Disengaging' },
  { key: 'dodge',     label: 'Dodge',     effect: 'Dodging'     },
  { key: 'hide',      label: 'Hide',      effect: 'Hiding'      },
] as const;

function storageKey(id: string) { return `vtt-resources:${id}`; }

function loadResources(id: string): Resources {
  try {
    const raw = sessionStorage.getItem(storageKey(id));
    // Number(): a tab saved before the counts change holds booleans.
    const saved = raw ? (JSON.parse(raw) as Record<PipKey, number | boolean>) : undefined;
    return saved ? { action: Number(saved.action), bonusAction: Number(saved.bonusAction), reaction: Number(saved.reaction) } : ALL_AVAILABLE;
  } catch { return ALL_AVAILABLE; }
}

function saveResources(id: string, r: Resources) {
  sessionStorage.setItem(storageKey(id), JSON.stringify(r));
}

export default function CombatDock({ character, combatActive, movementRemaining, playerCurrentHp, grappling = [], activeBuffs = [], elevationFt = 0, connectedAllies = [], allyCharacterIds = {}, hidden = false }: Props) {
  // Homebrew Hunter's Echo's Favored Enemy pick (FavoredEnemyModal) — open or not.
  const [favoredPicker, setFavoredPicker] = useState(false);
  const [resources, setResources] = useState<Resources>(() =>
    combatActive ? loadResources(character.id) : ALL_AVAILABLE
  );
  const [targeting, setTargeting] = useState<TargetingStartPayload | null>(null);
  const targetingRef = useRef<TargetingStartPayload | null>(null);
  const [activeEffects, setActiveEffects] = useState<string[]>([]);
  // Weapon Mastery follow-ups the server reports with the action economy: a Cleave on offer (the creature hit), Nick spent.
  const [cleaveFrom, setCleaveFrom] = useState<string | undefined>();
  const [nickUsed, setNickUsed] = useState(false);
  // Flurry of Blows' Unarmed Strikes still to make this turn, as the server counts them.
  const [flurryLeft, setFlurryLeft] = useState(0);
  const [attacksLeft, setAttacksLeft] = useState(0);
  const [fleetStepReady, setFleetStepReady] = useState(false);
  const [isMyTurn, setIsMyTurn] = useState(false);
  // Selected item name for a "pick a name" ability (Tinker's Magic) — keyed by ability key.
  const [chosenItems, setChosenItems] = useState<Record<string, string>>({});
  // Params modal for a "spend up to what's left" ability (Lay on Hands) — open when set.
  /** `cure`: the condition picked to lift instead of healing (Lay on Hands), undefined to heal. */
  const [amountModal, setAmountModal] = useState<{ key: string; amount: number; cure: Condition | undefined } | null>(null);
  // Dragonborn Breath Weapon's cone-or-line pick, asked before targeting starts.
  const [breathModal, setBreathModal] = useState(false);
  const [pactModal, setPactModal] = useState(false);
  // Origin feat Healer — which ally (or self) to tend with a Healer's Kit charge.
  const [healerPicker, setHealerPicker] = useState(false);
  // Prepared spells castable as an action or bonus action — the hotbar's spell zone.
  const [hotbarSpells, setHotbarSpells] = useState<Spell[]>([]);
  // The whole catalogue — what a "pick a spell from a class list" ability (Divine Intervention) offers.
  const [spellCatalog, setSpellCatalog] = useState<Spell[]>([]);
  // Pre-cast picker for a spell with per-cast options (damage type, Command's word, skill).
  // `spell` is what the modal shows (shaped by armed Metamagic — Transmuted's damage types); `base` is what's cast.
  const [spellModal, setSpellModal] = useState<{ spell: Spell; base: Spell; choices: SpellChoices } | null>(null);
  // Sorcerer: the Metamagic option armed for the next cast (spent on it, or disarmed by hand).
  const [metamagicArmed, setMetamagicArmed] = useState<string[]>([]);
  // Find Familiar asks for a name/description (FindFamiliarModal) before it casts.
  const [familiarSpell, setFamiliarSpell] = useState<Spell | null>(null);
  // Favored Enemy has no ABILITY_DEFS entry — it's spent inside the normal spell-cast flow when
  // casting Hunter's Mark (see combat.ts), so this button fires the same targeting:start
  // SpellsTab uses, from the same spell fetch as the hotbar's spell zone.
  const [huntersMark, setHuntersMark] = useState<Spell | null>(null);
  // Favored Enemy grants Hunter's Mark automatically — "prepared... doesn't count against your
  // prepared spells" (srd.ts) — so it's never in character.spells; gate on the class feature only.
  const favoredEnemyRanger = resourceMax(character, 'favoredEnemy') > 0;
  // Whether THIS character is concentrating on a spell — read off its Concentrating condition, which
  // outlasts a fight (concentration.ts), so a mark carried into the next fight still redirects free.
  const concentratingOn = (spellName: string) =>
    character.conditions?.some(c => c.name === 'Concentrating' && c.concentration?.spellName === spellName) ?? false;
  // Redirecting an active mark to a new target is a free recast (see combat.ts), so the button reads
  // "Move Hunter's Mark" rather than implying it'll spend another of the limited uses below.
  const huntersMarkActive = concentratingOn("Hunter's Mark");

  // A held crystal's or rod's spells are combat spells, so they sit on the hotbar too.
  const learnedNames = [...new Set([...(character.spells ?? []), ...ladderSpellNames(character), ...(character.divineIntervention ? [character.divineIntervention] : [])])];
  useEffect(() => {
    if (!learnedNames.length && !favoredEnemyRanger) { setHotbarSpells([]); setHuntersMark(null); return; }
    // Not class-filtered: feat and lineage spells can come from any class list (see SpellsTab).
    fetch(`${API}/api/spells`)
      .then(r => r.json())
      .then((all: Spell[]) => {
        setSpellCatalog(all);
        setHotbarSpells(all
          .filter(s => learnedNames.includes(s.name))
          .filter(s => { const cost = actionCostFromCastingTime(s.castingTime); return cost === 'action' || cost === 'bonusAction'; })
          .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)));
        setHuntersMark(favoredEnemyRanger ? all.find(s => s.name === "Hunter's Mark") ?? null : null);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learnedNames.join(','), favoredEnemyRanger]);

  // When combat ends, clear storage and reset
  useEffect(() => {
    if (!combatActive) {
      sessionStorage.removeItem(storageKey(character.id));
      targetingRef.current = null;
      setTargeting(null);
      setIsMyTurn(false);
      setHealerPicker(false);
      setSpellModal(null);
    }
  }, [combatActive, character.id]);

  // Reset resources + effects at the START of your turn; update turn flag for all turns
  useEffect(() => on('vtt:combat:turn', ({ actorName, resync }) => {
    const mine = actorName === character.name;
    setIsMyTurn(mine);
    // A rejoin replay isn't a new turn — the server's resources payload already restored the real state.
    if (mine && !resync) {
      setResources(ALL_AVAILABLE);
      saveResources(character.id, ALL_AVAILABLE);
      setActiveEffects([]);
    }
  }), [character.name, character.id]);

  useEffect(() => on('vtt:combat:attack', () => {
    const t = targetingRef.current;
    spendResource(t?.kind === 'weapon' ? t.actionType : 'action');
    // A bundled Bonus Action spell (Divine Smite) spends the bonus action on top of the attack's action;
    // Booming Blade / Green-Flame Blade are Action spells and the swing is their action.
    if (t?.kind === 'weapon' && t.bonusSpell && actionCostFromCastingTime(t.bonusSpell.castingTime) === 'bonusAction') spendResource('bonusAction');
    setTargeting(null);
  }), [character.id]);

  useEffect(() => on('vtt:combat:spell:attack', ({ spell }) => {
    spendResource(actionCostFromCastingTime(spell.castingTime) ?? 'action');
    setTargeting(null);
  }), [character.id]);

  useEffect(() => on('vtt:combat:spell:cast', ({ spell }) => {
    spendResource(actionCostFromCastingTime(spell.castingTime) ?? 'action');
    setTargeting(null);
  }), [character.id]);

  useEffect(() => on('vtt:combat:ability:use', ({ abilityKey }) => {
    const cost = ABILITY_DEFS[abilityKey]?.actionCost ?? 'action';
    if (cost !== 'free' && !ABILITY_DEFS[abilityKey]?.oneAttack) spendResource(cost); // one attack: the server's resources say what's left
    setTargeting(null);
  }), [character.id]);

  useEffect(() => on('vtt:consumable:used', ({ item }) => {
    targetingRef.current = null;
    setTargeting(null);
    setResources(prev => {
      const next = { ...prev, [item.actionCost]: Math.max(0, prev[item.actionCost] - 1) };
      saveResources(character.id, next);
      return next;
    });
    if (item.actionCost === 'action') dispatch('vtt:combat:action:spent', {});
  }), [character.id]);

  // The server owns the action economy — it refills on turn start and spends on every action it
  // accepts, including reactions spent mid-attack by a Shield-style hook that this client never
  // initiated. The local spends above stay as optimistic prediction for responsiveness; this
  // reconciles them against the authority whenever it reports.
  useEffect(() => on('vtt:combat:player:resources', payload => {
    if (payload.characterId !== character.id) return;
    const next: Resources = {
      action: payload.actionsRemaining,
      bonusAction: payload.bonusActionsRemaining,
      reaction: payload.reactionsRemaining,
    };
    setResources(next);
    saveResources(character.id, next);
    if (payload.activeEffects) setActiveEffects(payload.activeEffects);
    setCleaveFrom(payload.cleaveFrom);
    setNickUsed(!!payload.nickUsed);
    setFlurryLeft(payload.flurryLeft ?? 0);
    setAttacksLeft(payload.attacksLeft ?? 0);
    setFleetStepReady(!!payload.fleetStepReady);
  }), [character.id]);

  useEffect(() => on('vtt:targeting:start', payload => { targetingRef.current = payload; setTargeting(payload); }), []);

  // Combat chat named a spell it can't cast from words alone (an area, a choice): the same flow as clicking it here.
  const spellClickRef = useRef<((spell: Spell) => void) | null>(null);
  useEffect(() => on('vtt:combat:cast:prompt', ({ spellName }) => {
    const spell = [...hotbarSpells, ...ownedFeatureSpells(character)].find(s => s.name === spellName);
    if (spell) spellClickRef.current?.(spell);
  }), [hotbarSpells, character]);
  useEffect(() => on('vtt:targeting:cancel', () => { targetingRef.current = null; setTargeting(null); }), []);

  if (!combatActive || hidden) return null;

  const isDown = (playerCurrentHp ?? Infinity) <= 0;
  const isFlying = character.conditions?.some(c => c.name === 'Flying') ?? false;
  const baseSpeed = speedFt(character);
  const actionsDisabled = !isMyTurn || isDown;

  // Hand slots. An empty main hand (or one holding a non-weapon) falls back to Unarmed Strike
  // for any class; the off-hand slot is hidden unless it holds a weapon — except a Monk with an
  // empty off hand, whose Martial Arts Bonus Unarmed Strike lives there (offhandAttackFor
  // carries the full RAW gate: unarmored, shieldless, Monk weapons only).
  const mainHandItem = character.inventory?.find(item => item.id === character.equipment?.mainHand);
  const offHandItem = character.inventory?.find(item => item.id === character.equipment?.offHand);
  const mainWeapon = mainHandItem && isWeapon(mainHandItem) ? mainHandItem : undefined;
  const offWeapon = offHandItem && isWeapon(offHandItem) && (offHandItem.id !== mainWeapon?.id || (offHandItem.quantity >= 2 && !offHandItem.twoHanded)) ? offHandItem : undefined;
  const mainSlotWeapon = mainWeapon ?? unarmedStrikeFor(character);
  const actionUsable = !actionsDisabled && resources.action > 0;
  // Extra Attack: the Attack action already taken still has attacks in it — the server checks the weapon (Thirsting Blade).
  const attackUsable = actionUsable || (!actionsDisabled && attacksLeft > 0);
  // Two-Weapon Fighting off-hand weapon or Monk bonus strike — see offhandAttackFor. The
  // Two-Weapon Fighting style (added to damage) is checked server-side; every dual-wielder gets
  // the extra attack regardless of style, per RAW.
  const offhandAttack = offhandAttackFor(character);
  const offhandIsTwf = !!offhandAttack?.isOffhand;
  const monkBonusStrike = offhandAttack && !offhandAttack.isOffhand ? offhandAttack.weapon : undefined;
  // Nick (Weapon Mastery): once the action's attack is made, the off-hand swing needs no Bonus Action. The server
  // holds the once-a-turn and Attack-action rules; this only keeps the button live for it.
  // Light property: the off-hand swing follows the Attack action — a spent action stands in for it here, the server checks the real flag.
  const offhandReady = offhandIsTwf && !actionsDisabled && !resources.action;
  const nickReady = offhandReady && !nickUsed && [mainWeapon, offWeapon].some(w => w && activeMastery(character, w) === 'Nick');
  // Cleave (Weapon Mastery): after a hit, the spent main-hand slot offers the free swing at a second creature.
  const cleaveReady = !!cleaveFrom && !actionsDisabled && !!mainWeapon;

  const availableAbilities = Object.entries(ABILITY_DEFS).filter(([, a]) => abilityAvailable(character, a));
  /** An ability's picks: a spell list from the catalogue (Divine Intervention), else the shared abilityChoices. */
  const choicesOf = (ability: AbilityDef): string[] => {
    const list = ability.spellListChoice;
    return list ? spellCatalog.filter(s => spellListAllows(list, s, character)).map(s => s.name) : abilityChoices(character, ability) ?? [];
  };
  // Features that play out as spells (Divine Spark, Turn Undead) sit in the spell zone after the prepared spells.
  const hotbar = [...hotbarSpells, ...ownedFeatureSpells(character)];
  // Every RESOURCE_DEFS pool the character owns (Second Wind, Rage, Favored Enemy, ...) — not
  // just the ones with an ABILITY_DEFS button, so silently-spent pools (Favored Enemy's free
  // Hunter's Mark) get HUD representation too.
  const ownedResources = Object.values(RESOURCE_DEFS).filter(def => resourceMax(character, def.key) > 0);
  const slotTable = spellSlotTable(character);
  const slotsLeft = spellSlotsLeft(character);
  const castCtx: CastContext = { character, combatActive, isMyTurn, resources, metamagic: metamagicArmed, onMetamagicUsed: () => setMetamagicArmed([]) };
  // Set below the early return: handleSpellClick reads castCtx, which only exists once the dock renders.
  spellClickRef.current = handleSpellClick;
  const huntersMarkCost = huntersMark ? (actionCostFromCastingTime(huntersMark.castingTime) ?? 'action') : undefined;
  // Which resource pool the current targeting flow is about to spend — pulses that resource's
  // pips the same way the actionType pip already pulses (see the PIPS.map data-active check).
  // 2024 PHB Favored Enemy: a free Hunter's Mark while uses last, then it costs a slot like any spell.
  const favoredEnemyLeft = resourceCurrent(character, 'favoredEnemy') > 0;
  const huntersMarkFree = huntersMarkActive || favoredEnemyLeft;
  const huntersMarkUnusable = !huntersMarkFree && castableSlotLevels(character, 1).length === 0;
  const targetingHuntersMark = targeting?.kind === 'spell' && !!huntersMark && targeting.spell.name === huntersMark.name;
  // A redirect (already concentrating) or a free Favored Enemy cast spends no slot — don't pulse the slot pips for it.
  const castSpendsSlot = targeting?.kind === 'spell' && !concentratingOn(targeting.spell.name) && !(targetingHuntersMark && favoredEnemyLeft);
  const activeResourceKey = targeting?.kind === 'ability'
    ? ABILITY_DEFS[targeting.abilityKey]?.resourceKey
    : targetingHuntersMark && !huntersMarkActive && favoredEnemyLeft ? 'favoredEnemy'
    : targeting?.kind === 'spell' ? featureSpellFor(targeting.spell.name)?.resourceKey
    : undefined;

  function handleWeaponClick(weapon: Weapon) {
    if (!attackUsable) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'weapon', weapon, actionType: 'action' });
  }

  function handleCleaveClick(weapon: Weapon) {
    if (!cleaveReady) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'weapon', weapon, actionType: 'action', cleave: true });
  }

  // Unarmed Strike's Grapple/Shove options (2024 PHB) — targets like an attack, the target saves instead.
  function handleUnarmedMode(unarmedMode: UnarmedMode) {
    if (!attackUsable) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'weapon', weapon: unarmedStrikeFor(character), actionType: 'action', unarmedMode });
  }

  // Study: pick a creature to examine for what an illusion hides (Disguise Self). Shares the 'ability' targeting shape; Canvas routes the click.
  function handleStudy() {
    if (actionsDisabled || !resources.action) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'ability', abilityKey: 'study', label: 'Study', casterId: character.id, actionCost: 'action' });
  }

  function handleOffhandClick(weapon: Weapon) {
    if (actionsDisabled || !(resources.bonusAction || nickReady)) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'weapon', weapon, actionType: 'bonusAction', isOffhand: true });
  }

  // Not isOffhand — the bonus punch still gets its ability-mod damage bonus, unlike a true
  // off-hand weapon attack (see offhandStatBonus, combat.ts).
  function handleFlurryClick() {
    if (actionsDisabled || flurryLeft <= 0) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'weapon', weapon: unarmedStrikeFor(character), actionType: 'bonusAction', flurry: true });
  }

  function handleMonkBonusClick(weapon: Weapon) {
    if (actionsDisabled || !resources.bonusAction) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'weapon', weapon, actionType: 'bonusAction' });
  }

  function handleSpellClick(spell: Spell) {
    if (castBlocked(castCtx, spell)) return;
    if (spell.name === 'Find Familiar') {
      setFamiliarSpell(spell);
      return;
    }
    const shaped = metamagicArmed.length && metamagicArmed.every(o => !metamagicBlocker(spell, o)) ? applyMetamagics(spell, metamagicArmed) : spell;
    if (hasSpellChoices(character, shaped)) {
      setSpellModal({ spell: shaped, base: spell, choices: defaultSpellChoices(character, shaped) });
      return;
    }
    castSpell(castCtx, spell, {});
  }

  function confirmSpellModal() {
    if (!spellModal) return;
    const { base, choices } = spellModal;
    setSpellModal(null);
    castSpell(castCtx, base, choices);
  }

  function handleAbilityClick(key: string, ability: (typeof ABILITY_DEFS)[string]) {
    if (actionsDisabled || (ability.oneAttack ? !attackUsable : ability.actionCost !== 'free' && !resources[ability.actionCost])) return;
    const pool = abilityUsesLeft(character, ability);
    if (pool <= 0 || (ability.activeEffect && activeEffects.includes(ability.activeEffect))) return;
    if (ability.amountChoice) {
      setAmountModal({ key, amount: pool, cure: undefined });
      return;
    }
    dispatch('vtt:sheet:closed', {});
    if (ability.target === 'self') {
      const choices = choicesOf(ability);
      const chosenItem = choices.length ? (chosenItems[key] ?? choices[0]) : undefined;
      dispatch('vtt:combat:ability:use', { casterId: character.id, casterName: character.name, abilityKey: key, targetId: character.id, ...(chosenItem ? { chosenItem } : {}) });
    } else {
      dispatch('vtt:targeting:start', { kind: 'ability', abilityKey: key, label: ability.label, casterId: character.id, actionCost: ability.actionCost, ...(ability.includeSelf ? { includeSelf: true } : {}) });
    }
  }

  // Accept in the amount-params modal (Lay on Hands): heal for the chosen HP, or spend the
  // ability's flat cureCost to cure a condition instead — same targeting/self dispatch
  // handleAbilityClick uses for every other ability, just fed by the modal's state.
  function confirmAmountModal() {
    if (!amountModal) return;
    const { key, amount, cure } = amountModal;
    const ability = ABILITY_DEFS[key];
    setAmountModal(null);
    dispatch('vtt:sheet:closed', {});
    const chosenAmount = cure ? ability.cureCost : amount;
    if (ability.target === 'self') {
      dispatch('vtt:combat:ability:use', { casterId: character.id, casterName: character.name, abilityKey: key, targetId: character.id, chosenAmount, ...(cure ? { cureCondition: cure } : {}) });
    } else {
      dispatch('vtt:targeting:start', { kind: 'ability', abilityKey: key, label: ability.label, casterId: character.id, actionCost: ability.actionCost, chosenAmount, ...(cure ? { cureCondition: cure } : {}), ...(ability.includeSelf ? { includeSelf: true } : {}) });
    }
  }

  function spendResource(key: PipKey) {
    setResources(prev => {
      const next = { ...prev, [key]: Math.max(0, prev[key] - 1) };
      saveResources(character.id, next);
      return next;
    });
    const eventForKey = { action: 'vtt:combat:action:spent', bonusAction: 'vtt:combat:bonusAction:spent', reaction: 'vtt:combat:reaction:spent' } as const;
    dispatch(eventForKey[key], {});
  }

  function handleStandardAction(action: typeof STANDARD_ACTIONS[number]) {
    if (actionsDisabled || !resources.action) return;
    spendResource('action');
    // Every standard action (Dash, Dodge, Disengage, Hide) costs the same action — the client
    // spends its own pip above for instant feedback, but the server is the resource authority
    // (see emitResources) and never heard about any of these. The next thing that queries it
    // (e.g. a bonus-action offhand attack) would report the action as still available and stomp
    // the local spend, making it look like the action "came back". One shared notification for
    // all four instead of a one-off per action, since they all spend the same resource.
    dispatch('vtt:combat:standardAction:used', { actorId: character.id, key: action.key, ...('effect' in action ? { effect: action.effect } : {}) });
    // Dash movement is granted by the server once it accepts the action spend (movement:granted).
    if ('effect' in action && action.effect) {
      setActiveEffects(prev => prev.includes(action.effect) ? prev : [...prev, action.effect]);
    }
    if (action.key === 'disengage') dispatch('vtt:combat:disengage', { actorId: character.id });
  }

  // Restrained can come from a plain trap (Snare, no escape mechanic — you're stuck until
  // manually freed) or a skill-check-escapable spell (Ensnaring Strike, Entangle). The client
  // can't tell which without knowing the hook that applied it, so this always offers the
  // attempt; the server silently no-ops (refunding nothing, since it checks before spending) if
  // there's no escapeSkillCheck hook to roll against.
  const isRestrained = character.conditions?.some(c => c.name === 'Restrained') ?? false;

  // Prone (2024 PHB): crawling costs double (the map's drag cost), and standing up costs half your Speed.
  const isProne = character.conditions?.some(c => c.name === 'Prone') ?? false;
  const standCostFt = Math.floor(baseSpeed / 2);

  function handleStandUp() {
    if (actionsDisabled || standCostFt <= 0 || movementRemaining < standCostFt) return;
    dispatch('vtt:movement:used', { ft: standCostFt });
    dispatch('vtt:combat:stand', { targetId: character.id });
  }

  // Burning (2024 hazard): 1d4 Fire each turn until you spend an action to drop Prone and roll on the ground.
  const isBurning = character.conditions?.some(c => c.name === 'Burning') ?? false;

  function handleExtinguish() {
    if (actionsDisabled || !resources.action) return;
    spendResource('action');
    dispatch('vtt:condition:escape:attempt', { targetId: character.id, name: 'Burning' });
  }

  function handleEscapeAttempt() {
    if (actionsDisabled || !resources.action) return;
    spendResource('action');
    dispatch('vtt:condition:escape:attempt', { targetId: character.id, name: 'Restrained' });
  }

  // An unlocked action the server owns (Jump) is spent once per turn, marked 'Used <kind>' in the turn's active effects.
  const unlockUsed = (kind: keyof typeof ACTION_UNLOCKS) => 'serverOwned' in ACTION_UNLOCKS[kind] && activeEffects.includes(`Used ${kind}`);

  function handleActionUnlock(kind: keyof typeof ACTION_UNLOCKS) {
    const unlock = ACTION_UNLOCKS[kind];
    if (actionsDisabled || unlockUsed(kind)) return;
    if (unlock.cost === 'bonusAction') {
      if (!resources.bonusAction) return;
      spendResource('bonusAction');
    } else {
      if (movementRemaining < 10) return;
      dispatch('vtt:movement:used', { ft: 10 });
    }
    if ('serverOwned' in unlock) dispatch('vtt:combat:unlock:use', { actorId: character.id, action: kind });
    else dispatch('vtt:movement:gained', { ft: unlock.grantFt(baseSpeed) });
  }

  function handleElevationChange(deltaFt: number) {
    dispatch('vtt:combat:elevation:set', { targetId: character.id, elevationFt: Math.max(0, elevationFt + deltaFt) });
  }

  function handleHealerKit(targetId: string) {
    if (actionsDisabled || !resources.action) return;
    dispatch('vtt:combat:healerKit:use', { casterId: character.id, casterName: character.name, targetId });
    setHealerPicker(false);
  }

  // Out of free Favored Enemy casts, Hunter's Mark still casts with a spell slot (2024 PHB — it's
  // always prepared; combat.ts falls through to trySpendSpellCast). Blocked only with neither.
  // Homebrew Hunter's Echo: with moves learned, Favored Enemy opens a pick — Hunter's Mark or a learned move.
  function handleFavoredEnemy() {
    if (hasEnemySkill(character) && character.enemySkills?.length) setFavoredPicker(true);
    else handleCastHuntersMark();
  }
  function handleEnemySkill(skill: EnemySkill) {
    setFavoredPicker(false);
    if (actionsDisabled || !resources.action) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'spell', spell: enemySkillSpell(skill), casterId: character.id, actionType: 'action', casterLevel: character.level });
  }

  function handleCastHuntersMark() {
    setFavoredPicker(false);
    if (!huntersMark || !huntersMarkCost) return;
    if (actionsDisabled || !resources[huntersMarkCost] || huntersMarkUnusable) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'spell', spell: huntersMark, casterId: character.id, actionType: huntersMarkCost, casterLevel: character.level });
  }

  // Dragonborn Breath Weapon rides the spell-cast flow as a synthetic spell (breathWeaponSpell) —
  // the server rebuilds it from the saved ancestry and spends RESOURCE_DEFS.breathWeapon.
  const hasBreathWeapon = resourceMax(character, 'breathWeapon') > 0;
  const breathBlocked = actionsDisabled || !resources.action || resourceCurrent(character, 'breathWeapon') <= 0;

  function handleBreathShape(shape: BreathShape) {
    setBreathModal(false);
    const spell = breathWeaponSpell(character, shape);
    if (!spell || breathBlocked) return;
    dispatch('vtt:sheet:closed', {});
    dispatch('vtt:targeting:start', { kind: 'spell', spell, casterId: character.id, actionType: 'action', casterLevel: character.level });
  }

  // Warlock pact actions — see characterSheet/PactActions.tsx.
  const hasPactOfTheChain = !!character.invocations?.includes('Pact of the Chain');
  const familiarBlocked = !attackUsable;
  const familiarTargeting = targeting?.kind === 'weapon' && !!targeting.viaFamiliar;
  const hasPactOfTheBlade = !!character.invocations?.includes('Pact of the Blade');
  const pactBlocked = actionsDisabled || !resources.bonusAction;

  if (isDown) {
    const deathSuccesses = character.deathSaves?.successes ?? 0;
    const deathFailures = character.deathSaves?.failures ?? 0;
    // Three successes, a natural 20 that didn't wake them, or Spare the Dying — no more saves to track.
    if (character.deathSaves?.stable) {
      return (
        <div className="combat-dock-wrapper">
          <div className="combat-dock combat-dock--down">
            <span className="combat-dock-down-label combat-dock-down-label--stable">Stable</span>
          </div>
        </div>
      );
    }
    return (
      <div className="combat-dock-wrapper">
        <div className="combat-dock combat-dock--down">
          <span className="combat-dock-down-label">
            {isMyTurn ? 'Making death save…' : 'Unconscious'}
          </span>
          <PipCounter
            color="deathSaveSuccess"
            shape="circle"
            max={3}
            current={deathSuccesses}
            title={`${deathSuccesses}/3 death save successes`}
          />
          <PipCounter
            color="deathSaveFailure"
            shape="circle"
            max={3}
            current={deathFailures}
            title={`${deathFailures}/3 death save failures`}
          />
        </div>
      </div>
    );
  }

  const bonusUsable = !actionsDisabled && resources.bonusAction > 0;
  // Something on the dock could still spend the bonus action — each bonus-cost button's own enabled check.
  const bonusLeft = bonusUsable && [
    offhandReady,
    !!monkBonusStrike,
    activeBuffs.filter((kind): kind is keyof typeof ACTION_UNLOCKS => kind in ACTION_UNLOCKS).some(kind => ACTION_UNLOCKS[kind].cost === 'bonusAction' && !unlockUsed(kind)),
    availableAbilities.some(([, a]) => a.actionCost === 'bonusAction' && abilityUsesLeft(character, a) > 0),
    huntersMarkCost === 'bonusAction' && !huntersMarkUnusable,
    hasPactOfTheBlade && !pactBlocked,
    hotbar.some(spell => spellActionCost(spell) === 'bonusAction' && !castBlocked(castCtx, spell)),
  ].some(Boolean);
  // Nothing left worth doing this turn: action spent, no usable bonus action, no free Cleave/Nick swing waiting — End Turn glows.
  const turnDone = isMyTurn && !isDown && !resources.action && !attacksLeft && !bonusLeft && !cleaveReady && !nickReady;

  const amountModalAbility = amountModal ? ABILITY_DEFS[amountModal.key] : undefined;
  const amountModalPool = amountModalAbility ? abilityUsesLeft(character, amountModalAbility) : 0;
  const amountModalCureCost = amountModalAbility?.cureCost;
  const amountModalCanCure = amountModalCureCost !== undefined && amountModalPool >= amountModalCureCost;
  const amountModalCanAccept = amountModal ? (amountModal.cure ? amountModalCanCure : amountModal.amount >= 1) : false;

  const healersKit = character.inventory?.find(i => i.name === "Healer's Kit" && i.quantity > 0);
  const healerTargets = [
    { name: character.name, id: character.id },
    ...connectedAllies.filter(name => name !== character.name && allyCharacterIds[name]).map(name => ({ name, id: allyCharacterIds[name]! })),
  ];
  const canUseHealerKit = hasOriginFeat(character, 'Healer') && !!healersKit && actionUsable;

  const btnClass = (spent: boolean, active = false) =>
    `combat-dock-weapon-btn${spent ? ' combat-dock-weapon-btn--spent' : ''}${active ? ' combat-dock-weapon-btn--active' : ''}`;
  const targetingWeapon = targeting?.kind === 'weapon' ? targeting : undefined;
  const hasClassSection = availableAbilities.length > 0 || !!huntersMark || hasBreathWeapon || hasPactOfTheChain || hasPactOfTheBlade;

  const picker = favoredPicker && (
    <FavoredEnemyModal character={character} markCost={huntersMarkCost ?? 'bonusAction'} markFree={huntersMarkFree}
      canMark={!!huntersMark && !actionsDisabled && !!resources[huntersMarkCost ?? 'bonusAction'] && !huntersMarkUnusable}
      actionLeft={!actionsDisabled && resources.action > 0} onMark={handleCastHuntersMark} onSkill={handleEnemySkill} onClose={() => setFavoredPicker(false)} />
  );
  return <>{picker}<CombatDockView canUseHealerKit={canUseHealerKit} healerPicker={healerPicker} healerTargets={healerTargets} handleHealerKit={handleHealerKit} character={character} setHealerPicker={setHealerPicker} movementRemaining={movementRemaining} elevationFt={elevationFt} isFlying={isFlying} handleElevationChange={handleElevationChange} resources={resources} targeting={targeting} ownedResources={ownedResources} activeResourceKey={activeResourceKey} slotTable={slotTable} slotsLeft={slotsLeft} castSpendsSlot={castSpendsSlot} activeEffects={activeEffects} cleaveReady={cleaveReady} btnClass={btnClass} targetingWeapon={targetingWeapon} mainSlotWeapon={mainSlotWeapon} handleCleaveClick={handleCleaveClick} actionUsable={actionUsable} attackUsable={attackUsable} handleWeaponClick={handleWeaponClick} offWeapon={offWeapon} offhandIsTwf={offhandIsTwf} nickReady={nickReady} offhandReady={offhandReady} bonusUsable={bonusUsable} handleOffhandClick={handleOffhandClick} monkBonusStrike={monkBonusStrike} handleMonkBonusClick={handleMonkBonusClick} flurryLeft={actionsDisabled ? 0 : flurryLeft} handleFlurryClick={handleFlurryClick} handleStandardAction={handleStandardAction} handleStudy={handleStudy} handleUnarmedMode={handleUnarmedMode} grappling={grappling} isProne={isProne} actionsDisabled={actionsDisabled} standCostFt={standCostFt} handleStandUp={handleStandUp} isBurning={isBurning} handleExtinguish={handleExtinguish} isRestrained={isRestrained} handleEscapeAttempt={handleEscapeAttempt} activeBuffs={activeBuffs} unlockUsed={unlockUsed} handleActionUnlock={handleActionUnlock} healersKit={healersKit} metamagicArmed={metamagicArmed} setMetamagicArmed={setMetamagicArmed} choicesOf={choicesOf} fleetStepReady={fleetStepReady} hasClassSection={hasClassSection} availableAbilities={availableAbilities} chosenItems={chosenItems} setChosenItems={setChosenItems} handleAbilityClick={handleAbilityClick} huntersMark={huntersMark} huntersMarkCost={huntersMarkCost} huntersMarkUnusable={huntersMarkUnusable} targetingHuntersMark={targetingHuntersMark} huntersMarkActive={huntersMarkActive} favoredPicks={hasEnemySkill(character) && !!character.enemySkills?.length} favoredEnemyLeft={favoredEnemyLeft} handleCastHuntersMark={handleFavoredEnemy} hasBreathWeapon={hasBreathWeapon} breathBlocked={breathBlocked} setBreathModal={setBreathModal} hasPactOfTheBlade={hasPactOfTheBlade} pactBlocked={pactBlocked} setPactModal={setPactModal} hasPactOfTheChain={hasPactOfTheChain} familiarBlocked={familiarBlocked} familiarTargeting={familiarTargeting} hotbarSpells={hotbar} castCtx={castCtx} handleSpellClick={handleSpellClick} isMyTurn={isMyTurn} turnDone={turnDone} spellModal={spellModal} setSpellModal={setSpellModal} confirmSpellModal={confirmSpellModal} breathModal={breathModal} handleBreathShape={handleBreathShape} familiarSpell={familiarSpell} setFamiliarSpell={setFamiliarSpell} pactModal={pactModal} amountModal={amountModal} amountModalAbility={amountModalAbility} setAmountModal={setAmountModal} amountModalPool={amountModalPool} amountModalCureCost={amountModalCureCost} amountModalCanCure={amountModalCanCure} confirmAmountModal={confirmAmountModal} amountModalCanAccept={amountModalCanAccept} /></>;
}
