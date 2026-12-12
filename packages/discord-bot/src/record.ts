import { EndBehaviorType, VoiceConnectionStatus, entersState, joinVoiceChannel, type VoiceConnection } from '@discordjs/voice';
import type { Client } from 'discord.js';
import prism from 'prism-media';
import type { VoiceLine } from 'shared';
import type { GameApi } from './api.ts';
import type { Config } from './config.ts';
import { toWhisperPcm, transcribe, worthHearing } from './audio.ts';
import { transcriptFile } from './transcriptFile.ts';

// One session's recording: the bot joins the set-up voice channel, says it's recording, and writes down each set-up
// person's words as their seat (setup.ts). Discord sends each person's audio apart, so who said what is never guessed.
// Anyone not set up is never listened to.

export interface Recording {
  /** Leaves the call, waits for the last clips to be written, and gives every line, in the order said. */
  stop: () => Promise<VoiceLine[]>;
}

export async function startRecording(client: Client, cfg: Config, api: GameApi, root: string, sessionId: string): Promise<Recording | null> {
  const [mapping, seats] = await Promise.all([api.mapping(), api.roster()]);
  if (!mapping.channelId) { console.warn('[bot] No voice channel set: run /setup in Discord. Not recording this session.'); return null; }
  const nameOf = new Map(seats.map(s => [s.id, s.name]));
  const speakers = new Map(Object.entries(mapping.speakers).flatMap(([user, seat]) => nameOf.has(seat) ? [[user, nameOf.get(seat)!] as const] : []));

  const channel = await client.channels.fetch(mapping.channelId);
  if (!channel?.isVoiceBased()) { console.warn('[bot] The set-up voice channel is gone: run /setup again.'); return null; }
  const connection: VoiceConnection = joinVoiceChannel({
    channelId: channel.id, guildId: channel.guild.id, adapterCreator: channel.guild.voiceAdapterCreator, selfDeaf: false, selfMute: true,
  });
  await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
  await channel.send(`Recording this session for the game's notes: ${[...new Set(speakers.values())].join(', ') || 'nobody is set up yet'}. Anyone not set up with /setup is not recorded.`).catch(() => {});
  await api.recording(sessionId);
  console.log(`[bot] Recording session ${sessionId} in ${channel.name}.`);

  const file = transcriptFile(root, cfg.gameId, sessionId);
  // Clips are transcribed one at a time: whisper.cpp uses every core it can get.
  let queue = Promise.resolve();
  const listening = new Set<string>();

  connection.receiver.speaking.on('start', userId => {
    const who = speakers.get(userId);
    if (!who || listening.has(userId)) return;
    listening.add(userId);
    const at = Date.now();
    const chunks: Buffer[] = [];
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 } })
      .pipe(decoder)
      .on('data', (c: Buffer) => chunks.push(c))
      .on('error', (err: Error) => console.warn(`[bot] Audio from ${who} dropped: ${err.message}`))
      .on('close', () => {
        listening.delete(userId);
        const pcm = toWhisperPcm(Buffer.concat(chunks));
        if (!worthHearing(pcm)) return;
        queue = queue.then(async () => {
          const text = await transcribe(cfg.whisperCli, cfg.whisperModel, pcm);
          if (text) await file.append({ who, text, at });
        }).catch(err => console.warn(`[bot] A clip from ${who} could not be transcribed: ${(err as Error).message}`));
      });
  });

  return {
    async stop() {
      connection.destroy();
      await queue;
      console.log(`[bot] Session ${sessionId} recorded to ${file.path}.`);
      return file.read();
    },
  };
}
