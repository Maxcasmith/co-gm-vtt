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
import { applyDuePriceChanges } from "./pricing.ts";
import { expireLapsedSubscriptions } from "./subscriptions.ts";
import { StripeGateway } from "./stripeGateway.ts";

const config = loadConfig();
const gateway = config.fake
  ? new FakeGateway(config.publicUrl)
  : new StripeGateway(config.stripeSecretKey, config.stripeWebhookSecret);

const pool = createPool(config.db);
const now = () => new Date();
const app = createApp({
  pool,
  gateway,
  config,
  now,
  identify: identifyViaApi(config.apiUrl),
  // This site and the web site (which calls the billing + staff endpoints).
  allowedOrigins: [config.publicUrl, config.webUrl],
});

const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/ui");
const shell = express();
shell.use(app);
shell.use(express.static(uiDir));
shell.get("/{*page}", (_req, res) => res.sendFile(path.join(uiDir, "index.html")));

// Hourly jobs. Paused / cancelled subscriptions keep access until their paid month ends; this takes it away after.
// ponytail: hourly, on one instance — access can outlast the paid month by up to an hour. Move to a
// scheduled job (or check paid_until when access is read) if that ever matters or payments scales out.
// Booked price changes are applied by the same hourly run, so a change can start up to an hour late.
const deps = { pool, gateway, config, now };
const expire = () => Promise.all([
  expireLapsedSubscriptions(deps).catch(err => console.error("payments: lapse check failed:", err)),
  applyDuePriceChanges(deps).catch(err => console.error("payments: price change failed:", err)),
]);
void expire();
setInterval(expire, 60 * 60 * 1000);

shell.listen(config.port, () => {
  console.log(`payments listening on :${config.port}${config.fake ? " (FAKE processor — no real money)" : ""}`);
});
