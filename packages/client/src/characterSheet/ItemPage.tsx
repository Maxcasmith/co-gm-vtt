import { useState, type ReactNode } from "react";
import type { Item } from "shared";
import { ITEM_NAME_MAX } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { dispatch } from "../events.ts";

/** The frame an item's own page (WeaponDetail, WandDetail) is swapped in for the sheet with: the sheet's scrim, a header
 * with the way back, and a two-column body — the item's hero on the left, `children` (its cards) on the right. */
export function ItemPage({ kind, hero, onBack, children }: {
  /** What the header's crumb calls it: "Weapon", "Wand". */
  kind: string;
  hero: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="sheet-scrim">
      <div className="sheet-panel item-page">
        <div className="sheet-topbar item-page-topbar">
          <Button variant="outline" color="secondary" className="item-page-back" onClick={onBack} leftIcon={<span aria-hidden>‹</span>}>
            Character sheet
          </Button>
          <span className="item-page-crumb">Inventory · {kind}</span>
        </div>
        <div className="item-page-body">
          {hero}
          <div className="item-page-side">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** The item page's title: its name, with a ✎ that turns it into a rename box for its owner. The server takes renames of
 * weapons and cored wands (character:item:rename). */
export function ItemPageName({ item, characterId, canEdit }: {
  item: Item;
  characterId: string;
  /** Renames go to the server — only while the session's socket is live. */
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);

  function save() {
    const clean = name.replace(/\s+/g, " ").trim();
    if (clean && clean !== item.name) dispatch("vtt:item:rename", { characterId, itemId: item.id, name: clean });
    setName(clean || item.name);
    setEditing(false);
  }

  function cancel() {
    setName(item.name);
    setEditing(false);
  }

  if (!editing) {
    return (
      <h2 className="item-page-name">
        {item.name}
        {canEdit && (
          <Button variant="ghost" className="item-page-edit" aria-label="Rename" onClick={() => { setName(item.name); setEditing(true); }}>✎</Button>
        )}
      </h2>
    );
  }
  return (
    <form className="item-page-rename" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <input
        className="item-page-rename-input"
        type="text"
        maxLength={ITEM_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
        // Escape cancels the rename here instead of leaving the page (the sheet listens on window).
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}
        aria-label="Name"
        autoFocus
      />
      <div className="item-page-rename-actions">
        <Button type="submit" size="sm" disabled={!name.trim()}>Save</Button>
        <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
      </div>
    </form>
  );
}
