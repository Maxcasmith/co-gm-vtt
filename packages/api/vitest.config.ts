import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The spell integration suite: one file per level and school under src/spells/ (combat/*.test.ts reuse its fixture). Each file boots its own server and campaign over real
// sockets, so they run one at a time (fileParallelism off) and LLM_STUB stops anything reaching a real model. The older
// `*.selfcheck.ts` scripts are not vitest files and are not picked up.
export default defineConfig({
  test: {
    include: ['src/spells/**/*.spell.test.ts', 'src/combat/**/*.test.ts', 'src/presentation/**/*.test.ts', 'src/routes/**/*.test.ts', 'src/application/**/*.test.ts', 'src/storyboard/**/*.test.ts', 'src/coGm/**/*.test.ts', 'src/discord/**/*.test.ts', 'src/session-processor/**/*.test.ts', 'src/nemesis/**/*.test.ts'],
    // A dummy token key (EncryptionService checks for one when the auth container loads) — tests never read .env.
    env: { LLM_STUB: '1', TOKEN_ENCRYPTION_KEY: 'test-only-key-0123456789abcdefgh' },
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@repositories': fileURLToPath(new URL('./src/repositories', import.meta.url)),
      '@commands': fileURLToPath(new URL('./src/application/commands', import.meta.url)),
      '@queries': fileURLToPath(new URL('./src/application/queries', import.meta.url)),
      '@controllers': fileURLToPath(new URL('./src/presentation/controllers', import.meta.url)),
      '@middleware': fileURLToPath(new URL('./src/presentation/middleware', import.meta.url)),
      '@containers': fileURLToPath(new URL('./src/presentation/containers', import.meta.url)),
      '@entities': fileURLToPath(new URL('./src/domain/entities', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
