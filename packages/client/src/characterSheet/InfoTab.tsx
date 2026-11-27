import { useEffect, useState } from "react";
import type { Character, CharacterStoryboard } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { API } from "./helpers.tsx";
import { hasVoice, narrate, stopNarration } from "../narration.ts";

interface Props {
  character: Character;
  onPlay: (storyboard: CharacterStoryboard) => void;
  /** Off for dungeon crawls — backstory is a campaign thing, same as character creation. */
  showBackstory: boolean;
}

export function InfoTab({ character, onPlay, showBackstory }: Props) {
  const [storyboard, setStoryboard] = useState<CharacterStoryboard | null>(null);

  useEffect(() => {
    if (!showBackstory) return;
    fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}/storyboard`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: CharacterStoryboard | null) => setStoryboard(data))
      .catch(() => setStoryboard(null));
  }, [character.campaignId, character.id, showBackstory]);

  return (
    <>
      <div className="sheet-feature-group">
        <p className="sheet-feature-group-title">Gender</p>
        <p className="sheet-backstory-text">{character.gender ?? "Not recorded."}</p>
      </div>
      <div className="sheet-feature-group">
        <p className="sheet-feature-group-title">Appearance</p>
        <p className="sheet-backstory-text">
          {character.appearance?.trim() || "No appearance recorded."}
        </p>
      </div>
      {showBackstory && (
        <div className="sheet-feature-group">
          <div className="sheet-info-header">
            <p className="sheet-feature-group-title">Backstory</p>
            <span className="sheet-info-actions">
              <ReadBackstoryButton backstory={character.backstory} voice={character.voice} />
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
      )}
    </>
  );
}

/** Reads the backstory aloud with the Backstory Read-Aloud voice — in the character's own voice (picked in character
 * creation) when they have one; hidden when no audio workflow owns it. */
export function ReadBackstoryButton({ backstory, voice }: { backstory: string | undefined; voice?: string | undefined }) {
  const [reading, setReading] = useState(false);
  // Closing the sheet mid-read shouldn't leave the backstory talking over the game.
  useEffect(() => () => stopNarration("backstoryVoice"), []);
  const text = backstory?.trim();
  if (!text || !hasVoice("backstoryVoice")) return null;

  async function toggle() {
    if (reading) { stopNarration("backstoryVoice"); return; }
    setReading(true);
    await narrate(text!, "backstoryVoice", undefined, voice);
    setReading(false);
  }

  return (
    <Button variant="outline" onClick={() => void toggle()}>
      {reading ? "■ Stop Reading" : "🔊 Read Backstory"}
    </Button>
  );
}
