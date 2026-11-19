import type { Character } from "shared";
import { LanguagesRow } from "./LanguagesRow.tsx";
import { characterSenses, characterDamageResistances } from "shared";
import { dispatch } from "../events.ts";
import { PipCounter } from "../components/PipCounter/PipCounter.tsx";
import { STAT_NAMES } from "../character-creation/srd.ts";
import { mod } from "./helpers.tsx";
import { armorTrainingLabel, weaponTrainingLabel, SENSE_LABEL, STAT_KEYS, passiveScore, saveLines, signed, skillLines, toolList } from "./sheetNumbers.ts";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";

export function AbilitiesTab({ character }: { character: Character }) {
  const deathSuccesses = character.deathSaves?.successes ?? 0;
  const deathFailures = character.deathSaves?.failures ?? 0;
  const tools = toolList(character);
  const skills = skillLines(character);

  return (
    <>
      <div className="sheet-stats">
        {STAT_KEYS.map((key, i) => (
          <Tooltip as="div" text={`Roll ${STAT_NAMES[i]} check`}
            key={key}
            className="stat-card stat-card--clickable"
            onClick={() =>
              dispatch("vtt:roll:check", {
                characterId: character.id,
                campaignId: character.campaignId,
                stat: key,
              })
            }
          >
            <div className="stat-card-name">{STAT_NAMES[i]}</div>
            <div className="stat-card-score">{character.stats[key]}</div>
            <div className="stat-card-mod">{mod(character.stats[key])}</div>
          </Tooltip>
        ))}
      </div>

      <div className="sheet-body">
        <div>
          <p className="sheet-section-title">Saving Throws</p>
          {saveLines(character).map(({ key, name: statName, proficient, bonus }) => {
            return (
              <Tooltip as="div" text={`Roll ${statName} saving throw`}
                key={key}
                className="sheet-save-row sheet-save-row--clickable"
                onClick={() =>
                  dispatch("vtt:roll:save", {
                    characterId: character.id,
                    campaignId: character.campaignId,
                    stat: key,
                  })
                }
              >
                <span
                  className={`sheet-save-dot${proficient ? " sheet-save-dot--filled" : ""}`}
                />
                <span className="sheet-save-label">{statName}</span>
                <span className="sheet-save-val">
                  {signed(bonus)}
                </span>
              </Tooltip>
            );
          })}

          <p className="sheet-section-title sheet-section-title--spaced">
            Death Saves
          </p>
          {character.deathSaves?.stable ? (
            <div className="sheet-death-saves sheet-death-saves--stable">Stable</div>
          ) : (
            <div className="sheet-death-saves">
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
          )}

          <p className="sheet-section-title sheet-section-title--spaced">
            Proficiencies &amp; Training
          </p>
          <div className="sheet-proficiency-block">
            <div className="sheet-proficiency-row">
              <span className="sheet-proficiency-label">Weapons</span>
              <span className="sheet-proficiency-value">
                {weaponTrainingLabel(character)}
              </span>
            </div>
            <div className="sheet-proficiency-row">
              <span className="sheet-proficiency-label">Armor</span>
              <span className="sheet-proficiency-value">
                {armorTrainingLabel(character)}
              </span>
            </div>
            <div className="sheet-proficiency-row">
              <span className="sheet-proficiency-label">Tools</span>
              <span className="sheet-proficiency-value">
                {tools.join(", ") || "None"}
              </span>
            </div>
            <LanguagesRow character={character} />
            <div className="sheet-proficiency-row">
              <span className="sheet-proficiency-label">Senses</span>
              <span className="sheet-proficiency-value sheet-proficiency-value--list">
                {[
                  ...characterSenses(character).map(
                    (s) => `${SENSE_LABEL[s.kind]} ${s.rangeFt}ft`,
                  ),
                  // 2024 PHB: a passive score is 10 + the skill's own check bonus.
                  `Passive Perception ${passiveScore(skills, "Perception")}`,
                  `Passive Insight ${passiveScore(skills, "Insight")}`,
                ].map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </span>
            </div>
            <div className="sheet-proficiency-row">
              <span className="sheet-proficiency-label">Damage Resistances</span>
              <span className="sheet-proficiency-value">
                {characterDamageResistances(character).join(", ") || "None"}
              </span>
            </div>
          </div>
        </div>

        <div>
          <p className="sheet-section-title">Ability Checks</p>
          {skills.map((skill) => {
            const { statKey, proficient, expert, bonus } = skill;
            return (
              <Tooltip as="div" text={`Roll ${skill.name} check${expert ? " (Expertise)" : ""}`}
                key={skill.name}
                className="sheet-save-row sheet-save-row--clickable"
                onClick={() =>
                  dispatch("vtt:roll:check", {
                    characterId: character.id,
                    campaignId: character.campaignId,
                    stat: statKey,
                    skill: skill.name,
                  })
                }
              >
                <span
                  className={`sheet-save-dot${expert ? " sheet-save-dot--expert" : proficient ? " sheet-save-dot--filled" : ""}`}
                />
                <span className="sheet-save-label">{skill.name}</span>
                <span className="sheet-save-val sheet-save-stat">
                  {skill.stat}
                </span>
                <span className="sheet-save-val">
                  {signed(bonus)}
                </span>
              </Tooltip>
            );
          })}
        </div>
      </div>
    </>
  );
}
