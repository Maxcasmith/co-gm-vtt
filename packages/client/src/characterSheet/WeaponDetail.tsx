import type { Item, RuneRequest, Weapon } from "shared";
import { rankLabel, RUNES, flattenInventory, RUNE_FEES, RUNE_REMOVE_DC, WEAPON_LEGEND, isMageStaff, legendTier, runeSlots, weaponLegend, weaponPropertyLabels } from "shared";
import { Button } from "../components/Button/Button.tsx";
import ItemIcon from "../ItemIcon.tsx";
import { ItemPage, ItemPageName } from "./ItemPage.tsx";
import { dispatch } from "../events.ts";

/** What a weapon's tier makes it, read under its name. */
const TIER_TITLE = ["Unproven", "Blooded", "Storied", "Legendary"] as const;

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
  const nextAt = tier < WEAPON_LEGEND.maxTier ? WEAPON_LEGEND.milestones[tier + 1]! : null;
  const properties = weaponPropertyLabels(weapon).map((p) => p.label);
  const slots = runeSlots(weapon);
  const set = weapon.runes ?? [];
  const loose = flattenInventory(inventory).filter((i) => i.rune && !i.runeBroken);
  const rune = (req: RuneRequest) => dispatch("vtt:rune", { characterId, ...req });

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

          <div className="item-page-legend">
            <div className="item-page-legend-head">
              <span className="item-page-label">Legend</span>
              <span className="item-page-legend-value">
                {legend}<span className="item-page-legend-max"> / {WEAPON_LEGEND.max}</span>
              </span>
            </div>
            <div className="item-page-track">
              <meter className="item-page-meter" min={0} max={WEAPON_LEGEND.max} value={legend} aria-label="Weapon Legend" />
              {Array.from({ length: WEAPON_LEGEND.maxTier }, (_, n) => (
                <span key={n} style={{ left: `${WEAPON_LEGEND.milestones[n + 1]! / WEAPON_LEGEND.max * 100}%` }} className={`item-page-tick item-page-tick--${n + 1}${tier > n ? " item-page-tick--reached" : ""}`}>
                  +{n + 1}
                </span>
              ))}
            </div>
            <p className="item-page-legend-next">
              {nextAt !== null ? `${nextAt - legend} more to +${tier + 1}` : "At its peak"}
            </p>
            <p className="item-page-hint">
              Each kill with it +{WEAPON_LEGEND.kill}
              {isMageStaff(weapon) ? " (spell kills too, while it's in hand)" : ""} · each fight won while it's in hand +{WEAPON_LEGEND.win}
            </p>
          </div>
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

      <section className="item-page-card">
        <h3 className="item-page-card-title">
          Runes <span className="item-page-card-count">{set.length} / {slots}</span>
        </h3>
        <div className="item-page-sockets">
          {Array.from({ length: WEAPON_LEGEND.maxTier }, (_, n) => {
            const key = set[n];
            if (n >= slots) {
              return (
                <div key={n} className="item-page-socket item-page-socket--locked">
                  <span className="item-page-gem" aria-hidden />
                  <span className="item-page-socket-name">Sealed</span>
                  <span className="item-page-socket-sub">Opens at +{n + 1}</span>
                </div>
              );
            }
            if (!key) {
              return (
                <div key={n} className="item-page-socket item-page-socket--empty">
                  <span className="item-page-gem" aria-hidden />
                  <span className="item-page-socket-name">Empty</span>
                  <span className="item-page-socket-sub">Set one at a Mystic</span>
                </div>
              );
            }
            const r = RUNES[key];
            return (
              <div key={n} className={`item-page-socket item-page-socket--${key}`}>
                <span className="item-page-gem" aria-hidden />
                <span className="item-page-socket-name">{r.name}</span>
                <span className="item-page-socket-sub">+{r.damage} {r.damageType.toLowerCase()}</span>
                {canEdit && (
                  <div className="item-page-socket-actions">
                    <Button variant="ghost" size="sm" onClick={() => rune({ kind: "remove", weaponId: weapon.id, index: n, safe: true })}>
                      Mystic removal · {RUNE_FEES.removal} gp
                    </Button>
                    <Button variant="ghost" size="sm" color="danger" onClick={() => rune({ kind: "remove", weaponId: weapon.id, index: n, safe: false })}>
                      Pry out · Arcana DC {RUNE_REMOVE_DC}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {loose.length > 0 && (
          <>
            <h4 className="item-page-label item-page-pack-title">In your pack</h4>
            <ul className="item-page-pack">
              {loose.map((r) => (
                <li key={r.id} className={`item-page-pack-rune item-page-pack-rune--${r.rune}`}>
                  <span className="item-page-gem item-page-gem--small" aria-hidden />
                  <span className="item-page-pack-name">
                    {r.name}{r.quantity > 1 && <span className="item-page-pack-qty"> ×{r.quantity}</span>}
                  </span>
                  {canEdit && slots > set.length && (
                    <Button variant="outline" size="sm" onClick={() => rune({ kind: "implant", weaponId: weapon.id, runeItemId: r.id })}>
                      Set · {RUNE_FEES.implant} gp
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="item-page-hint">A Mystic sets runes and takes them out whole. Prying one out yourself can break it.</p>
      </section>
    </ItemPage>
  );
}
