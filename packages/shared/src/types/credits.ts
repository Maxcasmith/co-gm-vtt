import z from "zod";

// Pay-as-you-go AI credits. Every model call made for a SaaS game is charged to the game owner's account
// (packages/api/src/credits.ts); credits are bought in packs, and a Cloud subscription adds a monthly allowance
// (packages/payments). 1 credit = $0.01 retail. Balances are kept in millicredits: one call is often a
// fraction of a credit.
export const MILLI_PER_CREDIT = 1000;

/**
 * What a call costs in credits = its list-price cost × this. Credit packs are sold tax-inclusive, so the
 * markup has to cover VAT and the card fee before any margin: a $5 pack at 27% VAT and 2.9% + 30¢ nets
 * $3.49, which needs 1.43× to break even.
 */
export const CREDIT_MARKUP = 1.45;

/** Millicredits a call costing `usd` (list price) is charged: rounded up, so a priced call is never free. */
export const usdToMillicredits = (usd: number): number => Math.ceil(usd * CREDIT_MARKUP * 100 * MILLI_PER_CREDIT);

/**
 * Roughly what play costs, for the estimates shown beside credit packs — averages from the usage log at the routed
 * models' list prices (docs/CREDIT-MATH.md has the method and the numbers; redo them when routing, prompts or prices
 * change). Shown to players as approximate; the markup is applied here and never named to them.
 */
const AVG_USD_PER_MESSAGE = 0.013;
const AVG_USD_PER_CAMPAIGN = 2.5;
/** Credits one message to the AI game master uses, on average (whole, at least 1). */
export const CREDITS_PER_MESSAGE = Math.max(1, Math.round(AVG_USD_PER_MESSAGE * CREDIT_MARKUP * 100));
/** Credits one new campaign's generation (world, story, quests) uses, on average, to the nearest 50. */
export const CREDITS_PER_CAMPAIGN = Math.round((AVG_USD_PER_CAMPAIGN * CREDIT_MARKUP * 100) / 50) * 50;
/** About how much play `credits` buys: messages, or new campaigns. */
export const creditEstimate = (credits: number): { messages: number; campaigns: number } =>
  ({ messages: Math.floor(credits / CREDITS_PER_MESSAGE), campaigns: Math.floor(credits / CREDITS_PER_CAMPAIGN) });

/** Whole credits for display, rounded down (a balance of 0.4 credits shows as 0). */
export const wholeCredits = (milli: number): number => Math.floor(milli / MILLI_PER_CREDIT);

// GET /api/credits (api, the signed-in account) and part of GET /api/billing (payments).
export const CreditBalance = z.object({
  /** The Cloud subscription's allowance left this month, in whole credits. */
  allowance: z.number(),
  /** Bought credits, in whole credits; may be negative after an overrun. */
  purchased: z.number(),
  /** allowance + purchased. */
  total: z.number(),
});
export type CreditBalance = z.infer<typeof CreditBalance>;

/** HTTP 402 body code, and what the game socket's `credits:exhausted` event stands for. */
export const OUT_OF_CREDITS = "OUT_OF_CREDITS";
