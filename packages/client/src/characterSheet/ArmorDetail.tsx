import type { Armor, Item } from "shared";
import { ARMOR_LEGEND, armorLegend, armorLegendTier, armorRequirements, rankLabel, shieldSpec } from "shared";
import ItemIcon from "../ItemIcon.tsx";
import { ItemPage, ItemPageName } from "./ItemPage.tsx";
import { LegendMeter, RuneCard, TIER_TITLE } from "./ItemLegend.tsx";

const ARMOR_KIND = { light: "Light armor", medium: "Medium armor", heavy: "Heavy armor", none: "Armor" } as const;
const SHIELD_TIER = { light: "Light", medium: "Medium", heavy: "Heavy" } as const;
const DEX_RULE = { light: "Full Dex modifier", medium: "Dex modifier, max +2", heavy: "No Dex modifier", none: "Full Dex modifier" } as const;

/** Body armor's or a shield's own page, swapped in for the sheet (CharacterSheetOverlay) — WeaponDetail's twin: its AC,
 * its Armor Legend meter (shared/rules/armorLegend.ts), its ward slots (shared/types/runes.ts) and its name, which its
 * owner can change. */
export function ArmorDetail({ armor, inventory, characterId, canEdit, onBack }: {
  armor: Armor;
  /** The pack it's in — the loose wards there, containers' included, are what can be set. */
  inventory: Item[];
  characterId: string;
  /** Renaming and ward work go to the server — only while the session's socket is live. */
  canEdit: boolean;
  /** Back to the character sheet. */
  onBack: () => void;
}) {
  const legend = armorLegend(armor);
  const tier = armorLegendTier(legend);
  const rank = rankLabel(armor);
  const spec = armor.isShield ? shieldSpec(armor) : undefined;
  const kind = spec ? `${SHIELD_TIER[spec.tier]} shield` : ARMOR_KIND[armor.armorType];
  const { strength, stealthDisadvantage } = armorRequirements(armor);

  return (
    <ItemPage
      kind={armor.isShield ? "Shield" : "Armor"}
      onBack={onBack}
      hero={
        <section className={`item-page-hero item-page-hero--tier-${tier}`}>
          <div className="item-page-crest">
            <ItemIcon className="item-page-icon" name={armor.iconName ?? armor.name} iconPath={armor.iconPath} />
            {rank && <span className="item-page-tier">Rank {rank}</span>}
          </div>

          <ItemPageName item={armor} characterId={characterId} canEdit={canEdit} />
          <p className="item-page-kind">{TIER_TITLE[tier]} {kind.toLowerCase()}</p>

          <LegendMeter
            label="Armor Legend"
            legend={legend}
            tier={tier}
            curve={ARMOR_LEGEND}
            hint={`Each attack that hits you while it's worn +${ARMOR_LEGEND.hit} · each fight won while it's worn +${ARMOR_LEGEND.win}`}
          />
        </section>
      }
    >
      <section className="item-page-card">
        <h3 className="item-page-card-title">Profile</h3>
        <dl className="item-page-stats">
          <div className="item-page-stat item-page-stat--lead">
            <dt>{armor.isShield ? "AC bonus" : "Base AC"}</dt>
            <dd>
              {armor.isShield ? `+${armor.acBonus}` : armor.acBonus}
              {tier > 0 && <span className="item-page-bonus"> +{tier}</span>}
            </dd>
          </div>
          {!armor.isShield && (
            <div className="item-page-stat item-page-stat--lead">
              <dt>Dex</dt>
              <dd>{DEX_RULE[armor.armorType]}</dd>
            </div>
          )}
          {spec && (
            <div className="item-page-stat">
              <dt>Abilities</dt>
              <dd>{[...spec.abilities, ...(armor.strapped && spec.tier !== "heavy" ? ["Free Handed"] : [])].join(", ")}</dd>
            </div>
          )}
          {strength && (
            <div className="item-page-stat">
              <dt>Strength</dt>
              <dd>{strength} (Speed −10 ft below it)</dd>
            </div>
          )}
          {stealthDisadvantage && (
            <div className="item-page-stat">
              <dt>Stealth</dt>
              <dd>Disadvantage</dd>
            </div>
          )}
        </dl>
        {armor.description && <p className="item-page-desc">{armor.description}</p>}
      </section>

      <RuneCard item={armor} inventory={inventory} characterId={characterId} canEdit={canEdit} maxSlots={ARMOR_LEGEND.maxTier} />
    </ItemPage>
  );
}
