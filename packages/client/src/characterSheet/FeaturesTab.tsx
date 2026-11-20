import { useState, type ReactNode } from "react";
import type { Character } from "shared";
import { characterClasses, resourceCurrent, ELDRITCH_INVOCATIONS, FEATS, FIGHTING_STYLES, featuresUpTo, ownedFeatureSpells, hasEnemySkill, enemySkillSlots, ENEMY_SKILL_CHOICE } from "shared";
import { SPECIES_FEATURES, BACKGROUND_FEAT, BACKGROUND_SKILLS, ORIGIN_FEAT_DETAILS } from "../character-creation/srd.ts";
import { Button } from "../components/Button/Button.tsx";
import { ActionCostDot } from "./helpers.tsx";
import { PactWeaponModal, startFamiliarAttack } from "./PactActions.tsx";
import { WildShapeControls } from "./WildShapeControls.tsx";
import { featureChoices, featureUses, resolveFeature } from "./sheetNumbers.ts";
import { dispatch } from "../events.ts";

/** A feature heading that folds its list away (open by default). */
function FeatureGroup({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <details className="sheet-feature-group" open>
      <summary className="sheet-feature-group-title">{title}</summary>
      {children}
    </details>
  );
}

function FeatureUses({ character, name }: { character: Character; name: string }) {
  const uses = featureUses(character, name);
  return uses ? <span className="sheet-feature-uses">{uses}</span> : null;
}

function FeatureChoices({ character, name }: { character: Character; name: string }) {
  const picked = featureChoices(character, name);
  if (!picked.length) return null;
  return <div className="sheet-feature-desc"><strong>Chosen:</strong> {picked.join(", ")}</div>;
}

/**
 * `canAction`/`canBonusAction`: whether this character could spend that resource right now. Pact
 * Weapon is free outside combat; Familiar Attack only exists inside one (it replaces an attack).
 */
