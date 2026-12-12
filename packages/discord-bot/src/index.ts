// The co-GM VTT's Discord bot (docs/CO-GM.md "Discord bot"; README.md to set it up). Runs on the game owner's own
// machine: follows the game's Start/End Session, records the call as each hero, and hands the transcript to triage.
import 'dotenv/config';
import path from 'node:path';
import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { gameApi } from './api.ts';
import { readConfig } from './config.ts';
import { startRecording, type Recording } from './record.ts';
import { handleSetup, type SetupView } from './setup.ts';
import { uploadTranscript } from './upload.ts';
import { sessionWatcher } from './watch.ts';

const cfg = readConfig(process.env);
const api = gameApi(cfg);
const root = path.resolve('recordings');
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });

client.on(Events.InteractionCreate, async interaction => {
  const ephemeral = (v: SetupView | string) => ({ ...(typeof v === 'string' ? { content: v } : v), flags: MessageFlags.Ephemeral as const });
  if (interaction.isChatInputCommand() && interaction.commandName === 'setup') {
    await handleSetup({ kind: 'command', customId: '', values: [], messageId: '', reply: v => interaction.reply(ephemeral(v)), update: v => interaction.reply(ephemeral(v)) }, api);
  } else if (interaction.isAnySelectMenu() && interaction.customId.startsWith('setup:')) {
    await handleSetup({
      kind: 'select', customId: interaction.customId, values: interaction.values, messageId: interaction.message.id,
      reply: v => interaction.reply(ephemeral(v)), update: v => interaction.update(v),
    }, api);
  }
});

let recording: Recording | null = null;
const tick = sessionWatcher(api, {
  async start(sessionId) {
    recording = await startRecording(client, cfg, api, root, sessionId).catch(err => {
      console.warn(`[bot] Could not start recording: ${(err as Error).message}`);
      return null;
    });
  },
  async end(sessionId) {
    const lines = await recording?.stop();
    recording = null;
    if (!lines) return;
    const result = await uploadTranscript(api, sessionId, lines);
    console.log(`[bot] Transcript of ${sessionId} (${lines.length} lines): ${result}.`);
  },
});

client.once(Events.ClientReady, c => {
  console.log(`[bot] Signed in as ${c.user.tag}, following game ${cfg.gameId}.`);
  // One ask at a time: a slow start or upload never overlaps the next.
  const loop = async () => { await tick(); setTimeout(() => void loop(), 5_000); };
  void loop();
});

await client.login(cfg.token);
