import type { Item, Weapon } from "shared";
import { rankLabel, WEAPON_LEGEND, isMageStaff, legendTier, weaponLegend, weaponPropertyLabels } from "shared";
import ItemIcon from "../ItemIcon.tsx";
import { ItemPage, ItemPageName } from "./ItemPage.tsx";
import { LegendMeter, RuneCard, TIER_TITLE } from "./ItemLegend.tsx";

/** A weapon's own page, swapped in for the sheet (CharacterSheetOverlay): its stats, its Weapon Legend meter
 * (shared/rules/weaponLegend.ts), its rune slots (shared/types/runes.ts) and its name, which its owner can change. The
 * kind (baseWeapon) stays — a renamed Longsword is still a Longsword. Rune work is checked by the server (a Mystic's,
 * gold, no fight); refusals land in chat. */
export function WeaponDetail({ weapon, inventory, characterId, canEdit, onBack }: {
  weapon: Weapon;
  /** The pack it's in — the loose runes there, containers' included, are what can be set. */
  inventory: Item[];
  characterId: string;
  /** Renaming and rune work go to the server — only while the session's socket is live. */
  canEdit: boolean;
  /** Back to the character sheet. */
  onBack: () => void;
}) {
  const legend = weaponLegend(weapon);
  const tier = legendTier(legend);
  const rank = rankLabel(weapon);
  const properties = weaponPropertyLabels(weapon).map((p) => p.label);

  return (
    <ItemPage
      kind="Weapon"
      onBack={onBack}
      hero={
        <section className={`item-page-hero item-page-hero--tier-${tier}`}>
          <div className="item-page-crest">
            <ItemIcon className="item-page-icon" name={weapon.iconName ?? weapon.name} iconPath={weapon.iconPath} />
            {rank && <span className="item-page-tier">Rank {rank}</span>}
          </div>

          <ItemPageName item={weapon} characterId={characterId} canEdit={canEdit} />
          <p className="item-page-kind">
            {TIER_TITLE[tier]} {weapon.baseWeapon ?? "improvised weapon"}
          </p>

          <LegendMeter
            label="Weapon Legend"
            legend={legend}
            tier={tier}
            curve={WEAPON_LEGEND}
            hint={`Each kill with it +${WEAPON_LEGEND.kill}${isMageStaff(weapon) ? " (spell kills too, while it's in hand)" : ""} · each fight won while it's in hand +${WEAPON_LEGEND.win}`}
          />
        </section>
      }
    >
      <section className="item-page-card">
        <h3 className="item-page-card-title">Profile</h3>
        <dl className="item-page-stats">
          <div className="item-page-stat item-page-stat--lead">
            <dt>Damage</dt>
            <dd>
              {weapon.damage}
              {tier > 0 && <span className="item-page-bonus"> +{tier}</span>}
              <span className="item-page-dmg-type"> {weapon.damageType}</span>
            </dd>
          </div>
          <div className="item-page-stat item-page-stat--lead">
            <dt>To hit</dt>
            <dd>{tier > 0 ? `+${tier}` : "—"}</dd>
          </div>
          {weapon.mastery && (
            <div className="item-page-stat">
              <dt>Mastery</dt>
              <dd>{weapon.mastery}</dd>
            </div>
          )}
          {properties.length > 0 && (
            <div className="item-page-stat item-page-stat--wide">
              <dt>Properties</dt>
              <dd className="item-page-chips">
                {properties.map((p) => <span key={p} className="item-page-chip">{p}</span>)}
              </dd>
            </div>
          )}
        </dl>
        {weapon.description && <p className="item-page-desc">{weapon.description}</p>}
      </section>

      <RuneCard item={weapon} inventory={inventory} characterId={characterId} canEdit={canEdit} maxSlots={WEAPON_LEGEND.maxTier} />
    </ItemPage>
  );
}