export function FeaturesTab({ character, combatActive, canAction, canBonusAction }: {
  character: Character; combatActive: boolean; canAction: boolean; canBonusAction: boolean;
}) {
  const [pactModal, setPactModal] = useState(false);
  const invocations = ELDRITCH_INVOCATIONS.filter((inv) => character.invocations?.includes(inv.name));
  const pactBlocked = combatActive && !canBonusAction;
  const familiarBlocked = !combatActive || !canAction;
  const classes = characterClasses(character);
  const bgFeatName = BACKGROUND_FEAT[character.background];
  const bgFeat = bgFeatName ? ORIGIN_FEAT_DETAILS[bgFeatName] : undefined;
  // Human gets a bonus Origin feat on top of the one from their background — see AttributesTab.tsx.
  const originFeat = character.species === "Human" && character.speciesOriginFeat
    ? ORIGIN_FEAT_DETAILS[character.speciesOriginFeat]
    : undefined;
  return (
    <>
      {classes.map((c) => (
        <FeatureGroup key={c.class} title={<>{c.subclass ? `${c.subclass} ${c.class}` : c.class} Features</>}>
          {featuresUpTo(c.class, c.level, c.subclass).map((raw) => {
            const f = resolveFeature(character, raw);
            return (
              <div key={`${raw.level}:${raw.source}:${raw.name}`} className="sheet-feature">
                <div className="sheet-feature-name">
                  {f.name}
                  <span className="sheet-feature-level"> · Level {raw.level}{raw.source !== c.class ? ` ${raw.source}` : ""}</span>
                  <FeatureUses character={character} name={raw.name} />
                </div>
                <div className="sheet-feature-desc">{f.description}</div>
                <FeatureChoices character={character} name={raw.name} />
                {raw.name === "Wild Shape" && !combatActive && <WildShapeControls character={character} />}
                {/* Out of a fight, a Channel Divinity that works there (Divine Sense) is used from here — in one, from the hotbar. */}
                {raw.name === "Channel Divinity" && !combatActive && ownedFeatureSpells(character).filter(sp => sp.combat?.explorationCastable).map(sp => (
                  <Button
                    key={sp.name}
                    variant="ghost"
                    className="sheet-spell-cast-btn"
                    onClick={() => dispatch("vtt:combat:spell:cast", { casterId: character.id, casterName: character.name, spell: sp, slotLevel: 0, targetIds: [character.id] })}
                  >
                    {sp.name}
                  </Button>
                ))}
                {raw.name === "Magical Cunning" && !combatActive && (
                  <Button
                    variant="ghost"
                    className={`sheet-spell-cast-btn${resourceCurrent(character, "magicalCunning") <= 0 || !character.pactSlotsUsed ? " sheet-spell-cast-btn--disabled" : ""}`}
                    disabled={resourceCurrent(character, "magicalCunning") <= 0 || !character.pactSlotsUsed}
                    onClick={() => dispatch("vtt:character:magicalCunning", { characterId: character.id })}
                  >
                    Perform the rite (1 minute)
                  </Button>
                )}
              </div>
            );
          })}
          {/* Homebrew Hunter's Echo is a pick, not a table feature: listed here while it's on. */}
          {c.class === "Ranger" && hasEnemySkill(character) && (
            <div className="sheet-feature">
              <div className="sheet-feature-name">
                Hunter&apos;s Echo
                <span className="sheet-feature-level"> · Level 3 Hunter</span>
                <span className="sheet-feature-uses">{(character.enemySkills ?? []).length}/{enemySkillSlots(character)} Echoes</span>
              </div>
              <div className="sheet-feature-desc">{ENEMY_SKILL_CHOICE.options[0]!.description}</div>
            </div>
          )}
        </FeatureGroup>
      ))}

      {character.feats && character.feats.length > 0 && (
        <FeatureGroup title={<>Feats</>}>
          {character.feats.map((name, i) => {
            const feat = FEATS.find(f => f.name === name) ?? FIGHTING_STYLES.find(s => s.name === name) ?? ORIGIN_FEAT_DETAILS[name];
            return (
              <div key={`${name}:${i}`} className="sheet-feature">
                <div className="sheet-feature-name">{name}</div>
                {feat && <div className="sheet-feature-desc">{feat.description}</div>}
              </div>
            );
          })}
        </FeatureGroup>
      )}

      {invocations.length > 0 && (
        <FeatureGroup title={<>Eldritch Invocations</>}>
          {invocations.map((inv) => (
            <div key={inv.name} className="sheet-feature">
              <div className="sheet-feature-name">{inv.name}</div>
              <div className="sheet-feature-desc">{inv.description}</div>
              {inv.name === "Pact of the Blade" && (
                <Button
                  variant="ghost"
                  className={`sheet-spell-cast-btn${pactBlocked ? " sheet-spell-cast-btn--disabled" : ""}`}
                  disabled={pactBlocked}
                  onClick={() => setPactModal(true)}
                >
                  {combatActive && <ActionCostDot cost="bonusAction" />}
                  Pact Weapon
                </Button>
              )}
              {inv.name === "Pact of the Chain" && (
                <Button
                  variant="ghost"
                  className={`sheet-spell-cast-btn${familiarBlocked ? " sheet-spell-cast-btn--disabled" : ""}`}
                  disabled={familiarBlocked}
                  onClick={() => startFamiliarAttack(character)}
                >
                  <ActionCostDot cost="action" />
                  Familiar Attack
                </Button>
              )}
            </div>
          ))}
        </FeatureGroup>
      )}
      {pactModal && <PactWeaponModal character={character} onClose={() => setPactModal(false)} />}

      {((SPECIES_FEATURES[character.species] ?? []).length > 0 || originFeat) && (
        <FeatureGroup title={<>{character.species} Traits</>}>
          {(SPECIES_FEATURES[character.species] ?? []).map((f) => (
            <div key={f.name} className="sheet-feature">
              <div className="sheet-feature-name">{f.name}<FeatureUses character={character} name={f.name} /></div>
              <div className="sheet-feature-desc">{f.description}</div>
            </div>
          ))}
          {originFeat && (
            <div className="sheet-feature">
              <div className="sheet-feature-name">
                {originFeat.name}<FeatureUses character={character} name={originFeat.name} />
              </div>
              <div className="sheet-feature-desc">{originFeat.description}</div>
            </div>
          )}
        </FeatureGroup>
      )}

      {(bgFeat ||
        (BACKGROUND_SKILLS[character.background] ?? []).length > 0) && (
          <FeatureGroup title={<>{character.background} Background</>}>
            {bgFeat && (
              <div className="sheet-feature">
                <div className="sheet-feature-name">
                  {bgFeat.name}<FeatureUses character={character} name={bgFeat.name} />
                </div>
                <div className="sheet-feature-desc">
                  {bgFeat.description}
                </div>
              </div>
            )}
            {(BACKGROUND_SKILLS[character.background] ?? []).length > 0 && (
              <div className="sheet-feature">
                <div className="sheet-feature-name">Skill Proficiencies</div>
                <div className="sheet-feature-desc">
                  {BACKGROUND_SKILLS[character.background]!.join(", ")}
                </div>
              </div>
            )}
          </FeatureGroup>
        )}
    </>
  );
}
