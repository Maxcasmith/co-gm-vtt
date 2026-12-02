import z from "zod";
import { CreditBalance } from "./credits.ts";
import { ProductCode } from "./product.ts";

// Response shapes of the payments service (packages/payments/src/server/app.ts), shared by the web
// site (which shows Billing and the staff pages) and the payments pages.

const PaymentEvent = z.enum(["purchase", "renewal", "refund"]);
const RefundStatus = z.enum(["pending", "approved", "denied"]);

// GET /api/billing — the signed-in customer's own payments.
export const BillingPayment = z.object({
  id: z.string(),
  productName: z.string(),
  event: PaymentEvent,
  amountCents: z.number(),
  taxCents: z.number(),
  currency: z.string(),
  createdAt: z.string(),
  refundableCents: z.number(),
  refundWindowEndsAt: z.string().nullable(),
  canRequestRefund: z.boolean(),
  refundRequest: z.object({
    status: RefundStatus,
    decisionNote: z.string().nullable(),
    createdAt: z.string(),
  }).nullable(),
});
export type BillingPayment = z.infer<typeof BillingPayment>;
// The customer's Cloud subscription as Billing shows it. `actions` are the buttons they may press, each
// with the exact wording of what it will do (shown before they confirm).
export const SubscriptionAction = z.enum(["pause", "resume", "cancel", "keep"]);
export type SubscriptionAction = z.infer<typeof SubscriptionAction>;
export const BillingSubscription = z.object({
  productName: z.string(),
  status: z.enum(["active", "paused", "cancelling", "ended"]),
  paidUntil: z.string(),
  pausedAt: z.string().nullable(),
  hasAccess: z.boolean(),
  actions: z.array(z.object({ action: SubscriptionAction, confirmText: z.string() })),
});
export type BillingSubscription = z.infer<typeof BillingSubscription>;
export const SubscriptionResponse = z.object({ subscription: BillingSubscription.nullable() });

export const BillingResponse = z.object({
  canManageSubscription: z.boolean(),
  credits: CreditBalance,
  subscription: BillingSubscription.nullable(),
  payments: z.array(BillingPayment),
});

// POST /api/billing/manage — where to send the customer to manage / cancel their subscription.
export const RedirectResponse = z.object({ url: z.string() });

// GET /api/admin/refunds (payments.refunds.view)
export const AdminRefundRequest = z.object({
  id: z.string(),
  status: RefundStatus,
  reason: z.string(),
  details: z.string(),
  decisionNote: z.string().nullable(),
  createdAt: z.string(),
  payment: z.object({
    id: z.string(),
    email: z.string(),
    productName: z.string(),
    event: z.string(),
    amountCents: z.number(),
    currency: z.string(),
    createdAt: z.string(),
  }),
});
export type AdminRefundRequest = z.infer<typeof AdminRefundRequest>;
export const AdminRefundsResponse = z.object({ requests: z.array(AdminRefundRequest) });

// GET /api/admin/payments (payments.logs.view)
export const AdminPayment = z.object({
  id: z.string(),
  email: z.string(),
  productName: z.string(),
  event: PaymentEvent,
  amountCents: z.number(),
  taxCents: z.number(),
  currency: z.string(),
  /** The promo code used on a purchase, or null. */
  discountCode: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminPayment = z.infer<typeof AdminPayment>;
export const AdminPaymentsResponse = z.object({ payments: z.array(AdminPayment) });

/** A subscription price rise must be booked at least this many days ahead (payments rules.ts enforces it). */
export const PRICE_RISE_NOTICE_DAYS = 30;

// GET /api/admin/products, POST /api/admin/products/:code/price-changes, POST /api/admin/price-changes/:id/cancel
// (products.manage). Prices are never changed on the spot: a change is booked for a date.
export const AdminProduct = z.object({
  code: ProductCode,
  name: z.string(),
  priceCents: z.number().nullable(),
  currency: z.string(),
  billingInterval: z.enum(["month"]).nullable(),
  active: z.boolean(),
});
export type AdminProduct = z.infer<typeof AdminProduct>;
export const PriceChange = z.object({
  id: z.string(),
  productCode: z.string(),
  oldPriceCents: z.number(),
  priceCents: z.number(),
  effectiveAt: z.string(),
  createdAt: z.string(),
  status: z.enum(["scheduled", "applied", "cancelled"]),
  /** Subscribers to tell, and how many have been told (no email sender yet: always 0 sent). */
  noticesTotal: z.number(),
  noticesSent: z.number(),
});
export type PriceChange = z.infer<typeof PriceChange>;
export const AdminProductsResponse = z.object({ products: z.array(AdminProduct), changes: z.array(PriceChange) });
export const CreatedResponse = z.object({ id: z.string() });

// GET/POST /api/admin/discounts, POST /api/admin/discounts/:id/deactivate (discounts.manage)
export const DiscountKind = z.enum(["percent", "amount"]);
export const DiscountDuration = z.enum(["once", "repeating", "forever"]);
export const AdminDiscount = z.object({
  id: z.string(),
  code: z.string(),
  kind: DiscountKind,
  /** percent: 1–100. amount: cents off. */
  value: z.number(),
  currency: z.string().nullable(),
  /** null = every product. */
  productCode: z.string().nullable(),
  duration: DiscountDuration,
  durationMonths: z.number().nullable(),
  expiresAt: z.string().nullable(),
  maxUses: z.number().nullable(),
  uses: z.number(),
  active: z.boolean(),
  createdAt: z.string(),
});
export type AdminDiscount = z.infer<typeof AdminDiscount>;
export const AdminDiscountsResponse = z.object({ discounts: z.array(AdminDiscount) });
export interface NewDiscount {
  code: string;
  kind: z.infer<typeof DiscountKind>;
  value: number;
  productCode: string | null;
  duration: z.infer<typeof DiscountDuration>;
  durationMonths: number | null;
  expiresAt: string | null;
  maxUses: number | null;
}

// GET /api/admin/roles, GET /api/admin/accounts, POST /api/admin/accounts/:id/roles (roles.manage)
export const RoleInfo = z.object({ code: z.string(), name: z.string(), permissions: z.array(z.string()) });
export type RoleInfo = z.infer<typeof RoleInfo>;
export const RolesResponse = z.object({ roles: z.array(RoleInfo) });
export const Account = z.object({ id: z.string(), email: z.string(), name: z.string(), roles: z.array(z.string()) });
export type Account = z.infer<typeof Account>;
export const AccountsResponse = z.object({ accounts: z.array(Account) });
export const AccountResponse = z.object({ account: Account });

/** Human labels for refund reasons (the codes are fixed in the payments service's rules.ts). */
export const REFUND_REASON_LABELS: Record<string, string> = {
  changed_mind: "I changed my mind",
  accidental_purchase: "I bought it by accident",
  not_as_described: "It isn't what was described",
  product_fault: "It doesn't work (fault)",
  other: "Something else",
};
