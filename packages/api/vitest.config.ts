import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The spell integration suite: one file per level and school under src/spells/ (combat/*.test.ts reuse its fixture). Each file boots its own server and campaign over real
// sockets, so they run one at a time (fileParallelism off) and LLM_STUB stops anything reaching a real model. The older
// `*.selfcheck.ts` scripts are not vitest files and are not picked up.
export default defineConfig({
  test: {
    include: ['src/spells/**/*.spell.test.ts', 'src/combat/**/*.test.ts'],
    env: { LLM_STUB: '1' },
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
