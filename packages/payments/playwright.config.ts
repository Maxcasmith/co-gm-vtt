import dotenv from "dotenv";
import { defineConfig } from "@playwright/test";
import { PORTS } from "./e2e/ports.ts";

// End-to-end: a real browser clicks through web signup → payments purchase (fake processor) →
// billing → refund request → staff approval. Everything runs on its own ports against the test
// database, so the dev servers (:3001, :5173, :5174) can stay up.
// Run `pnpm --filter payments test:db` first.
const dbEnv = dotenv.config({ path: "../api/.env", quiet: true }).parsed ?? {};
const db = {
  MYSQL_HOST: dbEnv.MYSQL_HOST ?? "localhost",
  MYSQL_PORT: dbEnv.MYSQL_PORT ?? "3306",
  MYSQL_USER: dbEnv.MYSQL_USER ?? "root",
  MYSQL_PASSWORD: dbEnv.MYSQL_PASSWORD ?? "",
  MYSQL_DATABASE: "co_gm_vtt_test",
};

const url = (port: number) => `http://localhost:${port}`;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  // channel "chrome": uses the installed Google Chrome — no Playwright browser download needed.
  use: { baseURL: url(PORTS.web), channel: "chrome", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: [
    {
      command: "pnpm --filter api exec tsx src/authServer.e2e.ts",
      url: `${url(PORTS.api)}/api/products`,
      env: { ...db, API_PORT: String(PORTS.api), AUTH_ORIGINS: `${url(PORTS.web)},${url(PORTS.payments)}`, LLM_STUB: "1" },
      reuseExistingServer: false,
    },
    {
      command: "vite build && tsx src/server/index.ts",
      url: `${url(PORTS.payments)}/api/products`,
      env: {
        ...db,
        PAYMENTS_FAKE: "1",
        PAYMENTS_PORT: String(PORTS.payments),
        PAYMENTS_PUBLIC_URL: url(PORTS.payments),
        API_URL: url(PORTS.api),
        WEB_URL: url(PORTS.web),
        VITE_API_URL: url(PORTS.api),
        VITE_WEB_URL: url(PORTS.web),
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm --filter web exec vite --port ${PORTS.web} --strictPort --host localhost`,
      url: url(PORTS.web),
      env: { VITE_API_URL: url(PORTS.api), VITE_PAYMENTS_URL: url(PORTS.payments), VITE_GOOGLE_CLIENT_ID: "e2e" },
      reuseExistingServer: false,
    },
  ],
});
