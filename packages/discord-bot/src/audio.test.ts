// What Discord sends (48 kHz stereo, 16-bit) turned into what whisper.cpp reads (16 kHz mono WAV), and its answer
// turned back into a line of text.
import { describe, expect, it } from 'vitest';
import { cleanWhisper, toWav, toWhisperPcm, whisperArgs, worthHearing } from './audio.ts';

const stereo48k = (frames: [number, number][]) => {
  const b = Buffer.alloc(frames.length * 4);
  frames.forEach(([l, r], i) => { b.writeInt16LE(l, i * 4); b.writeInt16LE(r, i * 4 + 2); });
  return b;
};

describe('audio for whisper', () => {
  it('mixes to mono and keeps every third frame (48 kHz to 16 kHz)', () => {
    const pcm = toWhisperPcm(stereo48k([[100, 300], [0, 0], [0, 0], [-50, -150], [0, 0], [0, 0]]));
    expect([pcm.readInt16LE(0), pcm.readInt16LE(2)]).toEqual([200, -100]);
    expect(pcm.length).toBe(4);
  });

  it('wraps it in a 16 kHz mono 16-bit WAV header', () => {
    const wav = toWav(Buffer.alloc(32000));
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(1); // channels
    expect(wav.readUInt32LE(24)).toBe(16000); // sample rate
    expect(wav.readUInt32LE(40)).toBe(32000); // data bytes
    expect(wav.length).toBe(44 + 32000);
  });

  it('skips clips too short to be words (a cough, a click)', () => {
    expect(worthHearing(Buffer.alloc(16000 * 2 * 0.3))).toBe(false);
    expect(worthHearing(Buffer.alloc(16000 * 2 * 0.6))).toBe(true);
  });
});

describe("whisper.cpp's side", () => {
  it('asks for plain text with no timestamps', () => {
    expect(whisperArgs('m.bin', 'clip.wav')).toEqual(['-m', 'm.bin', '-f', 'clip.wav', '-nt', '-np', '-l', 'en']);
  });

  it('keeps the words, drops its markers for silence and noise', () => {
    expect(cleanWhisper('\n [00:00.000 --> 00:02.000]  I open the door.\n  Then I wait.\n')).toBe('I open the door. Then I wait.');
    expect(cleanWhisper('[BLANK_AUDIO]\n (wind blowing) \n')).toBe('');
  });
});
