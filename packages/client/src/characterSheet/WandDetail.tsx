import type { Item } from "shared";
import {
  WAND_CORES, WAND_RESPECT, rankLabel, wandCoreDrain, wandCoreInitiativeLines, wandCorePerk, wandCoreSkillLines,
  wandCoreSpellBonus, wandDamageTypePool, wandDamageTypes, wandRespect, wandTierStep,
} from "shared";
import ItemIcon from "../ItemIcon.tsx";
import { ItemPage, ItemPageName } from "./ItemPage.tsx";

/** Where each respect tier starts (shared/types/wandCores.ts): above 0 it casts at -1, 50 is normal, then +1 every 50. */
const RESPECT_MARKS = [
  { at: 0, label: "−1" },
  { at: 50, label: "±0" },
  { at: 100, label: "+1" },
  { at: 150, label: "+2" },
  { at: 200, label: "+3" },
] as const;

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "±0");

/** A cored wand's own page, swapped in for the sheet (CharacterSheetOverlay): its core and school, what it gives at its
 * current tier, its temperament, and its exact respect. Every number comes from the
 * same rules a held wand uses (wandCores.ts), read as if this wand were in hand. Its owner can name it; its Rank
 * (rules/itemRank.ts) is never part of the name. */
export function WandDetail({ wand, characterId, canEdit, onBack }: {
  wand: Item & { wandCore: NonNullable<Item["wandCore"]> };
  characterId: string;
  /** Renaming goes to the server — only while the session's socket is live. */
  canEdit: boolean;
  onBack: () => void;
}) {
  const core = WAND_CORES[wand.wandCore];
  const respect = wandRespect(wand);
  const step = wandTierStep(respect);
  const rank = rankLabel(wand);
  const held = { inventory: [wand], equipment: { mainHand: wand.id } };
  const own = wandCoreSpellBonus(held, core.school);
  const other = wandCoreSpellBonus(held, core.school === "Evocation" ? "Abjuration" : "Evocation");
  // The respect its next tier starts at: 50 for normal from -1, then +1 every 50; none past +3 (or for a dead wand).
  const nextAt = step === null || step === 3 ? null : step < 0 ? 50 : (step + 2) * 50;
  const tierClass = step === null ? "dead" : step < 0 ? "low" : `tier-${step}`;

  const perks: { label: string; value: string }[] = [];
  const initiative = wandCoreInitiativeLines(held)[0]?.value ?? 0;
  if (initiative) perks.push({ label: "Initiative", value: signed(initiative) });
  const ac = wandCorePerk(held, core.school, "acBonus");
  if (ac) perks.push({ label: `AC from ${core.school}`, value: signed(ac) });
  const damage = wandCorePerk(held, core.school, "damageBonus");
  if (damage) perks.push({ label: `${core.school} damage`, value: `${signed(damage)} per roll` });
  const drain = wandCoreDrain(held, "necrotic");
  if (drain) perks.push({ label: "Necrotic drain", value: `${drain} HP per enemy` });
  const tempHp = wandCorePerk(held, core.school, "castTempHp");
  if (tempHp) perks.push({ label: `${core.school} cast`, value: `${tempHp} Temp HP` });
  const penalty = wandCorePerk(held, core.school, "targetPenalty");
  if (penalty) perks.push({ label: "Targets' rolls", value: signed(-penalty) });
  const skills = "skills" in core ? core.skills : [];
  const skill = skills[0] ? wandCoreSkillLines(held, skills[0])[0]?.value ?? 0 : 0;
  const pool = wandDamageTypePool(held);
  const shifts = new Set(wandDamageTypes(held));

  return (
    <ItemPage
      kind="Wand"
      onBack={onBack}
      hero={
        <section className={`item-page-hero item-page-hero--${tierClass}`}>
          <div className="item-page-crest">
            <ItemIcon className="item-page-icon" name={wand.iconName ?? wand.name} iconPath={wand.iconPath} />
            {rank && <span className="item-page-tier">{step === null ? rank : `Rank ${rank}`}</span>}
          </div>
          <ItemPageName item={wand} characterId={characterId} canEdit={canEdit} />
          <p className="item-page-kind">{core.name} core · {core.school}</p>
          <blockquote className="item-page-lore">{core.lore}</blockquote>

          <div className="item-page-legend">
            <div className="item-page-legend-head">
              <span className="item-page-label">Respect</span>
              <span className="item-page-legend-value">
                {respect}<span className="item-page-legend-max"> / {WAND_RESPECT.max}</span>
              </span>
            </div>
            <div className="item-page-track">
              <meter className="item-page-meter" min={WAND_RESPECT.min} max={WAND_RESPECT.max} value={respect} aria-label="Wand respect" />
              {RESPECT_MARKS.map((m) => (
                <span key={m.at} className={`item-page-tick item-page-tick--r${m.at}${(m.at ? respect >= m.at : respect > 0) ? " item-page-tick--reached" : ""}`}>
                  {m.label}
                </span>
              ))}
            </div>
            <p className="item-page-legend-next">
              {step === null ? `Dead. ${1 - respect} more and it casts again` : nextAt === null ? "At its peak" : `${nextAt - respect} more to ${signed(step + 1)}`}
            </p>
            <p className="item-page-hint">What you do moves it: act the way it likes and it warms to you; scorn it and it cools.</p>
          </div>
        </section>
      }
    >
      <section className="item-page-card">
        <h3 className="item-page-card-title">While held</h3>
        {step === null ? (
          <p className="item-page-desc">It refuses you. No spell casts through it, cantrips and reactions included, until it respects you again — or you put it away.</p>
        ) : (
          <dl className="item-page-stats">
            <div className="item-page-stat item-page-stat--lead">
              <dt>{core.school} spells</dt>
              <dd>{signed(own)}<span className="item-page-dmg-type"> attack &amp; save DC</span></dd>
            </div>
            <div className="item-page-stat item-page-stat--lead">
              <dt>Every other school</dt>
              <dd>{signed(other)}<span className="item-page-dmg-type"> attack &amp; save DC</span></dd>
            </div>
            {perks.map((p) => (
              <div key={p.label} className="item-page-stat">
                <dt>{p.label}</dt>
                <dd>{p.value}</dd>
              </div>
            ))}
            {skills.length > 0 && (
              <div className="item-page-stat item-page-stat--wide">
                <dt>Skill checks {skill ? signed(skill) : "(none at this tier)"}</dt>
                <dd className="item-page-chips">
                  {skills.map((s) => <span key={s} className="item-page-chip">{s}</span>)}
                </dd>
              </div>
            )}
            {pool.length > 0 && (
              <div className="item-page-stat item-page-stat--wide">
                <dt>Shift a spell's damage to</dt>
                <dd className="item-page-chips">
                  {pool.map((t) => (
                    <span key={t} className={`item-page-chip item-page-chip--dmg item-page-chip--${t.toLowerCase()}${shifts.has(t) ? "" : " item-page-chip--locked"}`}>{t}</span>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        )}
      </section>

      <section className="item-page-card">
        <h3 className="item-page-card-title">Temperament</h3>
        <div className="item-page-temper">
          <div className="item-page-temper-side item-page-temper-side--likes">
            <span className="item-page-label">Respects</span>
            <ul>
              {core.likes.split(", ").map((trait) => <li key={trait}>{trait}</li>)}
            </ul>
          </div>
          <div className="item-page-temper-side item-page-temper-side--dislikes">
            <span className="item-page-label">Scorns</span>
            <ul>
              {core.dislikes.split(", ").map((trait) => <li key={trait}>{trait}</li>)}
            </ul>
          </div>
        </div>
      </section>
    </ItemPage>
  );
}
