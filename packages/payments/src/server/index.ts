// Starts the payments service: real Stripe unless PAYMENTS_FAKE=1. Also serves the built UI
// (`pnpm --filter payments build` → dist/ui); in dev the UI runs from Vite on :5175 instead.
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createPool } from "./db.ts";
import { FakeGateway } from "./fakeGateway.ts";
import { identifyViaApi } from "./identity.ts";
import { StripeGateway } from "./stripeGateway.ts";

const config = loadConfig();
const gateway = config.fake
  ? new FakeGateway(config.publicUrl)
  : new StripeGateway(config.stripeSecretKey, config.stripeWebhookSecret);

const app = createApp({
  pool: createPool(config.db),
  gateway,
  config,
  now: () => new Date(),
  identify: identifyViaApi(config.apiUrl),
  // This site and the web site (which calls the billing + staff endpoints).
  allowedOrigins: [config.publicUrl, config.webUrl],
});

const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/ui");
const shell = express();
shell.use(app);
shell.use(express.static(uiDir));
shell.get("/{*page}", (_req, res) => res.sendFile(path.join(uiDir, "index.html")));

shell.listen(config.port, () => {
  console.log(`payments listening on :${config.port}${config.fake ? " (FAKE processor — no real money)" : ""}`);
});
