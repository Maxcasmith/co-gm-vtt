CREATE TABLE IF NOT EXISTS products (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  -- Prices live here so the web site, the payments service and Stripe all agree on one number.
  -- Integer cents (1499 = $14.99) — never store money as a float. TAX-INCLUSIVE: the customer pays
  -- exactly this; Stripe Tax carves VAT/GST out of it. NULL until set (seed) — the payments service
  -- refuses to sell an unpriced product.
  price_cents INT UNSIGNED NULL,
  currency CHAR(3) NOT NULL DEFAULT 'usd',
  billing_interval ENUM('month') NULL COMMENT 'NULL = one-time purchase',
  active BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'FALSE = no longer for sale (existing owners keep it)',
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO products (id, code, name) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'cloud', 'Web & Cloud'),
  ('c0000000-0000-4000-8000-000000000002', 'desktop', 'Desktop');
