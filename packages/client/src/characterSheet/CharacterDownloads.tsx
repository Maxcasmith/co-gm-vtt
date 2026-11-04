import { useState } from "react";
import type { Character, Spell } from "shared";
import { calcACBreakdown } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { characterSheetPdf } from "../pdf/characterSheetPdf.ts";
import { asCharacterFile, downloadFile, encodeCharacterFile, fileStem } from "../character-creation/characterFile.ts";
import { API } from "./helpers.tsx";

/** The character's portrait.jpg as bytes, or undefined when there isn't one. */
async function portraitBytes(campaignId: string, charId: string): Promise<Uint8Array | undefined> {
  const r = await fetch(`${API}/api/campaigns/${campaignId}/party/${charId}/portrait`);
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * The two downloads — the character file (its creation snapshot, for the creator's Upload) and the printable PDF
 * sheet of the character as it is now. Shown on the sheet's Download tab and the creator's "Character Created" page.
 * `ac`: the sheet's Armour Class (with any spell holding it up).
 */
export function CharacterDownloads({ campaignId, characterId, ac }: { campaignId: string; characterId: string; ac?: number }) {
  const [busy, setBusy] = useState<"file" | "pdf" | null>(null);
  const [error, setError] = useState("");
  const base = `${API}/api/campaigns/${campaignId}/party/${characterId}`;

  async function run(kind: "file" | "pdf", work: () => Promise<void>) {
    setBusy(kind);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setBusy(null);
    }
  }

  const downloadCharacterFile = () => run("file", async () => {
    const r = await fetch(`${base}/creation-snapshot`);
    if (!r.ok) throw new Error("This character has no creation snapshot");
    // Stored plain on the server; checked here so a malformed one fails now, not on upload.
    const file = asCharacterFile(await r.json());
    if (!file) throw new Error("This character's snapshot is unreadable");
    const portrait = await portraitBytes(campaignId, characterId);
    file.draft = { ...file.draft, portraitBase64: portrait ? toBase64(portrait) : "" };
    downloadFile(`${fileStem(file.draft.name)}.character`, encodeCharacterFile(file));
  });

  const downloadPdf = () => run("pdf", async () => {
    const [character, allSpells, portrait] = await Promise.all([
      fetch(base).then((r) => (r.ok ? (r.json() as Promise<Character>) : Promise.reject(new Error("Character not found")))),
      fetch(`${API}/api/spells`).then((r) => r.json() as Promise<Spell[]>),
      portraitBytes(campaignId, characterId),
    ]);
    const blob = characterSheetPdf({
      character,
      ac: ac ?? calcACBreakdown(character, []).total,
      spells: allSpells.filter((s) => (character.spells ?? []).includes(s.name)),
      portrait,
    });
    downloadFile(`${fileStem(character.name)}.pdf`, blob);
  });

  return (
    <div className="character-downloads">
      <div className="character-downloads-row">
        <Button variant="outline" onClick={downloadCharacterFile} disabled={busy !== null}>
          {busy === "file" ? "Preparing…" : "Download character file"}
        </Button>
        <Button variant="outline" onClick={downloadPdf} disabled={busy !== null}>
          {busy === "pdf" ? "Preparing…" : "Download PDF sheet"}
        </Button>
      </div>
      <p className="character-downloads-note">
        The character file loads this character, as first created, into a new game&apos;s character creator. The PDF is a
        printable sheet of them as they are now.
      </p>
      {error && <p className="modal-error">{error}</p>}
    </div>
  );
}
