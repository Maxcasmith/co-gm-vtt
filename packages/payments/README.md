# payments

Sells our products through Stripe (the Cloud subscription, the Desktop license, and AI credit packs), keeps the money
record, and handles refund requests.
Runs as its own service at **payments.&lt;domain&gt;**. Its own pages are only the two customer journeys,
**buying** and **asking for a refund**, in the web site's parchment look with no site header or navigation.
Billing and the staff pages are on the web site, which calls this service's API (see "Pages").

No Stripe account yet? Set `PAYMENTS_FAKE=1`. A built-in fake processor then stands in for Stripe:
no network, no real money, and a "Pay (fake)" page you can click through.

## Reading order

| File | What it is |
|---|---|
| `src/server/rules.ts` | **Start here.** Every legal and money rule, as plain functions. |
| `src/server/purchases.ts` | Starting a checkout, and what each Stripe webhook does (log + grant/remove access). |
| `src/server/refunds.ts` | Customer refund requests, and staff approve/deny. |
| `src/server/subscriptions.ts` | Pause / resume / cancel / keep, and the hourly check that ends access after the paid month. |
| `src/server/roles.ts` | Granting / revoking roles on accounts. |
| `src/server/pricing.ts` | Price changes booked for a date: notices to subscribers, and moving everyone on the day. |
| `src/server/discounts.ts` | Creating / deactivating promo codes (applying one at checkout is in `purchases.ts`). |
| `src/server/db.ts` | Every SQL statement the service runs. |
| `src/server/app.ts` | HTTP routes and which permission guards each one. |
| `src/server/gateway.ts` | The contract with the card processor. |
| `src/server/stripeGateway.ts` | The only file that knows Stripe's object shapes. |
| `src/server/fakeGateway.ts` | Fake processor for dev and tests. |
| `src/server/identity.ts` | "Who is this?": asks the api, using the visitor's login cookie. |
| `src/ui/` | The two journeys' pages (React, styled with the web package's CSS). |

## How a purchase works

1. The customer opens `/purchase?product=cloud` (or `desktop`). The page shows the price (tax included), what
   happens next, and the consent boxes, which start unticked.
2. **Continue to secure checkout**. The server reads the price **from the database**, checks the customer doesn't
   already own the product and that every box was ticked, then asks Stripe for a checkout page.
3. The customer pays on Stripe's page. Card details never touch our servers.
4. Stripe calls `POST /webhooks/stripe`. We check the signature, log the payment in `payment_logs`, and grant the
   product (`user_product`). For Desktop we also create a license. **Only this step grants anything.**
5. Stripe sends the customer back to `/success`.

Monthly renewals arrive as webhooks and are logged as `renewal`. Cancelling via **Manage subscription** (Stripe's
Customer Portal) stops future charges. Access ends when Stripe reports the subscription ended.

## Subscriptions: pause, resume, cancel

Cloud is billed monthly. Its state lives in the `subscriptions` table (`status`, `paid_until`); the
customer changes it from web Billing, which shows the status and only the buttons that apply:

| Status | Shown as | Buttons |
|---|---|---|
| active | "Active — renews on 12 Dec" | Pause, Cancel |
| paused | "Paused — … access until 12 Dec", then "Paused since …" | Resume, Cancel |
| cancelling | "Cancelled — … access until 12 Dec" | Keep my subscription (until 12 Dec) |
| ended | "Ended" | — (buy again from Products) |

- **Pause** and **Cancel** both stop all future charges and keep the month already paid for. Pause keeps
  the subscription (and saved card) so Resume is one click; Cancel ends it when the month runs out.
- **Resume within the paid month:** nothing charged, renews on the usual date.
  **Resume after it:** charged straight away, then monthly from that day (Stripe: billing cycle reset, no proration).
- **Keep** undoes a cancellation, only while the paid month lasts.
- Every button shows exactly what it will do before the customer confirms (wording from `subscriptionActionText`).
- Stripe doesn't report "a paused subscription's paid month ran out", so an **hourly check**
  (`expireLapsedSubscriptions`) removes access from paused / cancelling subscriptions once `paid_until` passes.

## AI credits (pay as you go)

Cloud is free to play; the AI in a game is paid for with **credits** (1 credit = $0.01). Every model call made for a
game is charged to the game's owner at its list price × `CREDIT_MARKUP` (1.45, shared `credits.ts`) — the api does the
charging (`packages/api/src/credits.ts`); this service sells the credits. Balances live in `credit_accounts`
(millicredits, two buckets) with every change in `credit_ledger`.

| Where credits come from | What happens |
|---|---|
| A pack (`credits_5`, `credits_10`, `credits_25`) | One-time purchase, bought as often as wanted. The webhook adds `products.credits` to the bought balance. Grants no product. Never expires. |
| The Cloud subscription | Purchase and every renewal **set** the monthly allowance to `cloud.credits` (1,500): last month's leftover doesn't roll over. Cleared when access ends (ended, refunded, or a paused/cancelled month running out). |

