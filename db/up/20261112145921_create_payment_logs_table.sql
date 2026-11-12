-- One row per money movement: a first purchase, a subscription renewal, or a refund.
-- Rows are never updated or deleted — this is the financial record (tax law wants it kept for years).
--  * user_id is SET NULL when an account is deleted, and email is a snapshot taken at purchase time,
--    so the record survives account deletion.
--  * amount_cents is what was ACTUALLY charged/refunded (a snapshot), not the product's current price,
--    so a later price change never rewrites history. Always positive; event says which way it went.
--  * stripe_event_id is UNIQUE: Stripe can deliver the same webhook more than once, and the second
--    insert fails instead of logging (and granting) the purchase twice.
CREATE TABLE payment_logs (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NULL,
  email VARCHAR(255) NOT NULL,
  product_id CHAR(36) NOT NULL,
  event ENUM('purchase', 'renewal', 'refund') NOT NULL,
  amount_cents INT UNSIGNED NOT NULL,
  tax_cents INT UNSIGNED NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL,
  refund_of_id CHAR(36) NULL COMMENT 'refund rows: the payment_logs row being refunded',
  stripe_event_id VARCHAR(255) NOT NULL UNIQUE,
  stripe_payment_ref VARCHAR(255) NULL COMMENT 'what to refund: a PaymentIntent (pi_...) for one-time, an Invoice (in_...) for subscriptions',
  stripe_subscription_id VARCHAR(255) NULL,
  discount_id CHAR(36) NULL COMMENT 'purchases: the promo code used, if any',
  discount_code VARCHAR(20) NULL COMMENT 'snapshot of the code, for reading the log',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  FOREIGN KEY (discount_id) REFERENCES discounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (refund_of_id) REFERENCES payment_logs(id) ON DELETE RESTRICT,
  INDEX idx_user_id (user_id),
  INDEX idx_created_at (created_at),
  INDEX idx_payment_ref (stripe_payment_ref),
  INDEX idx_discount (discount_id, event)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
