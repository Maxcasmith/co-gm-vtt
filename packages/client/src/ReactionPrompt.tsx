import { useEffect, useState } from 'react';
import type { ReactionOffer, ReactionOfferOption } from 'shared';
import { on } from './events';
import { Button } from './components/Button/Button.tsx';
import { PickTile } from './characterSheet/DamageTypeTiles.tsx';
import { ConditionIcon } from './characterSheet/ConditionIcon.tsx';
import './styles/reaction-prompt.css';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

/** The decline button, by what the offer answers. 'luck'/'protect' come before the d20 is rolled, so the attack may still miss. */
const DECLINE_LABEL: Record<ReactionOfferOption['kind'], string> = {
  defend: 'Take the hit',
  retaliate: 'Let it go',
  opportunity: 'Let them go',
  protect: 'Let it roll',
  luck: 'Let it roll',
  luckReroll: 'Accept the miss',
  reroll: 'Let it stand',
  fall: 'Let it fall',
  slowFall: 'Just fall',
  boost: 'Keep the roll',
  heroicReroll: 'Keep the roll',
  cuttingWords: 'Let it stand',
  deflect: 'Take the hit',
  openHand: 'No technique',
  hordeBreaker: 'No extra attack',
  stunningStrike: 'No Stunning Strike',
  uncannyDodge: 'Take it all',
  huntersDefense: 'Take it all',
  quiveringPalm: 'Not now',
  combatProwess: 'Keep the miss',
  energyRedirection: 'Let it go',
  fate: 'Let it stand',
  strokeOfLuck: 'Keep the roll',
  cunningStrike: 'Full Sneak Attack',
  darkLuck: 'Keep the roll',
  countercharm: 'Let it stand',
  brutalStrike: 'Keep the Advantage',
  tacticalMaster: 'Weapon\'s own Mastery',
  indomitable: 'Keep the roll',
  selfRestoration: 'Keep them',
  superiorPrey: 'Just the one',
  disciplinedSurvivor: 'Keep the roll',
  peerlessSkill: 'Keep the roll',
  hurlThroughHell: 'Not this time',
};

/** What each Cunning Strike effect does, for its offer's line (server: combat/stateEngine/cunningStrike.ts). */
/** What each Brutal Strike blow does on the hit (Barbarian 9 / 13; two at once from 17). */
const BRUTAL_BLOW_EFFECT: Record<string, string> = {
  'Forceful Blow': 'it is pushed 15 feet away',
  'Hamstring Blow': 'its Speed drops by 15 feet until your next turn',
  'Staggering Blow': "it has Disadvantage on its next save and can't make Opportunity Attacks until your next turn",
  'Sundering Blow': 'the next attack against it by someone else gets +5',
};
const CUNNING_STRIKE_EFFECT: Record<string, string> = {
  Poison: 'a Constitution save or Poisoned for a minute',
  Trip: 'a Dexterity save or Prone',
  Withdraw: "half your Speed of movement that doesn't provoke",
  'Stealth Attack': 'staying hidden, if you end the turn behind Three-Quarters or Total Cover',
  Daze: 'a Constitution save or only an action or a Bonus Action on its next turn',
  'Knock Out': 'a Constitution save or Unconscious for a minute',
  Obscure: 'a Dexterity save or Blinded until the end of its next turn',
};

interface Props {
  /** Answers the server with the chosen option's spellName, or null to decline. */
  onRespond: (requestId: string, spellName: string | null) => void;
  /** House rule (Game Settings → Reaction Sidebar) — shows each option's roll/AC detail panel. */
  showDetailsByDefault: boolean;
}

/**
 * Sidebar shown while the server holds an attack/damage event open waiting on a reaction —
 * lists every reaction spell currently eligible, not just one, since a single hit can make more
 * than one of a player's known reactions (Shield, Hellish Rebuke, ...) usable at once.
 *
 * Clicking an option only selects it; Confirm sends the pick. Only one can be taken (one Reaction).
 *
 * The countdown is real: when it reaches zero the server has already auto-declined, so the
 * panel closes itself rather than sending a response that would arrive too late.
 */
