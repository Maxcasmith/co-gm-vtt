// All settings come from environment variables (see env-example). Read once at startup; if
// anything required is missing the service refuses to start rather than half-work with money.

export interface Config {
  port: number;
  /** Where this service is reached by browsers, e.g. https://payments.domain.com */
  publicUrl: string;
  /** The api (owner of logins), e.g. https://api.domain.com — we ask it who a cookie belongs to. */
  apiUrl: string;
  /** The marketing/account site, for "back to site" links. */
  webUrl: string;
  /** true = no real money: FakeGateway stands in for Stripe (dev, tests, e2e). */
  fake: boolean;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  db: { host: string; port: number; user: string; password: string; database: string };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const fake = env.PAYMENTS_FAKE === "1";
  const missing: string[] = [];
  const need = (name: string, fallback?: string): string => {
    const value = env[name] ?? fallback;
    if (!value) missing.push(name);
    return value ?? "";
  };

  const config: Config = {
    port: Number(env.PAYMENTS_PORT ?? 3002),
    publicUrl: need("PAYMENTS_PUBLIC_URL", "http://localhost:5175"),
    apiUrl: need("API_URL", "http://localhost:3001"),
    webUrl: need("WEB_URL", "http://localhost:5174"),
    fake,
    // Real Stripe keys are required unless running fake. A live key with PAYMENTS_FAKE=1 is ignored.
    stripeSecretKey: fake ? "" : need("STRIPE_SECRET_KEY"),
    stripeWebhookSecret: fake ? "" : need("STRIPE_WEBHOOK_SECRET"),
    db: {
      host: env.MYSQL_HOST || "localhost",
      port: Number(env.MYSQL_PORT) || 3306,
      user: env.MYSQL_USER || "root",
      password: env.MYSQL_PASSWORD || "",
      database: env.MYSQL_DATABASE || "co_gm_vtt",
    },
  };

  if (missing.length) throw new Error(`payments: missing required env vars: ${missing.join(", ")}`);
  if (!fake && env.NODE_ENV === "production" && !config.publicUrl.startsWith("https://")) {
    throw new Error("payments: PAYMENTS_PUBLIC_URL must be https in production");
  }
  return config;
}
