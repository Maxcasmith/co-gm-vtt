import type { ReactNode } from "react";
import type { DamageTypeChoice } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { DamageTypeIcon } from "./DamageTypeIcon.tsx";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";

/**
 * One pick tile: an icon over its name, in the colour of `name` (the `damage-tile--<name>` class), outlined when picked and
 * greyed out when locked. Every tile picker uses it — the damage-type pick below, Self-Restoration's conditions (ReactionPrompt),
 * a spell's cast-time entry picks (Guidance's skill, Command's word — SpellOptions).
 */
export function PickTile({ name, label = name, icon, picked, locked = false, lockedTitle = "", onPick }: { name: string; /** Shown text when it differs from name (an ability's full name). */ label?: string; icon?: ReactNode; picked: boolean; locked?: boolean; lockedTitle?: string; onPick: () => void }) {
  return (
    <Tooltip as={Button} text={locked ? lockedTitle : label}
      variant="ghost"
      className={`damage-tile damage-tile--${name.toLowerCase()}${picked ? " damage-tile--picked" : ""}${locked ? " damage-tile--locked" : ""}`}
      disabled={locked}
      onClick={onPick}
    >
      {icon}
      <span className="damage-tile-label">{label}</span>
    </Tooltip>
  );
}

// The cast-time damage-type pick (shared damageTypeChoice): the spell's own type on top, preselected, then every other
// type in a two-column grid — a spell's own options (Chromatic Orb) and a Mimic wand's, the locked ones greyed out.
function DamageTypeTile({ type, picked, locked, onPick }: { type: string; picked: boolean; locked: boolean; onPick: () => void }) {
  return <PickTile name={type} icon={<DamageTypeIcon className="damage-tile-icon" type={type} />} picked={picked} locked={locked} lockedTitle={`${type} — not unlocked yet`} onPick={onPick} />;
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
