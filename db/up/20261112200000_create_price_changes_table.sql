-- A price change booked for a future date — prices are never changed on the spot, so customers can be
-- told first and nothing changes by mistake. Scheduled by superadmins on web (/profile/staff/products).
-- On effective_at the hourly job sets products.price_cents and moves every live subscription to the
-- new price (from its next renewal), then stamps applied_at. A rise on a subscription product must be
-- booked at least 30 days ahead (rules.ts: PRICE_RISE_NOTICE_DAYS). At most one pending change per product.
--  * cancelled_at: called off before it applied. Applied / cancelled rows are kept as history.
CREATE TABLE price_changes (
  id CHAR(36) PRIMARY KEY,
  product_id CHAR(36) NOT NULL,
  old_price_cents INT UNSIGNED NOT NULL COMMENT 'the price when this was booked',
  price_cents INT UNSIGNED NOT NULL,
  effective_at DATETIME NOT NULL,
  created_by VARCHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at DATETIME NULL,
  applied_at DATETIME NULL,

  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_due (applied_at, cancelled_at, effective_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
