import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests (rules, stripeGateway) need nothing. Integration tests (app.test.ts) use the local
// co_gm_vtt_test database — create/reset it with `pnpm --filter payments test:db`. DB credentials
// come from this package's .env, falling back to the api's.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    env: { MYSQL_DATABASE: "co_gm_vtt_test", PAYMENTS_FAKE: "1" },
    setupFiles: ["./src/server/test/loadEnv.ts"],
    fileParallelism: false,
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