- The allowance is spent first, then bought credits. A request already running may take the balance slightly below zero
  (the markup covers it); the next one is refused until the owner tops up.
- **Refunding a pack** returns only its unused credits: within 14 days, or for a fault at any time, like every product.
  "Unused" is the pack's credits less any refunded, capped by the bought balance (`creditPackRefund`, rules.ts). A fully
  spent pack can't be refunded (`credits_used`). A Stripe-dashboard refund takes back credits in proportion to the money.
- `GET /api/billing` returns the balance (`credits`); web Billing shows it with the packs.

## How a refund works

1. The customer clicks **Request refund** on web Billing (`/profile/billing`), picks a reason and explains. Allowed within 14 days of the
   payment, or **at any time** if the reason is "It doesn't work" (product fault).
2. Staff with `payments.refunds.view` see it on the web site at `/profile/staff/refunds`. Staff with `payments.refunds.decide` can approve or
   deny it. A denial needs a note, and the customer sees it.
3. **Approve** refunds the full remaining amount through Stripe, logs a `refund` row and removes access. For Desktop
   the license is revoked (the app re-checks on its next start); for Cloud the subscription ends now. If Stripe
   refuses the refund, nothing changes and the request stays pending.

## Pages ("routes for users")

On **payments.&lt;domain&gt;** (this package):

| Page | What |
|---|---|
| `/purchase?product=…` | Buying: price, disclosure, consent boxes, then Stripe checkout. Needs a login. |
| `/success`, `/cancelled` | Where Stripe sends people back. |
| `/refund?payment=…` | Asking for a refund on one payment. Returns to web Billing. |

On the **web site** (`packages/web`), using this service's API with the shared login cookie:

| Page | Who |
|---|---|
| `/profile/billing` | Customers: payments, refund status, manage/cancel subscription (Stripe portal returns here). |
| `/profile/staff/refunds` | `payments.refunds.view` (Approve / Deny need `payments.refunds.decide`). |
| `/profile/staff/payments` | `payments.logs.view`: every payment, refund and renewal. |
| `/profile/staff/roles` | `roles.manage`: find accounts by email, grant/revoke roles. |
| `/profile/staff/products` | `products.manage`: book a price change for a date, cancel one, price history. |
| `/profile/staff/discounts` | `discounts.manage`: create promo codes, deactivate them, see uses. |

Staff reach these from the Staff tab on their account pages, which lists only the pages their permissions allow. The API
answers the web site with credentialed CORS (`WEB_URL`); any other website gets none and its POSTs are refused.

