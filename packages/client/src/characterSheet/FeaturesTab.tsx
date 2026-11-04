import { useState } from "react";
import type { Character } from "shared";
import { characterClasses, RESOURCE_DEFS, resourceCurrent, resourceMax, ELDRITCH_INVOCATIONS, FEATS, FIGHTING_STYLES, featuresUpTo } from "shared";
import { SPECIES_FEATURES, BACKGROUND_FEAT, BACKGROUND_SKILLS, ORIGIN_FEAT_DETAILS } from "../character-creation/srd.ts";
import { Button } from "../components/Button/Button.tsx";
import { ActionCostDot } from "./helpers.tsx";
import { PactWeaponModal, startFamiliarAttack } from "./PactActions.tsx";
import { WildShapeControls } from "./WildShapeControls.tsx";
import { dispatch } from "../events.ts";

// The generic "Fighting Style" class feature just lists the options — once a style is picked,
// show that style's own name/description instead of the placeholder text.
function resolveFeature(character: Character, f: { name: string; description: string }): { name: string; description: string } {
  if (f.name !== "Fighting Style" || !character.fightingStyle) return f;
  const style = FIGHTING_STYLES.find(s => s.name === character.fightingStyle);
  return style ? { name: `Fighting Style: ${style.name}`, description: style.description } : f;
}

// Matches a feature's display name to the RESOURCE_DEFS pool this character owns under it (Second
// Wind, Rage, Lucky, ...) — owned, because two classes can share a label (Channel Divinity).
function resourceKeyForFeature(character: Character, name: string): string | undefined {
  return Object.values(RESOURCE_DEFS).find((def) => def.label === name && resourceMax(character, def.key) > 0)?.key;
}

function FeatureUses({ character, name }: { character: Character; name: string }) {
  const key = resourceKeyForFeature(character, name);
  if (!key) return null;
  return <span className="sheet-feature-uses">{resourceCurrent(character, key)}/{resourceMax(character, key)}</span>;
}

/** Level-up picks recorded against a feature (Metamagic, Hunter's Prey, a second Fighting Style). */
function FeatureChoices({ character, name }: { character: Character; name: string }) {
  const picked = Object.entries(character.featureChoices ?? {}).filter(([key]) => key === name || key.startsWith(`${name} (`)).flatMap(([, v]) => v);
  if (!picked.length) return null;
  return <div className="sheet-feature-desc"><strong>Chosen:</strong> {[...new Set(picked)].join(", ")}</div>;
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
        <div key={c.class} className="sheet-feature-group">
          <p className="sheet-feature-group-title">{c.subclass ? `${c.subclass} ${c.class}` : c.class} Features</p>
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
        </div>
      ))}

      {character.feats && character.feats.length > 0 && (
        <div className="sheet-feature-group">
          <p className="sheet-feature-group-title">Feats</p>
          {character.feats.map((name, i) => {
            const feat = FEATS.find(f => f.name === name) ?? FIGHTING_STYLES.find(s => s.name === name);
            return (
              <div key={`${name}:${i}`} className="sheet-feature">
                <div className="sheet-feature-name">{name}</div>
                {feat && <div className="sheet-feature-desc">{feat.description}</div>}
              </div>
            );
          })}
        </div>
      )}

      {invocations.length > 0 && (
        <div className="sheet-feature-group">
          <p className="sheet-feature-group-title">Eldritch Invocations</p>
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
        </div>
      )}
      {pactModal && <PactWeaponModal character={character} onClose={() => setPactModal(false)} />}

      {((SPECIES_FEATURES[character.species] ?? []).length > 0 || originFeat) && (
        <div className="sheet-feature-group">
          <p className="sheet-feature-group-title">
            {character.species} Traits
          </p>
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
        </div>
      )}

      {(bgFeat ||
        (BACKGROUND_SKILLS[character.background] ?? []).length > 0) && (
          <div className="sheet-feature-group">
            <p className="sheet-feature-group-title">
              {character.background} Background
            </p>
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
          </div>
        )}
    </>
  );
}
