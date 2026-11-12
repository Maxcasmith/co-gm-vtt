-- Promo codes a buyer types on the Purchase page (e.g. LAUNCH20). Created by superadmins on web
-- (/profile/staff/discounts). Never edited after creation — deactivate and make a new one — because
-- Stripe coupons can't change their amount either, and payment_logs points here.
--  * code: stored UPPERCASE, matched case-insensitively by uppercasing what the buyer typed.
--  * kind/value: 'percent' = value is 1–100 (% off); 'amount' = value is cents off, in `currency`.
--  * product_id NULL = works on every product.
--  * duration (subscriptions): 'once' = first payment only, 'repeating' = first duration_months
--    payments, 'forever' = every renewal. One-time products are always charged once anyway.
--  * expires_at / max_uses: NULL = no limit. Uses are counted from payment_logs (paid purchases only),
--    and the Stripe coupon carries the same limits so Stripe enforces them too.
CREATE TABLE discounts (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(20) NOT NULL UNIQUE,
  kind ENUM('percent', 'amount') NOT NULL,
  value INT UNSIGNED NOT NULL,
  currency CHAR(3) NULL COMMENT 'amount discounts only',
  product_id CHAR(36) NULL,
  duration ENUM('once', 'repeating', 'forever') NOT NULL DEFAULT 'once',
  duration_months TINYINT UNSIGNED NULL COMMENT 'repeating only',
  expires_at DATETIME NULL,
  max_uses INT UNSIGNED NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  stripe_coupon_id VARCHAR(255) NOT NULL,
  created_by VARCHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