Roles and permissions live in MySQL (`permissions`, `roles`, `role_permissions`, `user_roles`), seeded with
`superadmin` (everything) and `support` (can view, can't refund). Grant and revoke roles at web `/profile/staff/roles`
(on the web site; logic in `src/server/roles.ts`). Changes take effect on the account's next request. You can't remove your own
superadmin, and the last superadmin can't be removed. Which permissions a role grants is set in the seeds, not the page.

## Prices and promo codes

**Prices are never changed on the spot.** A superadmin books a new price for a date (web Prices page). Until then:
- buyers see the change in the disclosure and the renewal consent ("From 12 Jan 2027 the price changes to …"), so
  anyone who subscribes in the meantime has agreed to it;
- every live subscriber gets a row in `price_change_notices`. **No email is sent yet.** `sendPriceChangeNotices` in
  `pricing.ts` is the hook for an email provider, and the Prices page shows "0 of N subscribers told".

On the date, the hourly job (`applyDuePriceChanges`) moves every live subscription to the new price, effective from its
next renewal with no proration, and then sets the product's price. Rises and drops are handled the same way. A rise on a
subscription must be booked at least 30 days ahead (`PRICE_RISE_NOTICE_DAYS`, in `shared`). There can be one booking
per product at a time, and a booking can be cancelled until its date.

**Promo codes** are typed on the Purchase page. A code can be percent or amount off, for every product or just one. On
subscriptions it lasts the first payment, N months, or every payment. It can have an expiry date and a use limit. The
code is checked when the buyer presses Apply, and again when the checkout starts. Each code has a matching Stripe
coupon (made when the code is created) with the same expiry and use limit, so Stripe enforces them too. Deactivating
a code deletes its coupon. Subscriptions already using it keep their discount for its duration. Purchases record which
code was used (`payment_logs.discount_code`), and a refund is always of the amount actually paid.

## Legal coverage

What each rule protects against. Every row has a test.

| Requirement | Where |
|---|---|
| Price, renewal frequency and how to cancel shown **before** paying (US auto-renewal laws, FTC) | `purchaseDisclosure` |
| Affirmative, unticked consent to auto-renewal | `checkConsents`, Purchase page |
| EU/UK: consent to immediate digital delivery + acknowledging loss of the 14-day withdrawal right | `waivedWithdrawal` consent |
| Consent wording + terms version recorded with the purchase (Stripe metadata, invoice footer) | `buildCheckoutParams` |
| Cancel online, as easy as signing up; access kept until the paid period ends | Billing → Manage subscription |
| Prices shown tax-inclusive; Stripe Tax computes VAT/GST/sales tax | `tax_behavior: inclusive`, `automatic_tax` |
| Price charged = our DB price, never the browser's | `startCheckout` |
| Advance notice (30 days) before a subscription's renewal price rises; buyers told of a booked change | `checkPriceChange`, `scheduledPriceText` |
| A discounted price states what it costs after the discount ends | `priceInWords` |
| A promo code is re-checked server-side at checkout (expired / used up / wrong product refused) | `checkDiscountUsable`, `purchaseTerms` |
| Never charge twice for the same thing; an accidental double payment is refunded automatically | `checkCanPurchase`, `handlePurchase` |
| Refunds for faults at any time (Australian Consumer Law / NZ CGA) | `checkRefundRequest` |
| Credit packs: unused credits refundable for 14 days (and for faults any time); only what's unused is refunded | `creditPackRefund`, `checkRefundRequest` |
| Credit packs: the EU/UK waiver covers only credits used; disclosure says credits never expire | `consentText`, `purchaseDisclosure` |
| Refund never exceeds what was paid; approving twice pays once | `refundableCents`, idempotency key, row locks |
| Payment records kept when an account is deleted (tax record retention) | `payment_logs.user_id ON DELETE SET NULL` + email snapshot |
| No card data stored (PCI scope minimal: Stripe-hosted checkout) | schema test |
| Forged or replayed webhooks rejected | `stripe.webhooks.constructEvent` |

## Running it

```bash
cp env-example .env          # fill in MYSQL_*; PAYMENTS_FAKE=1 for no Stripe
pnpm --filter payments dev   # server on :3002, pages on http://localhost:5175
```

The api must be running too (logins), with `AUTH_ORIGINS` including `http://localhost:5175`.

## Tests

```bash
pnpm --filter payments test:db   # once: create/reset the co_gm_vtt_test database
pnpm --filter payments test      # unit (rules, Stripe gateway) + integration (routes + real MySQL)
pnpm --filter payments test:e2e  # browser: signup → buy → refund → staff approve (uses installed Chrome)
```

The e2e test runs its own stack on :3101, :3102 and :5274, so the dev servers can stay up. Its api is
`packages/api/src/authServer.e2e.ts`, which serves logins only and never touches campaign storage.

## Switching to real Stripe

1. Create a Stripe account and get the secret key (Developers → API keys).
2. Turn on **Stripe Tax** and register where you collect tax (Settings → Tax).
3. Turn on **Customer Portal** (Settings → Billing → Customer portal) for updating the card. Pause / resume /
   cancel are on our own Billing page; if you leave cancelling on in the portal too, set it to "at end of
   billing period" — a portal cancel arrives as `customer.subscription.updated` and shows as Cancelled.
4. Add a webhook endpoint `https://payments.<domain>/webhooks/stripe` for these events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`,
   `customer.subscription.updated`, `customer.subscription.deleted`, `refund.created`. Copy its signing secret.
5. Turn on customer emails for successful payments and refunds (Settings → Emails).
6. Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, remove `PAYMENTS_FAKE`, and set `NODE_ENV=production`
   (forces https).
7. Try one real purchase and refund in Stripe's **test mode** first.

## Assumptions to verify

These come from Stripe's documentation and SDK types (stripe-node v23, API 2026-10-28), not from a live account.

- An invoice's paid PaymentIntent is found at `invoice.payments.data[].payment.payment_intent` (used to refund
  subscription payments).
- A renewal invoice's subscription is at `invoice.parent.subscription_details.subscription`.
- Checkout's `subscription_data.description` (500 chars) and the one-time invoice footer (5000 chars) appear on what
  Stripe emails the customer. That emailed copy is our "durable medium" record of the EU waiver. **Have a lawyer
  confirm this is enough, and review the consent wording in `rules.ts`.**
- Pausing uses `pause_collection: { behavior: "void" }`: invoices that come due while paused are voided, never charged.
- Resuming after the paid month sets `billing_cycle_anchor: { type: "now" }` (object form in API 2026-10-28) with
  `proration_behavior: "none"`; Stripe then invoices and charges at once, and that invoice arrives as `invoice.paid`
  with `billing_reason: "subscription_update"` (logged as a renewal). Its `lines.data[0].period.end` is taken as the
  new paid-until date.
- Stripe Tax with `tax_behavior: "inclusive"` keeps the customer's total at exactly the listed price in every region.
- Deleting a coupon (`coupons.del`) stops new checkouts using it but leaves existing subscriptions' discounts in place.
- Percent coupons round the discount to the nearest cent the way `discountedCents` does (10% of $19.95 = $2.00 off).
- Checkout accepts a 100%-off coupon (a $0 checkout) in both payment and subscription mode. Free codes are allowed.
- Changing a subscription's item with `price_data` + the item's existing `product` and `proration_behavior: "none"`
  charges the new price from the next renewal and nothing today. Its `customer.subscription.updated` webhook is
  read as status only.
- The Terms of Service text in the web signup is still a placeholder (`TermsStep.tsx`). It needs real terms,
  including the refund policy above, before launch.
