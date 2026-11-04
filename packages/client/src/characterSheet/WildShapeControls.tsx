import { useState } from "react";
import type { Character } from "shared";
import { knownWildShapeForms, resourceCurrent } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { dispatch } from "../events.ts";

/** Druid Wild Shape out of a fight (scouting, travel): pick a known form, or leave it. In a fight the HUD's Bonus Action does this. */
export function WildShapeControls({ character }: { character: Character }) {
  const forms = knownWildShapeForms(character);
  const [form, setForm] = useState(forms[0]?.name ?? "");
  const usesLeft = resourceCurrent(character, "wildShape");
  if (character.wildShape) {
    return (
      <Button variant="ghost" className="sheet-spell-cast-btn" onClick={() => dispatch("vtt:character:wildShape", { characterId: character.id, form: null })}>
        Leave {character.wildShape.form} shape
      </Button>
    );
  }
  if (!forms.length) return null;
  return (
    <div className="sheet-feature-desc">
      <select className="settings-select" value={form} onChange={e => setForm(e.target.value)}>
        {forms.map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
      </select>
      <Button
        variant="ghost"
        className={`sheet-spell-cast-btn${usesLeft <= 0 ? " sheet-spell-cast-btn--disabled" : ""}`}
        disabled={usesLeft <= 0}
        onClick={() => dispatch("vtt:character:wildShape", { characterId: character.id, form })}
      >
        Wild Shape
      </Button>
    </div>
  );
}