export default function ReactionPrompt({ onRespond, showDetailsByDefault }: Props) {
  const [offer, setOffer] = useState<ReactionOffer | null>(null);
  const [msLeft, setMsLeft] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => on('vtt:combat:reaction:offer', payload => {
    setOffer(payload);
    setMsLeft(payload.expiresInMs);
    setSelected(null);
  }), []);

  // The server withdrew the offer (timed out on its side) — drop it without answering.
  useEffect(() => on('vtt:combat:reaction:close', ({ requestId }) => {
    setOffer(prev => (prev?.requestId === requestId ? null : prev));
  }), []);

  useEffect(() => {
    if (!offer) return;
    const tick = setInterval(() => {
      setMsLeft(prev => {
        const next = prev - 100;
        if (next <= 0) { setOffer(null); return 0; }
        return next;
      });
    }, 100);
    return () => clearInterval(tick);
  }, [offer]);

  if (!offer) return null;

  const respond = (spellName: string | null) => {
    onRespond(offer.requestId, spellName);
    setOffer(null);
  };

  const secondsLeft = Math.ceil(msLeft / 1000);

  return (
    <div className="reaction-sidebar">
      <div className="reaction-sidebar-header">
        <p className="reaction-eyebrow">Reaction — {secondsLeft}s</p>
        <progress className="reaction-timer" max={offer.expiresInMs} value={msLeft} />
      </div>

      {offer.options[0]?.kind === 'selfRestoration' ? (
        // Self-Restoration (Monk 10): the three conditions as tiles, the ones not on you greyed out — the damage-type pick's look.
        <div className="reaction-options">
          <p className="reaction-detail">Your turn is ending. Shake off one of these?</p>
          <div className="damage-tiles-grid">
            {offer.options.map(option => (
              <PickTile
                key={option.spellName}
                name={option.spellName}
                icon={<ConditionIcon className="damage-tile-icon" name={option.spellName} />}
                picked={selected === option.spellName}
                locked={!!option.locked}
                lockedTitle={`${option.spellName} — not on you`}
                onPick={() => setSelected(option.spellName)}
              />
            ))}
          </div>
        </div>
      ) : (
      <div className="reaction-options" role="radiogroup" aria-label="Reactions">
        {offer.options.map(option => {
          const key = option.key ?? option.spellName;
          return (
          <div
            role="radio"
            tabIndex={0}
            aria-checked={selected === key}
            className={`reaction-option${selected === key ? ' reaction-option--selected' : ''}`}
            key={key}
            onClick={() => setSelected(key)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(key); } }}
          >
            <h3 className="reaction-option-title">{option.spellName}{option.slotLevel ? ` (level ${option.slotLevel} slot)` : ''}{option.kind === 'reroll' || option.kind === 'hordeBreaker' || option.kind === 'superiorPrey' ? ` — ${option.targetName}` : ''}</h3>
            {option.roll && (
              <Tooltip as="div" text={`d20: ${option.roll.d20}`}
                className={`reaction-roll${option.roll.d20 === 20 ? ' reaction-roll--crit' : option.roll.d20 === 1 ? ' reaction-roll--fumble' : ''}`}
              >
                <svg className="reaction-roll-icon" viewBox="0 0 100 100" aria-hidden="true">
                  <polygon points="50,3 93,27 93,73 50,97 7,73 7,27" />
                  <polygon className="reaction-roll-facet" points="50,3 93,73 7,73" />
                </svg>
                <span className="reaction-roll-total">{option.roll.total}</span>
              </Tooltip>
            )}
            {option.kind === 'defend' ? (
              <>
                <p className="reaction-detail">
                  {option.attackerName}&apos;s {option.sourceName} hits AC {option.currentAc} with {option.attackTotal}.
                </p>
                <p className="reaction-outcome">
                  Raises your AC to {option.boostedAc} — the attack would miss.
                </p>
              </>
            ) : option.kind === 'opportunity' ? (
              <p className="reaction-detail">
                {option.sourceName} is moving out of your reach. Strike now, before it's gone?
              </p>
            ) : option.kind === 'fall' ? (
              <p className="reaction-detail">
                {option.targetName} is plunging {option.sourceName}. Slow the descent so the landing is harmless?
              </p>
            ) : option.kind === 'slowFall' ? (
              <p className="reaction-detail">
                You're about to drop {option.sourceName}. Use your Reaction to take {option.attackTotal} off the falling damage?
              </p>
            ) : option.kind === 'protect' ? (
              <p className="reaction-detail">
                {option.attackerName} is attacking {option.targetName}, within 5 feet of you. Impose Disadvantage on the attack?
              </p>
            ) : option.kind === 'luck' ? (
              <p className="reaction-detail">
                {option.attackerName}&apos;s {option.sourceName} is attacking you. Spend a Luck Point to impose Disadvantage on the attack?
              </p>
            ) : option.kind === 'reroll' ? (
              <p className="reaction-detail">
                {option.attackerName}&apos;s {option.sourceName} succeeded ({option.attackTotal}). Make them reroll the d20 and keep the lower — and give {option.targetName} Advantage on their next d20 test?
              </p>
            ) : option.kind === 'boost' ? (
              <p className="reaction-detail">
                Your {option.sourceName} check fell short. Spend a Second Wind to add 1d10? If it still falls short, the Second Wind isn't spent.
              </p>
            ) : option.kind === 'heroicReroll' ? (
              <p className="reaction-detail">
                Your {option.sourceName} failed with {option.attackTotal}. Spend Heroic Inspiration to reroll the d20? The new roll stands.
              </p>
            ) : option.kind === 'cuttingWords' ? (
              <p className="reaction-detail">
                {option.attackerName}&apos;s attack hits {option.targetName} ({option.attackTotal} vs AC {option.currentAc}). Spend a Bardic Inspiration to cut its {option.sourceName}?
              </p>
            ) : option.kind === 'deflect' ? (
              <p className="reaction-detail">
                {option.key?.endsWith('redirect') ? `Deflected to nothing. Spend a Focus Point to ${option.sourceName.replace(' (1 Focus Point)', '')}?` : `${option.attackerName}'s ${option.sourceName} hits you for ${option.attackTotal}. Deflect it (1d10 + Dexterity + Monk level)?`}
              </p>
            ) : option.kind === 'openHand' ? (
              <p className="reaction-detail">
                Your Flurry strike hits {option.targetName}. {option.spellName.endsWith('Addle') ? 'It can\'t make Opportunity Attacks until its next turn.' : option.spellName.endsWith('Push') ? 'Strength save or pushed 15 feet away.' : 'Dexterity save or knocked Prone.'}
              </p>
            ) : option.kind === 'stunningStrike' ? (
              <p className="reaction-detail">
                Your strike hits {option.targetName}. Spend a Focus Point: Constitution save or Stunned until your next turn (on a success, its Speed is halved and the next attack against it has Advantage)?
              </p>
            ) : option.kind === 'hurlThroughHell' ? (
              <p className="reaction-detail">
                Your attack hits {option.targetName}. Spend {option.sourceName} to hurl it through the Lower Planes — a Charisma save, or it&apos;s gone until the end of your next turn and returns for 8d10 Psychic?
              </p>
            ) : option.kind === 'disciplinedSurvivor' ? (
              <p className="reaction-detail">
                Your {option.sourceName} failed with {option.attackTotal}. Spend a Focus Point to reroll it? The new roll stands.
              </p>
            ) : option.kind === 'peerlessSkill' ? (
              <p className="reaction-detail">
                Your {option.sourceName} fell short with {option.attackTotal}. Add your Bardic Inspiration die ({option.targetName})? It&apos;s only spent if that makes it.
              </p>
            ) : option.kind === 'superiorPrey' ? (
              <p className="reaction-detail">
                Your Hunter&apos;s Mark bites. Deal its {option.sourceName} to {option.targetName} as well?
              </p>
            ) : option.kind === 'brutalStrike' ? (
              <p className="reaction-detail">
                Brutal Strike on {option.targetName}: give up Advantage on this attack; if it hits, +{option.sourceName} and {option.spellName.split(' + ').map(b => BRUTAL_BLOW_EFFECT[b] ?? b).join(', and ')}?
              </p>
            ) : option.kind === 'tacticalMaster' ? (
              <p className="reaction-detail">
                Your hit lands on {option.targetName}. Use {option.spellName} instead of your weapon&apos;s {option.sourceName}?
              </p>
            ) : option.kind === 'indomitable' ? (
              <p className="reaction-detail">
                Your {option.sourceName} failed with {option.attackTotal}. Spend Indomitable to reroll it with {option.targetName}? The new roll stands.
              </p>
            ) : option.kind === 'countercharm' ? (
              <p className="reaction-detail">
                {option.targetName === 'you' ? 'You' : option.attackerName} failed the {option.sourceName} ({option.attackTotal}). Use your Reaction to reroll it with Advantage?
              </p>
            ) : option.kind === 'darkLuck' ? (
              <p className="reaction-detail">
                Your {option.sourceName} fell short with {option.attackTotal}. Spend a use of Dark One&apos;s Own Luck to add 1d10?
              </p>
            ) : option.kind === 'cunningStrike' ? (
              <p className="reaction-detail">
                Your Sneak Attack lands on {option.targetName}. Forgo {option.sourceName} for {CUNNING_STRIKE_EFFECT[option.spellName.replace('Cunning Strike: ', '')] ?? option.spellName}?
              </p>
            ) : option.kind === 'uncannyDodge' ? (
              <p className="reaction-detail">
                {option.attackerName}&apos;s {option.sourceName} hits you for {option.attackTotal}. Halve the damage?
              </p>
            ) : option.kind === 'strokeOfLuck' ? (
              <p className="reaction-detail">
                Your {option.sourceName}{option.targetName ? ` against ${option.targetName}` : ''} failed with {option.attackTotal}. Turn the d20 into a 20 (Stroke of Luck, once a rest)?
              </p>
            ) : option.kind === 'fate' ? (
              <p className="reaction-detail">
                {option.attackerName}&apos;s {option.sourceName} came to {option.attackTotal}. Twist fate by {option.targetName} (Boon of Fate, once a fight)?
              </p>
            ) : option.kind === 'energyRedirection' ? (
              <p className="reaction-detail">
                Redirect the energy at {option.targetName}? They make a Dexterity save or take {option.sourceName}.
              </p>
            ) : option.kind === 'combatProwess' ? (
              <p className="reaction-detail">
                Your {option.sourceName} attack against {option.targetName} missed AC {option.currentAc} with {option.attackTotal}. Hit instead (Boon of Combat Prowess)?
              </p>
            ) : option.kind === 'quiveringPalm' ? (
              <p className="reaction-detail">
                Your Unarmed Strike hits {option.targetName}. Spend {option.sourceName} to set Quivering Palm&apos;s vibrations in it?
              </p>
            ) : option.kind === 'huntersDefense' ? (
              <p className="reaction-detail">
                {option.attackerName}&apos;s {option.sourceName} hits you for {option.attackTotal}. Resist that damage type until the end of the turn?
              </p>
            ) : option.kind === 'hordeBreaker' ? (
              <p className="reaction-detail">
                Make another attack with your {option.sourceName} against {option.targetName}, beside your first target?
              </p>
            ) : option.kind === 'luckReroll' ? (
              <p className="reaction-detail">
                Your {option.sourceName} attack against {option.targetName} missed AC {option.currentAc} with {option.attackTotal}. Spend a Luck Point to reroll?
              </p>
            ) : (
              <p className="reaction-detail">
                {option.attackerName}&apos;s {option.sourceName} just hit you. Strike back?
              </p>
            )}
            {showDetailsByDefault && (
              <dl className="reaction-info">
                <dt>Source</dt><dd>{option.attackerName} — {option.sourceName}</dd>
                {option.targetName !== undefined && (<><dt>Target</dt><dd>{option.targetName}</dd></>)}
                {option.attackTotal !== undefined && (<><dt>Roll total</dt><dd>{option.attackTotal}</dd></>)}
                {option.currentAc !== undefined && (<><dt>AC</dt><dd>{option.currentAc}</dd></>)}
                {option.boostedAc !== undefined && (<><dt>Boosted AC</dt><dd>{option.boostedAc}</dd></>)}
              </dl>
            )}
          </div>
          );
        })}
      </div>
      )}

      <Button variant="ghost" className="reaction-accept" disabled={!selected} onClick={() => respond(selected)}>
        Confirm
      </Button>

      <Button variant="ghost" className="reaction-decline" onClick={() => respond(null)}>
        {DECLINE_LABEL[offer.options[0]?.kind ?? 'defend']}
      </Button>
    </div>
  );
}
