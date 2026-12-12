// The bot's settings, from its .env (.env.example lists them, README.md says where each comes from).

export interface Config {
  token: string;
  appId: string;
  /** The game's API, no trailing slash. */
  api: string;
  gameId: string;
  botKey: string;
  whisperCli: string;
  whisperModel: string;
}

const KEYS = { token: 'DISCORD_TOKEN', appId: 'DISCORD_APP_ID', api: 'API_URL', gameId: 'GAME_ID', botKey: 'BOT_KEY', whisperCli: 'WHISPER_CLI', whisperModel: 'WHISPER_MODEL' } as const;

export function readConfig(env: Record<string, string | undefined>): Config {
  const missing = Object.values(KEYS).filter(k => !env[k]?.trim());
  if (missing.length) throw new Error(`Missing in .env: ${missing.join(', ')}`);
  const read = Object.fromEntries(Object.entries(KEYS).map(([field, key]) => [field, env[key]!.trim()])) as unknown as Config;
  return { ...read, api: read.api.replace(/\/+$/, '') };
}
