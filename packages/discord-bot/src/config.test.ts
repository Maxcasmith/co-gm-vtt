// The bot's settings come from its .env (README.md). A missing one stops it at start, naming what's missing.
import { describe, expect, it } from 'vitest';
import { readConfig } from './config.ts';

const FULL = {
  DISCORD_TOKEN: 't', DISCORD_APP_ID: 'a', API_URL: 'http://localhost:3001/', GAME_ID: 'g', BOT_KEY: 'k',
  WHISPER_CLI: 'whisper-cli', WHISPER_MODEL: 'ggml-base.en.bin',
};

describe('reading the settings', () => {
  it('reads every setting, without a trailing slash on the API', () => {
    expect(readConfig(FULL)).toEqual({ token: 't', appId: 'a', api: 'http://localhost:3001', gameId: 'g', botKey: 'k', whisperCli: 'whisper-cli', whisperModel: 'ggml-base.en.bin' });
  });

  it('names every missing setting', () => {
    expect(() => readConfig({ ...FULL, BOT_KEY: '', GAME_ID: undefined })).toThrow('Missing in .env: GAME_ID, BOT_KEY');
  });
});
