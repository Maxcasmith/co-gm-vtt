import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import type { Product } from 'shared';
import { getDatabase } from '../services/Database/Database.ts';

export const productsRouter = Router();

interface ProductRow extends RowDataPacket {
  code: Product['code'];
  name: string;
  price_cents: number;
  currency: string;
  billing_interval: Product['billingInterval'];
  credits: number | null;
}

// Public price list for the marketing site. Only products that are for sale and have a price.
productsRouter.get('/', async (_req, res) => {
  const [rows] = await getDatabase().query<ProductRow[]>(
    `SELECT code, name, price_cents, currency, billing_interval, credits FROM products
     WHERE active = TRUE AND price_cents IS NOT NULL ORDER BY price_cents`
  );
  const products: Product[] = rows.map(r => ({
    code: r.code,
    name: r.name,
    priceCents: r.price_cents,
    currency: r.currency,
    billingInterval: r.billing_interval,
    credits: r.credits,
  }));
  res.json({ products });
});
