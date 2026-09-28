import { useEffect, useState } from "react";
import type { Character, CharacterStoryboard } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { API } from "./helpers.tsx";
import { hasVoice, narrate, stopNarration } from "../narration.ts";

interface Props {
  character: Character;
  onPlay: (storyboard: CharacterStoryboard) => void;
}

export function InfoTab({ character, onPlay }: Props) {
  const [storyboard, setStoryboard] = useState<CharacterStoryboard | null>(null);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}/storyboard`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: CharacterStoryboard | null) => setStoryboard(data))
      .catch(() => setStoryboard(null));
  }, [character.campaignId, character.id]);

  return (
    <div className="sheet-feature-group">
      <div className="sheet-info-header">
        <p className="sheet-feature-group-title">Backstory</p>
        <span className="sheet-info-actions">
          <ReadBackstoryButton backstory={character.backstory} />
          {storyboard && (
            <Button variant="outline" onClick={() => onPlay(storyboard)}>
              ▶ Play Backstory
            </Button>
          )}
        </span>
      </div>
      <p className="sheet-backstory-text">
        {character.backstory?.trim() || "No backstory recorded."}
      </p>
    </div>
  );
}

/** Reads the backstory aloud with the Backstory Read-Aloud voice; hidden when no audio workflow owns it. */
export function ReadBackstoryButton({ backstory }: { backstory: string | undefined }) {
  const [reading, setReading] = useState(false);
  // Closing the sheet mid-read shouldn't leave the backstory talking over the game.
  useEffect(() => () => stopNarration("backstoryVoice"), []);
  const text = backstory?.trim();
  if (!text || !hasVoice("backstoryVoice")) return null;

  async function toggle() {
    if (reading) { stopNarration("backstoryVoice"); return; }
    setReading(true);
    await narrate(text!, "backstoryVoice");
    setReading(false);
  }

  return (
    <Button variant="outline" onClick={() => void toggle()}>
      {reading ? "■ Stop Reading" : "🔊 Read Backstory"}
    </Button>
  );
}
