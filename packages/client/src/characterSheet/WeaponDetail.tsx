import { useState } from "react";
import { createPortal } from "react-dom";
import type { Item, RuneRequest, Weapon } from "shared";
import { ITEM_NAME_MAX, RUNES, RUNE_FEES, RUNE_REMOVE_DC, WEAPON_LEGEND, isMageStaff, legendTier, runeSlots, weaponLegend, weaponPropertyLabels } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { dispatch } from "../events.ts";

/** A weapon's own page, over the sheet: its stats, its Weapon Legend meter (shared/rules/weaponLegend.ts), its rune
 * slots (shared/types/runes.ts) and its name, which its owner can change. The kind (baseWeapon) stays — a renamed
 * Longsword is still a Longsword. Rune work is checked by the server (a Mystic's, gold, no fight); refusals land in chat. */
export function WeaponDetail({ weapon, inventory, characterId, canEdit, onClose }: {
  weapon: Weapon;
  /** The pack it's in — the loose runes there are what can be set. */
  inventory: Item[];
  characterId: string;
  /** Renaming and rune work go to the server — only while the session's socket is live. */
  canEdit: boolean;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(weapon.name);
  const legend = weaponLegend(weapon);
  const tier = legendTier(legend);
  const nextAt = tier < WEAPON_LEGEND.maxTier ? (tier + 1) * WEAPON_LEGEND.perTier : null;
  const properties = weaponPropertyLabels(weapon).map((p) => p.label);
  const slots = runeSlots(weapon);
  const set = weapon.runes ?? [];
  const loose = inventory.filter((i) => i.rune && !i.runeBroken);
  const rune = (req: RuneRequest) => dispatch("vtt:rune", { characterId, ...req });

  function save() {
    const clean = name.replace(/\s+/g, " ").trim();
    if (clean && clean !== weapon.name) dispatch("vtt:item:rename", { characterId, itemId: weapon.id, name: clean });
    setName(clean || weapon.name);
    setEditing(false);
  }

  return createPortal(
    <div className="modal-overlay modal-overlay--above-sheet" onClick={onClose}>
      <dialog className="modal campaign-modal" open onClick={(e) => e.stopPropagation()}>
        <div className="modal-header modal-header--row">
          {editing ? (
            <form className="weapon-detail-rename" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <input className="modal-input" type="text" maxLength={ITEM_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} aria-label="Weapon name" autoFocus />
              <Button type="submit" disabled={!name.trim()}>Save</Button>
              <Button variant="ghost" onClick={() => { setName(weapon.name); setEditing(false); }}>Cancel</Button>
            </form>
          ) : (
            <h2 className="modal-title weapon-detail-title">
              {weapon.name}
              {tier > 0 && <span className="spells-tag">+{tier}</span>}
              {canEdit && (
                <Button variant="ghost" className="weapon-detail-edit" aria-label="Rename weapon" onClick={() => setEditing(true)}>✎</Button>
              )}
            </h2>
          )}
          <Button variant="ghost" aria-label="Close" onClick={onClose}>×</Button>
        </div>
        <div className="modal-form">
          <dl className="weapon-detail-stats">
            <dt>Kind</dt>
            <dd>{weapon.baseWeapon ?? "Improvised"}</dd>
            <dt>Damage</dt>
            <dd>{weapon.damage} {weapon.damageType}{tier > 0 ? ` +${tier}` : ""}</dd>
            {properties.length > 0 && (
              <>
                <dt>Properties</dt>
                <dd>{properties.join(", ")}</dd>
              </>
            )}
            {weapon.mastery && (
              <>
                <dt>Mastery</dt>
                <dd>{weapon.mastery}</dd>
              </>
            )}
          </dl>
          {weapon.description && <p className="sheet-spell-detail-text">{weapon.description}</p>}
          <span className="modal-label">Legend</span>
          <meter className="weapon-legend-meter" min={0} max={WEAPON_LEGEND.max} value={legend} />
          <p className="sheet-spell-detail-text">
            {legend} / {WEAPON_LEGEND.max}
            {nextAt !== null ? ` · ${nextAt - legend} more to +${tier + 1}` : " · at its peak"}
          </p>
          <span className="modal-label">Runes ({set.length} / {slots})</span>
          {slots === 0 && <p className="sheet-empty-hint">Its first rune slot opens at +1.</p>}
          {Array.from({ length: slots }, (_, n) => {
            const key = set[n];
            return key ? (
              <div key={n} className="weapon-rune-row">
                <span>{RUNES[key].name} · +{RUNES[key].damage} {RUNES[key].damageType.toLowerCase()}</span>
                {canEdit && (
                  <>
                    <Button variant="ghost" onClick={() => rune({ kind: "remove", weaponId: weapon.id, index: n, safe: true })}>Mystic removal ({RUNE_FEES.removal} gp)</Button>
                    <Button variant="ghost" onClick={() => rune({ kind: "remove", weaponId: weapon.id, index: n, safe: false })}>Pry out (Arcana DC {RUNE_REMOVE_DC})</Button>
                  </>
                )}
              </div>
            ) : (
              <div key={n} className="weapon-rune-row">
                <span className="sheet-empty-hint">Empty slot</span>
                {canEdit && loose.map((r) => (
                  <Button key={r.id} variant="ghost" onClick={() => rune({ kind: "implant", weaponId: weapon.id, runeItemId: r.id })}>
                    Set {r.name} ({RUNE_FEES.implant} gp)
                  </Button>
                ))}
              </div>
            );
          })}
          {slots > set.length && <p className="sheet-empty-hint">A Mystic sets runes and takes them out whole. Prying one out yourself can break it.</p>}
          <p className="sheet-empty-hint">
            Your kills with it +{WEAPON_LEGEND.kill}
            {isMageStaff(weapon) ? " (spell kills too, while it's in hand)" : ""} · fights won while it's in hand +{WEAPON_LEGEND.win}
          </p>
        </div>
      </dialog>
    </div>,
    document.body,
  );
}
