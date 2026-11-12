import z from "zod";

// Shape returned by GET /api/products (see routes/products.ts in packages/api).
// priceCents is tax-inclusive, in the smallest currency unit (1995 = $19.95).
// billingInterval null = one-time purchase.
export const Product = z.object({
  code: z.enum(["cloud", "desktop"]),
  name: z.string(),
  priceCents: z.number().int().positive(),
  currency: z.string().length(3),
  billingInterval: z.enum(["month"]).nullable(),
});
export type Product = z.infer<typeof Product>;

export const ProductsResponse = z.object({ products: z.array(Product) });

// "$19.95" — one formatter for every place a price is shown (web site and payments).
export function formatPrice(priceCents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(priceCents / 100);
}

// Price and its term as separate pieces, for layouts that style them apart: { "$19.95", "/month" }.
export function formatPriceParts(product: Pick<Product, "priceCents" | "currency" | "billingInterval">): { price: string; suffix: string } {
  return {
    price: formatPrice(product.priceCents, product.currency),
    suffix: product.billingInterval ? `/${product.billingInterval}` : " once",
  };
}

// "$19.95/month" or "$69.95 one-time" — the wording every price display uses.
export function formatPriceWithTerm(product: Pick<Product, "priceCents" | "currency" | "billingInterval">): string {
  const price = formatPrice(product.priceCents, product.currency);
  return product.billingInterval ? `${price}/${product.billingInterval}` : `${price} one-time`;
}
