-- Current prices, tax-inclusive, in cents. Re-running this resets prices to these values.
-- Cloud is a monthly subscription; Desktop is a one-time license (billing_interval NULL).
UPDATE products SET price_cents = 1499, currency = 'usd', billing_interval = 'month' WHERE code = 'cloud';
UPDATE products SET price_cents = 6999, currency = 'usd', billing_interval = NULL WHERE code = 'desktop';
