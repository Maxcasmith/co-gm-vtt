// A downloaded character: the creation snapshot (the creator's draft, no password or id) in an obfuscated
// file the creator's footer can load back. XOR + base64 only keeps casual stat edits out — the key ships in
// the bundle, so anyone determined can still edit it (ADD-IT-TO-THE-LATERBASE.md, "Character files").
import type { AttributeGenerationMethods } from 'shared';
import type { AttributeMethod, CharacterDraft } from './CharacterContext.tsx';

export type SnapshotDraft = Omit<CharacterDraft, 'id' | 'password'>;

export interface CharacterFile {
  v: 1;
  /** Made in the Test Battle creator — point buy with no 15 cap, so its stats never carry into a real game. */
  uncapped: boolean;
  draft: SnapshotDraft;
}

const KEY = 'co-gm-vtt:character';
const MAGIC = 'COGM1:';

function xor(bytes: Uint8Array): Uint8Array {
  const key = new TextEncoder().encode(KEY);
  return bytes.map((b, i) => b ^ key[i % key.length]!);
}

export function encodeCharacterFile(file: CharacterFile): string {
  const bytes = xor(new TextEncoder().encode(JSON.stringify(file)));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return MAGIC + btoa(bin);
}

/** The file's contents, or null when it isn't a character file (or is from a newer version). */
export function decodeCharacterFile(text: string): CharacterFile | null {
  if (!text.startsWith(MAGIC)) return null;
  try {
    const bin = atob(text.slice(MAGIC.length).trim());
    const bytes = xor(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
    return asCharacterFile(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

/** `value` as a character file, or null when it isn't one (or is from a newer version). */
export function asCharacterFile(value: unknown): CharacterFile | null {
  const file = value as Partial<CharacterFile> | null;
  if (file?.v !== 1 || typeof file.draft !== 'object' || file.draft === null || typeof file.draft.name !== 'string') return null;
  return { v: 1, uncapped: file.uncapped === true, draft: file.draft };
}

/** Whether a loaded file's ability scores carry into this game: only when it allows the method they were made with,
 * and never out of the Test Battle's uncapped point buy into a real game. */
export function keepsStats(file: CharacterFile, methods: AttributeGenerationMethods, testBattle: boolean): boolean {
  const allowed: Record<AttributeMethod, boolean> = { roll: methods.diceRoll, pointBuy: methods.pointBuy, standardArray: methods.standardArray };
  return allowed[file.draft.attributeMethod] === true && (!file.uncapped || testBattle);
}

/** The draft as the server stores it — no password, no id (a loaded character gets a new one). */
export function snapshotOf({ id: _id, password: _pw, ...draft }: CharacterDraft): SnapshotDraft {
  return draft;
}

/** Saves `content` as a file through the browser's download. */
export function downloadFile(filename: string, content: Blob | string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Penny Thistle" → "Penny_Thistle", safe for a filename. */
export function fileStem(name: string): string {
  return name.trim().replace(/[^\w-]+/g, '_') || 'character';
}
