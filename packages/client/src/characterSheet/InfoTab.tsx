import { useEffect, useMemo, useState } from "react";
import type { Character, CharacterStoryboard } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { API } from "./helpers.tsx";
import { hasVoice, narrate, stopNarration } from "../narration.ts";
import { readLogin } from "../login.ts";
import BoardBuilder from "../storyboard/BoardBuilder.tsx";
import { boardCall } from "../storyboard/boardApi.ts";
import StoryboardMusicField from "../StoryboardMusicField.tsx";

interface Props {
  character: Character;
  onPlay: (storyboard: CharacterStoryboard) => void;
  /** Off for dungeon crawls — backstory is a campaign thing, same as character creation. */
  showBackstory: boolean;
}

export function InfoTab({ character, onPlay, showBackstory }: Props) {
  const [storyboard, setStoryboard] = useState<CharacterStoryboard | null>(null);
  const [editing, setEditing] = useState(false);
  const [music, setMusic] = useState(character.storyboardMusic ?? null);
  // The storyboard builder (docs/CO-GM.md, chunk 5b): the hero's own player — the one logged in as them — edits it.
  const token = useMemo(() => { const login = readLogin(character.campaignId); return login?.characterId === character.id ? login.token : null; }, [character.campaignId, character.id]);
  const call = useMemo(() => (token ? boardCall(character.campaignId, character.id, { token }) : null), [character.campaignId, character.id, token]);

  useEffect(() => {
    if (editing) return; // read again once the builder closes: it may have saved
    if (!showBackstory) return;
    fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}/storyboard`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: CharacterStoryboard | null) => setStoryboard(data))
      .catch(() => setStoryboard(null));
  }, [character.campaignId, character.id, showBackstory, editing]);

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
              <ReadBackstoryButton backstory={character.backstory} />
              {storyboard && (
                <Button variant="outline" onClick={() => onPlay(storyboard)}>
                  ▶ Play Backstory
                </Button>
              )}
              {call && (
                <Button variant="outline" onClick={() => setEditing(true)}>
                  Edit Storyboard
                </Button>
              )}
            </span>
          </div>
          <p className="sheet-backstory-text">
            {character.backstory?.trim() || "No backstory recorded."}
          </p>
        </div>
      )}
      {editing && call && (
        <div className="board-overlay">
          <BoardBuilder title={`${character.name}'s storyboard`} kind="character" speaker={character.name} call={call}
            hasPortrait={!!character.portraitPath} voice={character.voice} onClose={() => setEditing(false)}
            music={<StoryboardMusicField endpoint={`/api/campaigns/${character.campaignId}/party/${character.id}/storyboard-music`}
              headers={{ "x-character-token": token ?? "" }} value={music} onChange={setMusic} />} />
        </div>
      )}
    </>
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
