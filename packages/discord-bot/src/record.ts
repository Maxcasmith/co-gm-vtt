import { EndBehaviorType, VoiceConnectionStatus, entersState, joinVoiceChannel, type VoiceConnection } from '@discordjs/voice';
import type { Client } from 'discord.js';
import prism from 'prism-media';
import type { VoiceLine } from 'shared';
import type { GameApi } from './api.ts';
import type { Config } from './config.ts';
import { toWhisperPcm, transcribe, worthHearing } from './audio.ts';
import { outbox, type SendResult } from './outbox.ts';
import { transcriptFile } from './transcriptFile.ts';

// One session's recording, the bot's whole job (docs/CO-GM.md "Discord bot"): it joins the set-up voice channel, says
// it's recording, writes down each set-up person's words as their seat (setup.ts), and sends them to the game in parts.
// Discord sends each person's audio apart, so who said what is never guessed. Anyone not set up is never listened to.
// What the game does with the parts (aggregation, triage) is the game's business.

/** A part goes to the game every 10 minutes there are words to send. */
export const PART_MS = 10 * 60 * 1000;

export interface Recording {
  /** Leaves the call, finishes the last clips, sends the last part and then END OF SCRIPT; how END went. */
  stop: () => Promise<SendResult>;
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
  // Parts already in: a bot restarted mid-session carries on numbering after them.
  let parts: number;
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    ({ parts } = await api.startVoice(sessionId));
  } catch (err) {
    // Joined but not recording (no connection, or the session ended meanwhile): leave, or the bot sits in the call.
    connection.destroy();
    throw err;
  }
  await channel.send(`Recording this session for the game's notes: ${[...new Set(speakers.values())].join(', ') || 'nobody is set up yet'}. Anyone not set up with /setup is not recorded.`).catch(() => {});
  console.log(`[bot] Recording session ${sessionId} in ${channel.name}.`);

  const file = transcriptFile(root, cfg.gameId, sessionId);
  const box = outbox();
  // Lines heard since the last part.
  const unsent: VoiceLine[] = [];
  const sendPart = () => {
    if (!unsent.length) return; // nothing new said: nothing to send
    const n = ++parts;
    const lines = unsent.splice(0);
    void box.send(`part ${n}`, () => api.sendPart(sessionId, n, lines));
  };
  const timer = setInterval(sendPart, PART_MS);

  // Clips are transcribed one at a time: whisper.cpp uses every core it can get.
  let queue = Promise.resolve();
  const listening = new Set<string>();
  // One per clip still being heard; settles once that clip is on the queue.
  const open = new Set<Promise<void>>();
  let stopping = false;

  connection.receiver.speaking.on('start', userId => {
    const who = speakers.get(userId);
    if (stopping || !who || listening.has(userId)) return;
    listening.add(userId);
    let queued!: () => void;
    const heard = new Promise<void>(r => { queued = r; });
    open.add(heard);
    const at = Date.now();
    const chunks: Buffer[] = [];
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 } })
      .pipe(decoder)
      .on('data', (c: Buffer) => chunks.push(c))
      .on('error', (err: Error) => console.warn(`[bot] Audio from ${who} dropped: ${err.message}`))
      .on('close', () => {
        listening.delete(userId);
        open.delete(heard);
        queued();
        const pcm = toWhisperPcm(Buffer.concat(chunks));
        if (!worthHearing(pcm)) return;
        queue = queue.then(async () => {
          const text = await transcribe(cfg.whisperCli, cfg.whisperModel, pcm);
          if (!text) return;
          const line = { who, text, at };
          unsent.push(line);
          await file.append(line);
        }).catch(err => console.warn(`[bot] A clip from ${who} could not be transcribed: ${(err as Error).message}`));
      });
  });

  return {
    async stop() {
      stopping = true;
      clearInterval(timer);
      // Whoever is mid-sentence: end their clip now, as the library does after a silence, so it's in the transcript.
      for (const stream of connection.receiver.subscriptions.values()) stream.push(null);
      connection.destroy();
      // shortcut: a clip that never closes is given up on after 10 s rather than holding END forever.
      await Promise.race([Promise.all(open), new Promise(r => setTimeout(r, 10_000))]);
      await queue;
      sendPart();
      // END OF SCRIPT, last in the queue: after every part.
      const ended = await box.send('END', () => api.endVoice(sessionId, parts));
      if (ended === 'sent') await file.remove();
      else console.warn(`[bot] Session ${sessionId}'s lines are kept in ${file.path}.`);
      return ended;
    },
  };
}
