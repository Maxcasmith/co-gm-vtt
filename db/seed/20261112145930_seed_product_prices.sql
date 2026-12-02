-- Current prices, tax-inclusive, in cents. Re-running this resets prices to these values.
-- Cloud is a monthly subscription that comes with a monthly credit allowance; Desktop is a one-time license
-- (billing_interval NULL); credit packs are one-time and add `credits` (1 credit = $0.01, so price_cents = credits).
UPDATE products SET price_cents = 1995, currency = 'usd', billing_interval = 'month', credits = 1500 WHERE code = 'cloud';
UPDATE products SET price_cents = 6995, currency = 'usd', billing_interval = NULL WHERE code = 'desktop';
UPDATE products SET price_cents = 500, currency = 'usd', billing_interval = NULL, credits = 500 WHERE code = 'credits_5';
UPDATE products SET price_cents = 1000, currency = 'usd', billing_interval = NULL, credits = 1000 WHERE code = 'credits_10';
UPDATE products SET price_cents = 2500, currency = 'usd', billing_interval = NULL, credits = 2500 WHERE code = 'credits_25';
