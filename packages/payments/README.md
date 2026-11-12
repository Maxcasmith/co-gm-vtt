# payments

Sells our two products through Stripe, keeps the money record, and handles refund requests.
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
| `src/server/roles.ts` | Granting / revoking roles on accounts. |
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

Staff reach these from the Staff section on their Profile, shown only for the permissions they hold. The API
answers the web site with credentialed CORS (`WEB_URL`); any other website gets none and its POSTs are refused.

Roles and permissions live in MySQL (`permissions`, `roles`, `role_permissions`, `user_roles`), seeded with
`superadmin` (everything) and `support` (can view, can't refund). Grant and revoke roles at web `/profile/staff/roles`
(on the web site; logic in `src/server/roles.ts`). Changes take effect on the account's next request. You can't remove your own
superadmin, and the last superadmin can't be removed. Which permissions a role grants is set in the seeds, not the page.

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
| Never charge twice for the same thing; an accidental double payment is refunded automatically | `checkCanPurchase`, `handlePurchase` |
| Refunds for faults at any time (Australian Consumer Law / NZ CGA) | `checkRefundRequest` |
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
3. Turn on **Customer Portal**, with cancellation set to "at end of billing period" (Settings → Billing → Customer portal).
4. Add a webhook endpoint `https://payments.<domain>/webhooks/stripe` for these events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`,
   `customer.subscription.deleted`, `refund.created`. Copy its signing secret.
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
- Stripe Tax with `tax_behavior: "inclusive"` keeps the customer's total at exactly the listed price in every region.
- The Terms of Service text in the web signup is still a placeholder (`TermsStep.tsx`). It needs real terms,
  including the refund policy above, before launch.
