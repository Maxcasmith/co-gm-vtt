import z from "zod";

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
export const BillingResponse = z.object({ canManageSubscription: z.boolean(), payments: z.array(BillingPayment) });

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
  createdAt: z.string(),
});
export type AdminPayment = z.infer<typeof AdminPayment>;
export const AdminPaymentsResponse = z.object({ payments: z.array(AdminPayment) });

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
