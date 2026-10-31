import type { DamageTypeChoice } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { DamageTypeIcon } from "./DamageTypeIcon.tsx";

// The cast-time damage-type pick (shared damageTypeChoice): the spell's own type on top, preselected, then every other
// type in a two-column grid — a spell's own options (Chromatic Orb) and a Mimic wand's, the locked ones greyed out.
function DamageTypeTile({ type, picked, locked, onPick }: { type: string; picked: boolean; locked: boolean; onPick: () => void }) {
  return (
    <Button
      variant="ghost"
      className={`damage-tile damage-tile--${type.toLowerCase()}${picked ? " damage-tile--picked" : ""}${locked ? " damage-tile--locked" : ""}`}
      disabled={locked}
      title={locked ? `${type} — not unlocked yet` : type}
      onClick={onPick}
    >
      <DamageTypeIcon className="damage-tile-icon" type={type} />
      <span className="damage-tile-label">{type}</span>
    </Button>
  );
}

export function DamageTypeTiles({ choice, value, onChange }: { choice: DamageTypeChoice; value: string | undefined; onChange: (type: string) => void }) {
  const picked = value ?? choice.defaultType;
  return (
    <div className="damage-tiles">
      <DamageTypeTile type={choice.defaultType} picked={picked === choice.defaultType} locked={false} onPick={() => onChange(choice.defaultType)} />
      <div className="damage-tiles-grid">
        {choice.grid.map((type) => (
          <DamageTypeTile key={type} type={type} picked={picked === type} locked={!choice.unlocked.includes(type)} onPick={() => onChange(type)} />
        ))}
      </div>
    </div>
  );
}
