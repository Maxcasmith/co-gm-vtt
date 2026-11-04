import type { Item } from "shared";
import { FOCUS_LADDERS, ORB_SPELLS, WEAPON_LEGEND, isOrb, ladderKind, legendTier, orbLegend } from "shared";
import ItemIcon from "../ItemIcon.tsx";
import { ItemPage, ItemPageName } from "./ItemPage.tsx";

const STEPS = ["Base", "+1", "+2", "+3"] as const;

/** What each laddered focus does while held (shared rules/orbLegend.ts). */
const FOCUS_RULES = {
  orb: { kind: "Orb", role: "Utility", recharge: "once per day; refreshes at dawn. Cast outside combat, resolved with the GM", penalty: "−1 to spell attack rolls" },
  crystal: { kind: "Crystal", role: "Blasting", recharge: "once per Long Rest at its own level, no slot, no upcasting", penalty: "−1 to spell save DCs" },
  rod: { kind: "Rod", role: "Control", recharge: "once per Long Rest at its own level, no slot, no upcasting", penalty: "−1 to spell attack rolls" },
} as const;

/** An orb's, crystal's or rod's own page, swapped in for the sheet (CharacterSheetOverlay): its Legend and the spell each
 * step of it unlocks. */
export function FocusDetail({ focus, characterId, onBack }: { focus: Item; characterId: string; onBack: () => void }) {
  // Non-null: CharacterSheetOverlay opens this only for an orb or a laddered focus.
  const key = isOrb(focus) ? "orb" : ladderKind(focus)!;
  const rules = FOCUS_RULES[key];
  const spells: readonly string[] = key === "orb" ? ORB_SPELLS : FOCUS_LADDERS[key];
  const legend = orbLegend(focus);
  const tier = legendTier(legend);
  const nextAt = tier < WEAPON_LEGEND.maxTier ? WEAPON_LEGEND.milestones[tier + 1]! : null;

  return (
    <ItemPage
      kind={rules.kind}
      onBack={onBack}
      hero={
        <section className={`item-page-hero item-page-hero--tier-${tier}`}>
          <div className="item-page-crest">
            <ItemIcon className="item-page-icon" name={focus.iconName ?? focus.name} iconPath={focus.iconPath} />
          </div>
          {/* The server renames only weapons and cored wands. */}
          <ItemPageName item={focus} characterId={characterId} canEdit={false} />
          <p className="item-page-kind">{rules.role} focus</p>
          <div className="item-page-legend">
            <div className="item-page-legend-head">
              <span className="item-page-label">Legend</span>
              <span className="item-page-legend-value">
                {legend}<span className="item-page-legend-max"> / {WEAPON_LEGEND.max}</span>
              </span>
            </div>
            <p className="item-page-legend-next">{nextAt !== null ? `${nextAt - legend} more to ${STEPS[tier + 1]}` : "At its peak"}</p>
            <p className="item-page-hint">Each spell kill while it's in hand +{WEAPON_LEGEND.kill} · each fight won while it's in hand +{WEAPON_LEGEND.win}</p>
          </div>
        </section>
      }
    >
      <section className="item-page-card">
        <h3 className="item-page-card-title">Spells</h3>
        <ul className="item-page-list">
          {spells.map((name, n) => (
            <li key={name} className={n > tier ? "item-page-list-locked" : undefined}>
              {STEPS[n]}{n > 0 && ` (${WEAPON_LEGEND.milestones[n]} Legend)`}: {name}
              {n === 0 ? " — at will" : focus.focusSpent?.includes(name) ? " — spent" : ""}
            </li>
          ))}
        </ul>
        <p className="item-page-desc">Each spell past Base: {rules.recharge}.</p>
      </section>

      <section className="item-page-card">
        <h3 className="item-page-card-title">While held</h3>
        <p className="item-page-desc">{rules.penalty}. Holding several foci of one kind (or an orb with a rod) never adds up past −1.</p>
      </section>
    </ItemPage>
  );
}
