import type { Item, ItemDesign, RuneHolder, RuneRequest } from "shared";
import { RUNE_FEES, RUNE_REMOVE_DC, describePart, flattenInventory, runeDesignOf, runeItemOf, runeSlots, runeTagFor } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { dispatch } from "../events.ts";

/** What an item's legend tier makes it, read under its name. */
export const TIER_TITLE = ["Unproven", "Blooded", "Storied", "Legendary"] as const;

/** A Legend meter (Weapon or Armor Legend) with its +1/+2/+3 ticks. Both curves put their milestones at 25% / 60% / 100%,
 * which is where the ticks' CSS sits. */
export function LegendMeter({ label, legend, tier, curve, hint }: {
  label: string;
  legend: number;
  tier: number;
  curve: { max: number; maxTier: number; milestones: readonly number[] };
  hint: string;
}) {
  const nextAt = tier < curve.maxTier ? curve.milestones[tier + 1]! : null;
  return (
    <div className="item-page-legend">
      <div className="item-page-legend-head">
        <span className="item-page-label">Legend</span>
        <span className="item-page-legend-value">
          {legend}<span className="item-page-legend-max"> / {curve.max}</span>
        </span>
      </div>
      <div className="item-page-track">
        <meter className="item-page-meter" min={0} max={curve.max} value={legend} aria-label={label} />
        {Array.from({ length: curve.maxTier }, (_, n) => (
          <span key={n} className={`item-page-tick item-page-tick--${n + 1}${tier > n ? " item-page-tick--reached" : ""}`}>
            +{n + 1}
          </span>
        ))}
      </div>
      <p className="item-page-legend-next">{nextAt !== null ? `${nextAt - legend} more to +${tier + 1}` : "At its peak"}</p>
      <p className="item-page-hint">{hint}</p>
    </div>
  );
}

/** A rune's colour modifier on `cls`: the damage type of its first part that has one (a Fire Rune's fire), else plain. */
const tint = (cls: string, d: ItemDesign | undefined) => {
  const typed = d?.parts.find(p => "damageType" in p);
  return typed && "damageType" in typed ? `${cls} ${cls}--${typed.damageType.toLowerCase()}` : cls;
};
/** What a rune does, in a line: its parts in plain words. */
const says = (d: ItemDesign | undefined) => (d?.parts ?? []).map(p => describePart(p, d)).join(" ");

/** A weapon's or armor's rune sockets (shared/types/runes.ts), and the loose runes of its kind in the pack that can be
 * set. Rune work is checked by the server (a Mystic's, gold, no fight); refusals land in chat. */
export function RuneCard({ item, inventory, characterId, canEdit, maxSlots }: {
  item: RuneHolder;
  /** The pack it's in — the loose runes there, containers' included, are what can be set. */
  inventory: Item[];
  characterId: string;
  canEdit: boolean;
  /** Sockets drawn, sealed ones included: the curve's top tier. */
  maxSlots: number;
}) {
  const slots = runeSlots(item);
  const set = item.runes ?? [];
  const tag = runeTagFor(item);
  const loose = flattenInventory(inventory).filter((i) => !i.runeBroken && runeDesignOf(i)?.base.tag === tag);
  const rune = (req: RuneRequest) => dispatch("vtt:rune", { characterId, ...req });
  const noun = tag === "offensive" ? "Runes" : "Wards";

  return (
    <section className="item-page-card">
      <h3 className="item-page-card-title">
        {noun} <span className="item-page-card-count">{set.length} / {slots}</span>
      </h3>
      <div className="item-page-sockets">
        {Array.from({ length: maxSlots }, (_, n) => {
          const entry = set[n];
          if (n >= slots) {
            return (
              <div key={n} className="item-page-socket item-page-socket--locked">
                <span className="item-page-gem" aria-hidden />
                <span className="item-page-socket-name">Sealed</span>
                <span className="item-page-socket-sub">Opens at +{n + 1}</span>
              </div>
            );
          }
          if (!entry) {
            return (
              <div key={n} className="item-page-socket item-page-socket--empty">
                <span className="item-page-gem" aria-hidden />
                <span className="item-page-socket-name">Empty</span>
                <span className="item-page-socket-sub">Set one at a Mystic</span>
              </div>
            );
          }
          const r = runeItemOf(entry);
          return (
            <div key={n} className={tint("item-page-socket", r.design)}>
              <span className="item-page-gem" aria-hidden />
              <span className="item-page-socket-name">{r.name}</span>
              <span className="item-page-socket-sub">{says(r.design)}</span>
              {canEdit && (
                <div className="item-page-socket-actions">
                  <Button variant="ghost" size="sm" onClick={() => rune({ kind: "remove", itemId: item.id, index: n, safe: true })}>
                    Mystic removal · {RUNE_FEES.removal} gp
                  </Button>
                  <Button variant="ghost" size="sm" color="danger" onClick={() => rune({ kind: "remove", itemId: item.id, index: n, safe: false })}>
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
              <li key={r.id} className={tint("item-page-pack-rune", runeDesignOf(r))}>
                <span className="item-page-gem item-page-gem--small" aria-hidden />
                <span className="item-page-pack-name">
                  {r.name}{r.quantity > 1 && <span className="item-page-pack-qty"> ×{r.quantity}</span>}
                </span>
                {canEdit && slots > set.length && (
                  <Button variant="outline" size="sm" onClick={() => rune({ kind: "implant", itemId: item.id, runeItemId: r.id })}>
                    Set · {RUNE_FEES.implant} gp
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="item-page-hint">A Mystic sets {noun.toLowerCase()} and takes them out whole. Prying one out yourself can break it.</p>
    </section>
  );
}
