-- One row per Cloud subscription: its state, and how far it's paid for. Payment history stays in
-- payment_logs; this is the subscription's current state, updated by our own actions (pause / resume /
-- cancel / keep) and by the processor's webhooks.
--  * status: active (renews), paused (no charges; resumable), cancelling (ends when paid_until passes;
--    can be undone until then), ended.
--  * paid_until: end of the last month paid for. Access lasts until then whatever the status; an hourly
--    check removes access from paused / cancelling subscriptions once it has passed.
CREATE TABLE subscriptions (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NULL,
  product_id CHAR(36) NOT NULL,
  stripe_subscription_id VARCHAR(255) NOT NULL UNIQUE,
  status ENUM('active', 'paused', 'cancelling', 'ended') NOT NULL DEFAULT 'active',
  paid_until DATETIME NOT NULL,
  paused_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  INDEX idx_user_id (user_id),
  INDEX idx_status_paid_until (status, paid_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
