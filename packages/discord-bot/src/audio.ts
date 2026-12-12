import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

// Discord's audio (48 kHz stereo, 16-bit, once the Opus is decoded) into what whisper.cpp reads (16 kHz mono WAV),
// and whisper.cpp's answer back into a line of text.

const run = promisify(execFile);
const RATE = 16000;

/** 48 kHz stereo to 16 kHz mono. */
// shortcut: keeps every third frame with no low-pass first, so some aliasing; speech reads fine for whisper — filter
// it if transcripts come back muddy.
export function toWhisperPcm(stereo48k: Buffer): Buffer {
  const frames = Math.floor(stereo48k.length / 4);
  const out = Buffer.alloc(Math.ceil(frames / 3) * 2);
  for (let f = 0, o = 0; f < frames; f += 3, o += 2) {
    out.writeInt16LE(Math.round((stereo48k.readInt16LE(f * 4) + stereo48k.readInt16LE(f * 4 + 2)) / 2), o);
  }
  return out;
}

export function toWav(pcm16kMono: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + pcm16kMono.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16); // fmt chunk size
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); // bytes a second
  h.writeUInt16LE(2, 32); // bytes a frame
  h.writeUInt16LE(16, 34); // bits a sample
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(pcm16kMono.length, 40);
  return Buffer.concat([h, pcm16kMono]);
}

/** Half a second or more: shorter is a cough or a click, and whisper invents words for those. */
export const worthHearing = (pcm16kMono: Buffer) => pcm16kMono.length >= RATE * 2 * 0.5;

export const whisperArgs = (model: string, file: string) => ['-m', model, '-f', file, '-nt', '-np', '-l', 'en'];

/** The words alone: no timestamps, no [BLANK_AUDIO] or (noise) markers. */
export const cleanWhisper = (stdout: string) =>
  stdout.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

/** One clip's words; '' when there were none. */
export async function transcribe(cli: string, model: string, pcm16kMono: Buffer): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'co-gm-bot-'));
  const file = path.join(dir, 'clip.wav');
  try {
    await writeFile(file, toWav(pcm16kMono));
    const { stdout } = await run(cli, whisperArgs(model, file), { maxBuffer: 1 << 20 });
    return cleanWhisper(stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
